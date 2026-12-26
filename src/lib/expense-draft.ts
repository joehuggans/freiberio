/**
 * @file Apply expense edits to a new draft. Preserve manual choices and
 * independently edited payments. New assets and links receive local IDs.
 * Nothing is persisted until the editor submits an expense command.
 */

import {
  assetOptions,
  impact,
  isReverse,
  suggestedExpenseVatDate,
  supported,
} from "./accounting";
import type { BankTransaction } from "./bank";
import type { CurrencyCode } from "./billing";
import { makePayment, attach } from "./expense-links";
import type { ExpenseReviewResult } from "./expense-review";
import {
  bankBalances,
  exemptFee,
  feeCategory,
  newItem,
  type Asset,
  type Draft,
  type Expense,
  type Finance,
  type Item,
} from "./ledger";
import { taxSettingsOn } from "./profile-history";

/**
 * Suggest an asset method only when the supported year, currency, business use and
 * VAT treatment allow it. Other eligible assets remain for manual review.
 */
function suggest(item: Item, e: Expense, prev?: Asset): Asset | undefined {
  const options = assetOptions(item, e);
  if (!options) return;
  const standalone = prev?.standalone ?? options.standalone;
  const automatic =
    supported(e.date) &&
    item.business === 10000 &&
    e.currency === "EUR" &&
    e.status !== "NOT_SET" &&
    e.status !== "OTHER_EXEMPT" &&
    !isReverse(item.vat) &&
    !["pending", "import", "foreign"].includes(item.vat);
  const method = !automatic
    ? "review"
    : options.gwg && standalone
      ? "gwg"
      : options.it
        ? "it"
        : options.life
          ? "linear"
          : "review";
  return {
    id: prev?.id ?? crypto.randomUUID(),
    date: prev?.date ?? e.date,
    itemId: item.id,
    name: prev?.name ?? "",
    method,
    years: options.life ?? 1,
    standalone,
  };
}

/** Only general bill edits reconsider every asset. A line edit supplies its own list. */
function suggestedAssets(expense: Expense, previous: Asset[]) {
  return expense.items.flatMap(
    (item) =>
      suggest(
        item,
        expense,
        previous.find((asset) => asset.itemId === item.id),
      ) ?? [],
  );
}

/**
 * Editing the asset itself bypasses automatic suggestions. Changing the
 * method can hide the useful life and its source without discarding either.
 */
export function updateExpenseAsset(
  draft: Draft,
  asset: Asset,
  changes: Partial<Asset>,
): Draft {
  return {
    ...draft,
    assets: draft.assets.map((current) =>
      current === asset ? { ...asset, ...changes } : current,
    ),
  };
}

/** Seed missing VAT choices once when the editor opens. */
export function startingExpenseDraft(initial: Draft): Draft {
  const e = initial.expense;
  const day = e.vatDate ? null : suggestedExpenseVatDate(e);
  // Older unreviewed fees can still have no VAT choice. Suggest the same
  // treatment as a new fee without changing any saved VAT decision.
  const suggestFee = e.items.some(
    (i) => feeCategory(i.category) && i.vat === "pending",
  );
  if (!day && !suggestFee) return initial;
  return {
    ...initial,
    expense: {
      ...e,
      vatDate: day ?? e.vatDate,
      items: e.items.map((i) =>
        feeCategory(i.category) && i.vat === "pending"
          ? { ...i, vat: "exempt" as const }
          : i,
      ),
    },
  };
}

/** Leave a manually split payment alone, even when the bill total changes. */
function adjustedPayments(
  d: Draft,
  data: Finance,
  preferred: BankTransaction | undefined,
  created: boolean,
  total: number | undefined,
) {
  const e = d.expense;
  const b = data.ledger;
  let payments = d.payments;
  if (
    created &&
    total !== undefined &&
    preferred &&
    d.payments.length === 1 &&
    preferred.currencyCode === e.currency
  ) {
    const [payment] = d.payments;
    const [link] = payment.links;
    const available =
      -preferred.amountMinor - (bankBalances(b).get(preferred.id) ?? 0);
    if (
      payment.links.length === 1 &&
      link.bankId === preferred.id &&
      payment.amount === link.amount &&
      payment.amount === Math.min(e.total, available)
    ) {
      const amount = Math.min(total, available);
      payments = [
        {
          ...payment,
          amount,
          links: [{ ...link, amount, bankAmount: amount }],
        },
      ];
    }
  }
  return payments;
}

type EditContext = {
  created: boolean;
  preferred?: BankTransaction;
  manualStatus: boolean;
  manualPeriod: boolean;
  sameDates: boolean;
};

/** Follow changes to the suggested day only when the old month matched, or no period was set. */
function updatedVatDate(
  previous: Expense,
  expense: Expense,
  patch: Partial<Expense>,
  suggestedDay: string | null,
) {
  const next = suggestedExpenseVatDate(expense);
  const followsSuggestion =
    suggestedDay && previous.vatDate?.slice(0, 7) === suggestedDay.slice(0, 7);
  if (
    next &&
    (!previous.vatDate || (followsSuggestion && next !== suggestedDay))
  )
    return next;

  // A date input can be empty while the user is typing its replacement.
  if (
    followsSuggestion &&
    !next &&
    (patch.received === null || patch.serviceDate === null)
  )
    return null;
  return expense.vatDate;
}

/**
 * Reconsider linked fields when the underlying facts change. A supplied
 * asset list belongs to a specific item edit and takes precedence over
 * suggestions for the whole draft.
 */
export function patchExpense(
  d: Draft,
  data: Finance,
  p: Partial<Expense>,
  { needsDates, suggested, suggestedDay, preview }: ExpenseReviewResult,
  { created, preferred, manualStatus, manualPeriod, sameDates }: EditContext,
  updatedAssets?: Asset[],
): Draft {
  const e = d.expense;
  const expense = { ...e, ...p };
  if (created && p.date && !manualStatus && p.status === undefined)
    expense.status = taxSettingsOn(data, p.date).vatStatus;
  if (
    expense.feeStatementKept &&
    (!exemptFee(expense) ||
      expense.supplier !== e.supplier ||
      expense.date !== e.date ||
      expense.total !== e.total)
  )
    delete expense.feeStatementKept;
  if (
    p.date !== undefined &&
    needsDates &&
    (sameDates ||
      (created &&
        suggested &&
        [e.vatDate, e.serviceDate, e.received].every((v) => v === e.date)))
  ) {
    expense.serviceDate = expense.received = expense.vatDate = p.date || null;
  }
  if (
    Object.keys(p).some(
      (k) =>
        ![
          "notes",
          "documents",
          "external",
          "feeStatementKept",
          "oneOffConversionFee",
          "reference",
          "invoiceChecked",
        ].includes(k),
    )
  )
    expense.invoiceChecked = false;
  if (
    p.total !== undefined &&
    !p.items &&
    e.items.length === 1 &&
    preview.total.gross === e.total
  )
    expense.items = [{ ...e.items[0], amount: p.total, inclusive: true }];
  // Apply suggestions after changing the line amounts and linked dates.
  if (p.vatDate === undefined && !manualPeriod)
    expense.vatDate = updatedVatDate(e, expense, p, suggestedDay);

  const payments = adjustedPayments(d, data, preferred, created, p.total);
  const reset =
    p.status !== undefined ||
    p.currency !== undefined ||
    p.date !== undefined ||
    p.total !== undefined;
  return {
    ...d,
    expense,
    payments,
    assets:
      updatedAssets ?? (reset ? suggestedAssets(expense, d.assets) : d.assets),
  };
}

/**
 * After consent to reset, seed amounts only from a single available debit.
 * All earlier payment links and valuations belong to the previous currency.
 */
export function changeExpenseCurrency(
  d: Draft,
  data: Finance,
  currency: CurrencyCode,
  created: boolean,
  preferred?: BankTransaction,
): Draft {
  const e = d.expense;
  const b = data.ledger;
  const available = preferred
    ? -preferred.amountMinor - (bankBalances(b).get(preferred.id) ?? 0)
    : 0;
  const original = preferred?.original;
  // The statement's original amount describes the full debit. Once
  // part is allocated, the remaining foreign amount cannot be inferred.
  const total =
    created && preferred && e.items.length === 1
      ? preferred.currencyCode === currency
        ? available
        : currency === original?.currency &&
            available === -preferred.amountMinor
          ? original.amount
          : 0
      : 0;
  const expense = {
    ...e,
    currency,
    total,
    feeStatementKept: undefined,
    items: e.items.map((i) => ({ ...i, amount: total, inclusive: true })),
    valuations: [],
    invoiceChecked: false,
  };
  const payments =
    preferred && total > 0
      ? [
          attach(
            makePayment(expense, total, preferred.date),
            preferred,
            available,
          ),
        ]
      : [];
  return {
    expense,
    payments,
    assets: suggestedAssets(expense, d.assets),
  };
}

/** Seed the new gross line with the unassigned minor units, including a zero remainder. */
export function addExpenseItem(expense: Expense, linesGross: number) {
  return {
    items: [...expense.items, newItem(Math.max(0, expense.total - linesGross))],
  };
}

/**
 * Remove a line from a split bill and detach its asset. When one line
 * remains its gross sets the total, even if the amount was entered net.
 */
export function removeExpenseItem(draft: Draft, item: Item) {
  const { expense, assets } = draft;
  const items = expense.items.filter((line) => line !== item);
  const update: Partial<Expense> = { items };
  if (items.length === 1) update.total = impact(items[0], expense.status).gross;
  return { update, assets: assets.filter((asset) => asset.itemId !== item.id) };
}

/**
 * Replace a purchase line and its asset suggestion. A single ordinary item can
 * determine the bill total. For mixed items the user retains control of that total.
 */
export function expenseItemChange(
  d: Draft,
  item: Item,
  changes: Partial<Item>,
  {
    fee,
    created,
    domestic,
  }: { fee: boolean; created: boolean; domestic: boolean },
) {
  const e = d.expense;
  const next = { ...item, ...changes };
  const items = e.items.map((i) => (i === item ? next : i));
  const previous = d.assets.find((a) => a.itemId === item.id);
  const asset =
    changes.deduction !== undefined || changes.input !== undefined
      ? previous
      : suggest(next, e, changes.category ? undefined : previous);
  const update: Partial<Expense> = { items };
  if (
    !fee &&
    e.items.length === 1 &&
    (changes.amount !== undefined ||
      changes.vat !== undefined ||
      changes.foreignRate !== undefined)
  ) {
    update.total = impact(next, e.status).gross;
  }
  if (
    created &&
    domestic &&
    (changes.vat === "standard" || changes.vat === "reduced") &&
    !e.serviceDate &&
    !e.received &&
    !e.vatDate
  ) {
    update.serviceDate = update.received = update.vatDate = e.date || null;
  }
  const assets = [
    ...d.assets.filter((a) => a.itemId !== item.id),
    ...(asset ? [asset] : []),
  ];
  return { update, assets };
}
