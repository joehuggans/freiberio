/**
 * @file Edit one bill, its item and asset details, evidence and payment links as a
 * single draft. The preview can use unsaved files. vault/bank-expenses.ts validates
 * the submitted values again. See docs/business-rules.md.
 */

"use client";

import { taxSettingsOn } from "@/lib/profile-history";
import { useState, useMemo, useEffect, useRef, useId } from "react";
import { Paperclip } from "lucide-react";
import {
  categoryChange,
  rentEuerYear,
  yearEndConversionFee,
  expensePreview,
  inputVatApplies,
  suggestedExpenseVatDate,
  impact,
  currentConfirmation,
  conversionFees,
  assetOptions,
  assetSchedule,
  supported,
  isReverse,
} from "@/lib/accounting";
import {
  bankBalances,
  expenseAllocations,
  draftOf,
  taxFacts,
  evidence,
  receiptOptional,
  exemptFee,
  feeCategory,
  feeStatementIndex,
  newItem,
  type Expense,
  type Item,
  type Draft,
  type Asset,
  type Finance,
} from "@/lib/ledger";
import { type Category } from "@/lib/expense-categories";
import { type CurrencyCode, vatStatusOptions } from "@/lib/billing";
import { type BankTransaction } from "@/lib/bank";
import { ReceiptFile } from "./receipt-file";
import { PurchaseVat } from "./purchase-vat";
import { AdvancedPurchase, PurchaseSettings, ItemDeductions } from "./expense-settings";
import { reportingRules } from "@/lib/tax-rules";
import { inspect } from "@/lib/vault/receipts";
import { CategoryPicker } from "./category-picker";
import { Dialog, revealField } from "./dialog";
import { ExpenseSplits } from "./bank-split";
import { PreviewActions, saveWithoutConfirming } from "./preview-actions";
import { Payments, makePayment, attach } from "./expense-payments";
import {
  PostingEstimate,
  YearEndCheck,
  InvalidAmounts,
  Money,
  reviewMessage,
  Valuations,
  type Actions,
} from "./finance-controls";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";
import { formatVatPeriod } from "@/lib/vat-period";
import { VatPeriodField } from "./vat-period-field";
import { useUnsavedChanges } from "./navigation";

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

export type ExpenseSection = "receipt" | "payment" | "review" | "delete";

/**
 * Compare against the saved bill even when opened with a proposed match. Keep tax
 * confirmation, evidence and payment changes together until the user submits.
 */
export function ExpenseEditor({
  section,
  data,
  initial,
  actions,
  preferred,
  suggestions,
}: {
  data: Finance;
  initial: Draft;
  actions: Actions;
  preferred?: BankTransaction;
  suggestions?: React.ReactNode;
  section?: ExpenseSection;
}) {
  const {
    t,
    dateLocale,
    formatDay,
    formatRate,
    formatCurrency,
    errorText,
    number,
  } = useLanguage();
  const [startingDraft] = useState(() => {
    const e = initial.expense;
    const day = e.vatDate ? null : suggestedExpenseVatDate(e);
    // Older unreviewed fees can still have no VAT choice. Suggest the same
    // treatment as a new fee without changing any saved VAT decision.
    const suggestFee = e.items.some((i) => feeCategory(i.category) && i.vat === "pending");
    if (!day && !suggestFee) return initial;
    return {
      ...initial,
      expense: {
        ...e,
        vatDate: day ?? e.vatDate,
        items: e.items.map((i) => feeCategory(i.category) && i.vat === "pending"
          ? { ...i, vat: "exempt" as const } : i),
      },
    };
  });
  const [d, change] = useState(startingDraft);
  const manualPeriod = useRef(false);
  const manualStatus = useRef(false);
  const [deleting, setDeleting] = useState(section === "delete");
  // A basis switch changes the display only. Preserve the authoritative amount
  // (even when no whole-cent net amount can reproduce the original gross).
  const [basis, setBasis] = useState<Record<string, boolean>>({});
  const [files, queue] = useState<File[]>([]);
  const [error, setError] = useState("");
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error || actions.error) alert.current?.focus();
  }, [error, actions.error]);
  const [checking, setChecking] = useState(false);
  const e = d.expense,
    b = data.ledger;
  const statementFor = useMemo(() => feeStatementIndex(data), [data]);
  const statement = statementFor(d);
  const statementChoice = exemptFee(e) && !statement && !e.external && !e.documents.length && !files.length;
  const uploadLabel = receiptOptional(e, statement) || statementChoice
    ? "Add invoice or receipt (optional)" : "Add invoice or receipt";
  const fee = d.payments.some((p) => p.method === "conversion");
  const [dragging, setDragging] = useState(false);
  const feeValue = useMemo(
    () => (fee ? conversionFees(data).get(e.id) : undefined),
    [data, fee, e.id],
  );
  // An existing payment can already have a proposed link when the editor
  // opens. Compare with the saved bill for confirmation and no-write Done.
  const saved = useMemo(() => {
    const stored = b.expenses.find((x) => x.id === e.id);
    return stored && draftOf(b, stored);
  }, [b, e.id]);
  const confirmed = !!saved && currentConfirmation(saved);
  const [invalidAmounts, setInvalidAmounts] = useState(0);
  const allocations = useMemo(() => expenseAllocations(data, d), [data, d]);
  const hasInputSetting = (item: Item) => inputVatApplies(item, e.status);
  const linkedRows = Array.from(allocations.allocated.keys(), (id) => allocations.rows.get(id));
  const matchingCurrency = linkedRows.length > 0 && linkedRows.every((row) =>
    row && row.currencyCode === e.currency && (!row.original || row.original.currency === e.currency),
  );
  const simpleBankRent =
    e.items.every((item) => item.category === "homeRent" && item.deduction === 10000) &&
    e.currency === "EUR" &&
    e.status === data.status &&
    (e.status === "REGULAR" || e.status === "SMALL_BUSINESS") &&
    !e.valuations.length &&
    allocations.allocated.size > 0 &&
    Array.from(allocations.allocated.keys()).every((id) => {
      const row = allocations.rows.get(id);
      return row?.currencyCode === "EUR" && !row.original;
    });
  const blocked =
    allocations.invalid || invalidAmounts > 0 || checking || actions.busy;
  const domestic =
    e.currency === "EUR" &&
    e.items.every((i) =>
      ["standard", "reduced", "pending", "exempt", "small", "private"].includes(
        i.vat,
      ),
    );
  const suggested =
    domestic &&
    e.items.some((i) => i.vat === "standard" || i.vat === "reduced");
  const [useExpenseDate, setSameDates] = useState(false);
  const sameDates = useExpenseDate &&
    [e.serviceDate, e.received, e.vatDate].every((date) => date === e.date);
  const m = (n: number) => formatRate(n, e.currency);
  // A queued file can satisfy the preview before it has a document ID.
  // Keep the marker out of the draft. The vault assigns real IDs after
  // checking the originals and revalidates the expense on save.
  const preview = expensePreview(
    {
      ...d,
      expense: {
        ...e,
        documents: files.length ? [...e.documents, "pending"] : e.documents,
      },
    },
    feeValue,
    statement,
  );
  const needsDates = preview.vatDates.length > 0;
  const suggestedDay = needsDates ? suggestedExpenseVatDate(e) : null;
  const frequency = taxSettingsOn(data, e.vatDate || suggestedDay || e.date).vatFrequency;
  const breakdown = preview.items.map((v, k) => {
    const asset = d.assets.find((a) => a.itemId === e.items[k].id);
    return {
      business: v.business,
      private: v.private,
      input: v.input,
      disallowed: v.disallowed,
      depreciation: asset
        ? (assetSchedule(asset, v.deductible)[0]?.amount ?? 0)
        : 0,
      income: asset
        ? (assetSchedule(asset, v.deductible)[0]?.amount ?? 0)
        : v.deductible,
    };
  });
  const totals = breakdown.reduce(
    (x, v) => ({
      business: x.business + v.business,
      private: x.private + v.private,
      input: x.input + v.input,
      disallowed: x.disallowed + v.disallowed,
      depreciation: x.depreciation + v.depreciation,
      income: x.income + v.income,
    }),
    {
      business: 0,
      private: 0,
      input: 0,
      disallowed: 0,
      income: 0,
      depreciation: 0,
    },
  );
  const created = !saved;
  const dirty =
    (d !== startingDraft && JSON.stringify(d) !== JSON.stringify(startingDraft)) ||
    files.length > 0 ||
    checking;
  const unchanged =
    !!saved && !dirty && JSON.stringify(initial) === JSON.stringify(saved);
  useUnsavedChanges(dirty && !actions.busy, t("Discard unsaved changes?"));

  /**
   * Apply a change to the draft and update dependent suggestions. Preserve explicit
   * choices of VAT status or period and independently edited payment shares.
   */
  function patch(p: Partial<Expense>, updatedAssets?: Asset[]) {
    const expense = { ...e, ...p };
    if (p.status !== undefined) manualStatus.current = true;
    if (created && p.date && !manualStatus.current)
      expense.status = taxSettingsOn(data, p.date).vatStatus;
    if (expense.feeStatementKept && (!exemptFee(expense) ||
        expense.supplier !== e.supplier || expense.date !== e.date || expense.total !== e.total))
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
    // Retain a saved day within the right month and any explicit override.
    if (p.vatDate === undefined && !manualPeriod.current) {
      const next = suggestedExpenseVatDate(expense);
      const followsSuggestion = suggestedDay &&
        e.vatDate?.slice(0, 7) === suggestedDay.slice(0, 7);
      if (next && (!e.vatDate || (followsSuggestion && next !== suggestedDay))) {
        expense.vatDate = next;
      } else if (followsSuggestion && !next && (p.received === null || p.serviceDate === null)) {
        // A date input can be empty while the user is typing its replacement.
        expense.vatDate = null;
      }
    }
    // Keep the new debit split in sync until a payment or allocation is edited separately.
    let payments = d.payments;
    if (
      created &&
      p.total !== undefined &&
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
        const amount = Math.min(p.total, available);
        payments = [
          {
            ...payment,
            amount,
            links: [{ ...link, amount, bankAmount: amount }],
          },
        ];
      }
    }
    const reset =
      p.status !== undefined ||
      p.currency !== undefined ||
      p.date !== undefined ||
      p.total !== undefined;
    change({
      ...d,
      expense,
      payments,
      assets:
        updatedAssets ??
        (reset
          ? expense.items.flatMap(
              (i) =>
                suggest(
                  i,
                  expense,
                  d.assets.find((a) => a.itemId === i.id),
                ) ?? [],
            )
          : d.assets),
    });
  }

  /**
   * Ask before discarding amounts, rates and payment links in the old currency. Only
   * seed amounts supported by the remaining statement evidence.
   */
  function switchCurrency(currency: CurrencyCode) {
    if (
      (e.total || d.payments.length || e.items.some((i) => i.amount)) &&
      !window.confirm(
        t(
          "Change currency and reset amounts, rates and payment links in this draft?",
        ),
      )
    )
      return;
    setBasis({});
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
    change({
      expense,
      payments,
      assets: expense.items.flatMap(
        (i) =>
          suggest(
            i,
            expense,
            d.assets.find((a) => a.itemId === i.id),
          ) ?? [],
      ),
    });
  }

  /**
   * Replace a purchase line and its asset suggestion. A single ordinary item can
   * determine the bill total. For mixed items the user retains control of that total.
   */
  function edit(item: Item, changes: Partial<Item>) {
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
    if (changes.vat !== undefined && isReverse(changes.vat))
      setSameDates(false);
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
    patch(update, [
      ...d.assets.filter((a) => a.itemId !== item.id),
      ...(asset ? [asset] : []),
    ]);
  }
  function updateAsset(a: Asset, p: Partial<Asset>) {
    change({
      ...d,
      assets: d.assets.map((x) => (x === a ? { ...a, ...p } : x)),
    });
  }

  /**
   * Inspect originals locally and deduplicate by digest against stored and queued
   * files. Keep new bytes in the editor until the expense is saved.
   */
  async function choose(list: File[]) {
    if (checking || actions.busy || !list.length) return;
    setChecking(true);
    setError("");
    try {
      const seen = new Set<string>();
      const docs = new Set(e.documents);
      const selected: File[] = [];
      for (const file of [...files, ...list]) {
        if (file.size > 10485760)
          throw new Error("Use a PDF, JPEG, PNG or XML file up to 10 MB.");
        const info = await inspect(
          file.name,
          new Uint8Array(await file.arrayBuffer()),
        );
        const existing = b.documents.find((doc) => doc.digest === info.digest);
        if (existing) docs.add(existing.id);
        else if (!seen.has(info.digest)) selected.push(file);
        seen.add(info.digest);
      }
      // Include the per-file authentication tag when estimating encrypted storage, as
      // the object quota applies to ciphertext bytes.
      if (
        docs.size + selected.length > 100 ||
        b.documents.length + selected.length > 1000 ||
        [...b.documents, ...selected].reduce((sum, f) => sum + f.size + 16, 0) >
          100 * 1024 * 1024
      )
        throw new Error(
          "Too many supporting documents or too little private file space.",
        );
      patch({ documents: [...docs] });
      queue(selected);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid request.");
    } finally {
      setChecking(false);
    }
  }
  const formId = useId();
  const split = e.items.length > 1;
  const used = useMemo(
    () => (preferred ? (bankBalances(b).get(preferred.id) ?? 0) : 0),
    [preferred, b],
  );
  const partial = preferred && used > 0 && used < -preferred.amountMinor;
  const stillConfirmed =
    confirmed && !preview.reasons.length && taxFacts(d) === taxFacts(saved);
  const needsReview = !stillConfirmed && confirmed;
  const advancesBatch = !!actions.skip && !!preferred && allocations.balance(preferred) === 0;
  const previewExplanation = preview.entries.length
    ? advancesBatch
      ? t("Includes eligible payments and VAT in the tax preview.")
      : undefined
    : preview.rentYears.length && preview.rentYears.every((year) => !supported(year + "-01-01"))
      ? t("Confirmation records the rent allocation. This payment falls outside the available EÜR preview.")
      : t("There are no amounts to include yet.");
  const splitContext = Array.from(allocations.allocated).some(
    ([id, amount]) => amount !== -allocations.rows.get(id)!.amountMinor,
  );
  const attention =
    preview.reasons.includes(
      "Check the document, supply date, receipt date and VAT period.",
    ) || preview.reasons.includes("Check the VAT reporting period.");
  const jump = (selector: string) => {
    const target = document
      .getElementById(formId)
      ?.querySelector<HTMLElement>(selector);
    if (target) revealField(target);
  };
  useEffect(() => {
    if (!section || section === "delete") return;
    const form = document.getElementById(formId);
    const target =
      form?.querySelector<HTMLElement>(
        section === "receipt"
          ? ".fee-statement-choice, input[type=file]"
          : section === "payment"
            ? ".expense-payments summary, .matched-payment .expense-link"
            : ".expense-checks button",
      ) ?? form?.querySelector<HTMLElement>(".tax-dates summary, .tax-impact summary");
    if (target) revealField(target);
  }, [formId, section]);

  /**
   * Map each preview blocker to the field that can resolve it. Keep these selectors
   * in sync with the conditional controls and the reason keys in the accounting
   * rules.
   */
  function check(reason: (typeof preview.reasons)[number]) {
    switch (reason) {
      case "Check whether this fee was charged for just this conversion.":
        return ".year-end-check input";
      case "Confirm that you kept the fee statement or add evidence.":
        return ".fee-statement-choice, input[type=file]";
      case "Missing evidence":
        return "input[type=file]";
      case "Check the supplier and item total.":
        return !e.supplier.trim()
          ? ".purchase-supplier"
          : ".item-amounts input";
      case "Choose a VAT treatment for each item.":
        return '[data-vat="pending"] .purchase-vat-reason' +
          ', [data-vat="pending"]:not(:has(.purchase-vat-reason)) .purchase-vat-choice';
      case "Check the reason for no VAT. Freiberio can’t complete tax review for imports or other special cases.":
        return '[data-vat="import"] .purchase-vat-reason';
      case "Check the foreign VAT on the invoice. Freiberio can’t include purchases with foreign VAT in the tax preview.":
        return '[data-vat="foreign"] .purchase-vat-choice';
      case "Check the reverse charge treatment. Freiberio can’t include domestic reverse charge purchases in the tax preview.":
        return '[data-vat="domestic"] .purchase-vat-reason';
      case "Enter the rent period and due date to determine the EÜR year.":
        return ".rent-period-fields input[data-missing=true]";
      case "Enter the business-use percentage of your rent.":
        return ".rent-share-missing input";
      case "Check your VAT status.":
        return ".purchase-status";
      case "Check partial input VAT entitlement.":
        return '.vat-limit[data-partial="true"] input';
      case "Check the income tax deduction limit in advanced settings. Restricted deductions require separate reporting.":
        return '.income-limit[data-limited="true"] input';
      case "Enter the share you use for work. If the purchase is entirely private, classify it as personal in Bank.":
        return '.missing-business-share input';
      case "Check the expense category. Freiberio can’t include this category in the tax preview.":
        return '[data-review-category="true"] .category-trigger';
      case "Check the document, supply date, receipt date and VAT period.":
        return ".tax-dates input[type=date]:not(:disabled), .tax-dates .invoice-verified";
      case "Check the VAT reporting period.":
        return ".tax-dates select:not(:disabled), .tax-dates .invoice-verified";
      case "Enter the foreign VAT rate to save this purchase.":
        return '[data-vat="foreign"] .item-amounts label:nth-child(4) input';
      case "Payment exceeds the remaining balance.":
        return ".allocation-error";
      case "Review the asset, business use and depreciation.":
        return ".asset-name";
      default:
        return ".tax-impact summary";
    }
  }
  if (deleting && saved && !preferred) {
    const bill = saved.expense;
    const matches = saved.payments.flatMap((p) => p.links);
    const rows = new Map(data.rows.map((r) => [r.id, r]));
    const back = () => {
      if (actions.busy) return;
      if (section === "delete") actions.close();
      else setDeleting(false);
    };
    return (
      <Dialog key="delete" title={t("Delete expense?")} onClose={back}>
        <div className="finance-stack">
          <strong>{bill.supplier} · {bill.reference && bill.reference + " · "}
            {formatDay(bill.date)} · {formatRate(bill.total, bill.currency)}</strong>
          <p>{t("This removes the expense from Expenses and from the tax preview.")}</p>
          {saved.payments.length > 0 && <p>{t("Recorded payments to remove: {count}", { count: saved.payments.length })}</p>}
          {matches.length > 0 && (
            <div>
              <p>{t("These bank amounts will be available to classify again.")}</p>
              <ul>{matches.map((m) => {
                const row = rows.get(m.bankId)!;
                return <li key={m.id}>{formatDay(row.date)} · {row.description} · {formatRate(m.bankAmount, row.currencyCode)}</li>;
              })}</ul>
            </div>
          )}
          {bill.documents.length > 0 && <p>{t("Deleting the expense removes access to its attached documents from Expenses.")}</p>}
          {saved.assets.length > 0 && <p>{t("Deleting the expense also removes its assets from the asset register.")}</p>}
          {actions.error && <p role="alert">{errorText(actions.error)}</p>}
          <div className="finance-actions">
            <button type="button" className="button secondary" disabled={actions.busy} data-initial-focus onClick={back}>{t("Cancel")}</button>
            <button type="button" className="button danger" disabled={actions.busy} onClick={() =>
              actions.save({ action: "deleteExpense", id: bill.id, revision: b.revision })
            }>{t("Delete expense")}</button>
          </div>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog
      drawer={actions.drawer}
      toolbar={
        <>
          {actions.toolbar}
          {!preferred && saved && !fee && (
            <button type="button" className="expense-link" disabled={actions.busy} onClick={() => setDeleting(true)}>
              {t("Delete expense")}
            </button>
          )}
          {preferred && !actions.skip && !splitContext && (
            <div className="bank-draft-context">
              {preferred.description} · {preferred.account} ·{" "}
              {formatRate(preferred.amountMinor, preferred.currencyCode)}
            </div>
          )}
        </>
      }
      footer={
        <>
          {allocations.invalid ? (
            <button
              type="button"
              className="expense-link review-jump"
              onClick={() => jump(".allocation-error")}
            >
              {t("Check allocations")}
            </button>
          ) : (
            !!preview.reasons.length && (
              <button
                type="button"
                className="expense-link review-jump"
                onClick={() => jump(".expense-checks button")}
              >
                {preview.reasons.length === 1
                  ? t("1 check remaining")
                  : t("{count} checks remaining", {
                      count: preview.reasons.length,
                    })}
              </button>
            )
          )}
          <PreviewActions
            actions={actions}
            form={formId}
            disabled={blocked}
            eligible={!preview.reasons.length}
            confirmed={stillConfirmed}
            unchanged={unchanged}
            advancesBatch={advancesBatch}
            cancel={
              partial && actions.skip
                ? undefined
                : t(partial ? "Close" : "Cancel")
            }
            explanation={
              !blocked && !stillConfirmed && !preview.reasons.length
                ? previewExplanation
                : undefined
            }
            warning={
              needsReview && !blocked
                ? t(
                    "Saving without confirmation removes the previous {amount} expense and its tax entries from the preview.",
                    {
                      amount: formatCurrency(
                        saved.expense.total,
                        saved.expense.currency,
                      ),
                    },
                  )
                : undefined
            }
            reopen={{
              id: e.id,
              kind: "expense",
              revision: b.revision,
              effect: t(
                "This removes the expense and its tax entries from the preview until you confirm it again.",
              ),
            }}
          />
        </>
      }
      title={t(created ? "New expense" : "Edit expense")}
      titleHelp="expense"
      onClose={actions.close}
      onKeyDown={saveWithoutConfirming}
    >
      {created && suggestions}
      {splitContext && (
        <ExpenseSplits
          data={data}
          draft={d}
          allocations={allocations}
          confirmed={stillConfirmed}
        />
      )}
      <InvalidAmounts.Provider value={setInvalidAmounts}>
        <form
          id={formId}
          className="bank-form expense-editor"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (blocked || (unchanged && stillConfirmed)) return;
            const submit = (ev.nativeEvent as SubmitEvent)
              .submitter as HTMLButtonElement | null;
            if (
              submit?.value === "confirm" &&
              (stillConfirmed || preview.reasons.length)
            )
              return;
            void actions.save(
              {
                action: "expense",
                bankId: preferred?.id,
                revision: b.revision,
                ...d,
                confirm:
                  submit?.value === "confirm"
                    ? "confirm"
                    : stillConfirmed
                      ? "keep"
                      : "review",
                documents: [],
              },
              files,
            );
          }}
        >
          <fieldset
            className="finance-stack"
            disabled={checking || actions.busy}
          >
            <div className="finance-grid purchase-main">
              <label>
                {t("Supplier")}
                <input
                  className="purchase-supplier"
                  required
                  maxLength={250}
                  value={e.supplier}
                  onChange={(ev) => patch({ supplier: ev.target.value })}
                />
              </label>
              <label>
                {t("Expense date")}
                <input
                  type="date"
                  required
                  value={e.date}
                  onChange={(ev) => patch({ date: ev.target.value })}
                />
              </label>
            </div>
            {split && (
              <div className="finance-grid">
                <Money
                  key={e.currency}
                  label={t("Total expense") + " · " + e.currency}
                  disabled={fee}
                  currency={e.currency}
                  value={e.total}
                  set={(total) => patch({ total })}
                />
                <div className="split-running" aria-live="polite">
                  <strong>
                    {t("Gross")} {m(preview.total.gross)}
                  </strong>
                  {preview.total.gross !== e.total && (
                    <span className="posting-warning">
                      {t("Difference")} {m(e.total - preview.total.gross)}
                    </span>
                  )}
                </div>
              </div>
            )}
            <section className="finance-stack purchase-lines">
              {e.items.map((item, k) => {
                const v = preview.items[k];
                const homeRent = item.category === "homeRent";
                const noVatFee = feeCategory(item.category) && item.vat === "exempt";
                const inclusive = homeRent || (basis[item.id] ?? item.inclusive);
                const a = d.assets.find((x) => x.itemId === item.id);
                const options = assetOptions(item, e);
                return (
                  <div
                    className={
                      split ? "finance-item purchase-item" : "purchase-item"
                    }
                    data-vat={item.vat}
                    data-review-category={reportingRules.categories[item.category] === "review"}
                    key={item.id}
                  >
                    {split && (
                      <div className="finance-actions">
                        <strong>
                          {t("Item")} {k + 1}
                        </strong>
                        {e.items.length > 1 && (
                          <button
                            type="button"
                            className="button small secondary"
                            onClick={() =>
                              patch(
                                {
                                  items: e.items.filter((i) => i !== item),
                                  ...(e.items.length === 2
                                    ? {
                                        total: impact(
                                          e.items.find((i) => i !== item)!,
                                          e.status,
                                        ).gross,
                                      }
                                    : {}),
                                },
                                d.assets.filter((x) => x !== a),
                              )
                            }
                          >
                            {t("Remove")}
                          </button>
                        )}
                      </div>
                    )}
                    <label>
                      {t("Expense category")}
                      {fee ? (
                        <strong>{t("Currency conversion fees")}</strong>
                      ) : (
                        <CategoryPicker
                          expenses={b.expenses}
                          supplier={e.supplier}
                          value={item.category}
                          set={(category) =>
                            edit(item, categoryChange(item, category as Category, e.status))
                          }
                        />
                      )}
                    </label>
                    <div className="finance-grid item-amounts">
                      <Money
                        key={e.currency}
                        positive
                        label={t(homeRent ? "Full rent" : "Amount") + " · " + e.currency}
                        currency={e.currency}
                        disabled={fee}
                        value={inclusive ? v.gross : v.net}
                        set={(amount) => edit(item, { amount, inclusive })}
                      />
                      {homeRent ? (
                        <p>{t("No VAT charged")}</p>
                      ) : (
                        <>
                          {!noVatFee && <label>
                            {t("Amount basis")}
                            <select
                              value={inclusive ? "gross" : "net"}
                              onChange={(ev) =>
                                setBasis({
                                  ...basis,
                                  [item.id]: ev.target.value === "gross",
                                })
                              }
                            >
                              <option value="gross">{t("Gross")}</option>
                              <option value="net">{t("Net")}</option>
                            </select>
                          </label>}
                          <PurchaseVat
                            key={item.category}
                            item={item}
                            set={(vat) => edit(item, { vat })}
                          />
                        </>
                      )}
                      {item.vat === "foreign" && (
                        <Money
                          label={t("Foreign VAT") + " %"}
                          currency="EUR"
                          percent
                          value={item.foreignRate}
                          set={(foreignRate) => edit(item, { foreignRate })}
                        />
                      )}
                      {homeRent ? (
                        <div className={item.business ? undefined : "rent-share-missing"}>
                          <Money
                            label={t("Business use of rent") + " %"}
                            currency="EUR"
                            percent
                            optional
                            value={item.business || null}
                            set={(business) => edit(item, { business: business ?? 0 })}
                          />
                        </div>
                      ) : (
                        <div className={item.business ? undefined : "missing-business-share"}>
                          <Money
                            label={t("Professional use") + " %"}
                            currency="EUR"
                            percent
                            describedBy={formId + "-business-" + item.id}
                            value={item.business}
                            set={(business) => edit(item, { business })}
                          />
                        </div>
                      )}
                    </div>
                    {!homeRent && (
                      <small className="item-breakdown" id={formId + "-business-" + item.id}>
                        {item.business === 10000 || !v.gross
                          ? t("Enter the share you use for work. Freiberio excludes the rest.")
                          : t("Business {business} · Private {private}", {
                              business: m(v.business), private: m(v.private),
                            })}
                      </small>
                    )}
                    {homeRent && (
                      <div className="rent-period-fields finance-stack">
                        <div className="finance-grid">
                          <label>
                            {t("Rent period (month)")}
                            <input type="month" value={item.rentPeriod ?? ""}
                              data-missing={!item.rentPeriod}
                              onChange={(ev) => edit(item, { rentPeriod: ev.target.value || undefined })}
                            />
                          </label>
                          <label>
                            {t("Rent due date")}
                            <input type="date" value={item.rentDueDate ?? ""}
                              data-missing={!item.rentDueDate}
                              onChange={(ev) => edit(item, { rentDueDate: ev.target.value || undefined })}
                            />
                          </label>
                        </div>
                        <div aria-live="polite">
                          {d.payments.filter((p) => p.date).map((p) => {
                            const year = rentEuerYear(item, p.date);
                            return (
                              <p className="field-note" key={p.id}>
                                {year === null
                                  ? t("Paid on {date}. Enter the rent month and contractual due date to check the year-end rule.", { date: formatDay(p.date) })
                                  : t("Paid on {date} · EÜR year {year}", { date: formatDay(p.date), year })}
                                {year !== null && !supported(year + "-01-01") && " · " + t("Outside the available EÜR preview")}
                              </p>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {homeRent && item.business > 0 && (
                      <small className="item-breakdown" aria-live="polite">
                        {t("Professional amount")} {m(v.business)} · {t("Private amount")} {m(v.private)}
                      </small>
                    )}
                    {!homeRent && !noVatFee && !!v.gross && item.vat !== "pending" && (
                      <small className="item-breakdown">
                        {t("Net")} {m(v.net)} · {t("VAT")} {m(v.vat)}
                        {(!inclusive || split) &&
                          " · " + t("Gross") + " " + m(v.gross)}
                        {v.reverse > 0 &&
                          " · " + t("Reverse charge VAT") + " " + m(v.reverse)}
                      </small>
                    )}
                    {a && options && (
                      <>
                        <strong>{t("Depreciation")}</strong>
                        <div className="finance-grid">
                          <label>
                            {t("Asset name")}
                            <input
                              className="asset-name"
                              value={a.name}
                              onChange={(ev) =>
                                updateAsset(a, { name: ev.target.value })
                              }
                            />
                          </label>
                          <label>
                            {t("Acquisition date")}
                            <input
                              type="date"
                              required
                              value={a.date}
                              onChange={(ev) =>
                                updateAsset(a, { date: ev.target.value })
                              }
                            />
                          </label>
                          <label>
                            {t("Depreciation")}
                            <select
                              value={a.method}
                              onChange={(ev) =>
                                updateAsset(a, {
                                  method: ev.target.value as Asset["method"],
                                })
                              }
                            >
                              <option value="review">
                                {t("Needs review")}
                              </option>
                              {supported(e.date) && e.currency === "EUR" && (
                                <>
                                  {options.gwg && a.standalone && (
                                    <option value="gwg">
                                      {t("Low-value asset (GWG)")}
                                    </option>
                                  )}
                                  {options.it && (
                                    <option value="it">
                                      {t("One-year IT depreciation")}
                                    </option>
                                  )}
                                  <option value="linear">
                                    {t("Straight-line depreciation")}
                                  </option>
                                </>
                              )}
                            </select>
                          </label>
                          {a.method === "linear" && (
                            <label>
                              {t("Useful life in years")}
                              <input
                                type="number"
                                min={1}
                                max={100}
                                value={a.years}
                                onChange={(ev) =>
                                  updateAsset(a, {
                                    years: Number(ev.target.value),
                                  })
                                }
                              />
                            </label>
                          )}
                        </div>
                        {a.method === "linear" && a.years !== options.life && (
                          <label>
                            {t("Reason or source for the useful life")}
                            <input
                              maxLength={250}
                              value={a.basis ?? ""}
                              onChange={(ev) =>
                                updateAsset(a, { basis: ev.target.value })
                              }
                            />
                          </label>
                        )}
                        {a.method === "gwg" && options.register && (
                          <small>
                            {t(
                              "Keep this low-value asset in the asset register.",
                            )}
                          </small>
                        )}
                        {options.gwg && (
                          <label className="inline-check">
                            <input
                              type="checkbox"
                              checked={a.standalone}
                              onChange={(ev) =>
                                updateAsset(a, {
                                  standalone: ev.target.checked,
                                  method: "review",
                                })
                              }
                            />
                            {t("Can be used independently")}
                          </label>
                        )}
                        <small>
                          {t(
                            "Check asset eligibility and useful life before confirming.",
                          )}
                        </small>
                      </>
                    )}
                  </div>
                );
              })}
              {!fee && (
                <button
                  type="button"
                  className="expense-link add-line"
                  onClick={() =>
                    patch({
                      items: [
                        ...e.items,
                        newItem(Math.max(0, e.total - preview.total.gross)),
                      ],
                    })
                  }
                >
                  {t("Add item")}
                </button>
              )}
            </section>
            <section className="finance-stack purchase-proof">
              {statement && (
                <div className="finance-info fee-statement">
                  <strong>{t("Linked bank statement")} · {statement.account}</strong>
                  <span>{formatDay(statement.date)} · {statement.externalId || statement.description}</span>
                  <small>{t("Keep the original statement showing this fee. No separate upload is needed.")}</small>
                </div>
              )}
              {statementChoice && (
                <div className="review-check">
                  <label className="inline-check">
                    <input type="checkbox" className="fee-statement-choice"
                      checked={!!e.feeStatementKept}
                      aria-describedby={formId + "-statement"}
                      onChange={(ev) => patch({ feeStatementKept: ev.target.checked ? true : undefined })} />
                    {t("I’ve kept a statement showing this fee")}
                  </label>
                  <small id={formId + "-statement"}>
                    {t("It must show the fee amount and currency. You can also upload evidence below.")}
                  </small>
                </div>
              )}
              {e.documents.map((id) => (
                <ReceiptFile
                  key={id}
                  file={b.documents.find((x) => x.id === id)!}
                  remove={() =>
                    patch({
                      documents: e.documents.filter((ref) => ref !== id),
                    })
                  }
                />
              ))}
              {files.map((f, index) => (
                <ReceiptFile
                  key={f.name + f.lastModified + index}
                  file={f}
                  remove={() => queue(files.filter((x) => x !== f))}
                />
              ))}
              <div className="proof-actions">
                <div className="upload-with-help">
                  <label>
                    <span
                      className={
                        "button secondary expense-upload" +
                        (dragging ? " dragging" : "")
                      }
                      onDragOver={(ev) => {
                        ev.preventDefault();
                        setDragging(true);
                      }}
                      onDragLeave={() => setDragging(false)}
                      onDrop={(ev) => {
                        ev.preventDefault();
                        setDragging(false);
                        void choose(Array.from(ev.dataTransfer.files));
                      }}
                    >
                      <Paperclip size={16} aria-hidden />
                      {t(uploadLabel)}
                      <input
                        type="file"
                        aria-label={t(uploadLabel)}
                        multiple
                        accept=".pdf,.jpg,.jpeg,.png,.xml"
                        onChange={(ev) => {
                          void choose(Array.from(ev.target.files ?? []));
                          ev.target.value = "";
                        }}
                      />
                    </span>
                  </label>
                  <TermHelp term="receipt" />
                </div>
                <details className="receipt-options">
                  <summary>
                    {t("Receipt options")}
                    {e.external ? " · " + t(evidence(e, statement)) : ""}
                    {e.reference && " · " + e.reference}
                  </summary>
                  <div className="finance-stack">
                    <small>{t("PDF, JPEG, PNG or XML · 10 MB each.")}</small>
                    <label>
                      {t("Document reference")}
                      <input
                        maxLength={250}
                        required={e.external}
                        value={e.reference}
                        onChange={(ev) => patch({ reference: ev.target.value })}
                      />
                    </label>
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={e.external}
                        onChange={(ev) =>
                          patch({ external: ev.target.checked })
                        }
                      />
                      {t("I keep the evidence elsewhere under this reference.")}
                    </label>
                  </div>
                </details>
              </div>
              {feeValue !== undefined && (
                <div className="finance-info">
                  {t("Conversion fee in EUR")} · {formatRate(feeValue, "EUR")}
                  <small>
                    {t(
                      "Freiberio subtracts the bank credit from the amount before fees. Check the original GBP fee and its VAT treatment on your conversion statement.",
                    )}
                  </small>
                </div>
              )}
            </section>
            {yearEndConversionFee(d) && (
              <YearEndCheck
                fee
                date={d.payments[0].date}
                checked={!!e.oneOffConversionFee}
                onChange={(checked) => patch({ oneOffConversionFee: checked || undefined })}
              />
            )}
            <Payments
              key={e.currency}
              data={data}
              expense={e}
              payments={d.payments}
              allocations={allocations}
              set={(payments) => change({ ...d, payments })}
              preferred={preferred}
            />
            {needsDates && (
              <details
                className="tax-dates"
                open={
                  attention ||
                  !e.invoiceChecked ||
                  !e.received ||
                  !e.serviceDate ||
                  !e.vatDate
                }
              >
                <summary>
                  {t("Tax details")} ·{" "}
                  {t(stillConfirmed ? "Confirmed" : "Needs review")}
                  {e.vatDate && " · " + formatVatPeriod(e.vatDate, frequency, dateLocale)}
                </summary>
                <div className="finance-stack">
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={sameDates}
                      onChange={(ev) => {
                        setSameDates(ev.target.checked);
                        if (ev.target.checked) manualPeriod.current = false;
                        if (ev.target.checked)
                          patch({
                            serviceDate: e.date || null,
                            received: e.date || null,
                            vatDate: e.date || null,
                          });
                      }}
                    />
                    {t(
                      "Use the expense date for supply, invoice receipt and VAT reporting",
                    )}
                  </label>
                  <div className="finance-grid">
                    {(
                      [
                        ["serviceDate", "Supply date"],
                        ["received", "Invoice received"],
                      ] as const
                    ).map(([field, label]) => (
                      <label key={field}>
                        {t(label)}
                        <input
                          type="date"
                          disabled={sameDates}
                          value={e[field] ?? ""}
                          onChange={(ev) =>
                            patch({ [field]: ev.target.value || null })
                          }
                        />
                      </label>
                    ))}
                  </div>
                  <VatPeriodField
                    settings={data}
                    value={e.vatDate}
                    original={initial.expense.vatDate}
                    reference={e.date || initial.expense.date}
                    suggestion={suggestedDay}
                    source="purchase"
                    showMonth={e.items.some((i) => isReverse(i.vat)) || e.currency !== "EUR"}
                    disabled={sameDates}
                    onChange={(vatDate) => {
                      manualPeriod.current = vatDate !== suggestedDay;
                      patch({ vatDate });
                    }}
                  />
                  {suggested && created && (
                    <small>
                      {t(
                        "Suggested dates are editable. Verify them against your documents.",
                      )}
                    </small>
                  )}
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      className="invoice-verified"
                      checked={e.invoiceChecked}
                      onChange={(ev) =>
                        patch({ invoiceChecked: ev.target.checked })
                      }
                    />
                    {t(
                      "I checked the invoice, VAT entitlement and reporting period.",
                    )}
                  </label>
                  <small>
                    {t("Your VAT status at purchase")} · {t(vatStatusOptions.find((v) => v.value === e.status)!.label)}
                    {e.items.map((item, k) => hasInputSetting(item) && (
                      <span key={item.id}>
                        {" · "}
                        {split && t("Item") + " " + (k + 1) + " "}
                        {t("Input VAT entitlement")} {number(item.input / 100)}%
                      </span>
                    ))}
                  </small>
                  {confirmed && (
                    <small>
                      {t(
                        "Changes to tax details or payments require a new confirmation. Notes and extra documents keep the current confirmation.",
                      )}
                    </small>
                  )}
                </div>
              </details>
            )}
            <details className="expense-notes">
              <summary>
                {t("Notes")}
                {e.notes &&
                  " · " +
                    e.notes.slice(0, 55) +
                    (e.notes.length > 55 ? "…" : "")}
              </summary>
              <label>
                {t("Notes")}
                <textarea
                  rows={2}
                  maxLength={5000}
                  value={e.notes}
                  onChange={(ev) => patch({ notes: ev.target.value })}
                />
              </label>
            </details>
            {!simpleBankRent && (
              <AdvancedPurchase
                attention={
                  e.currency !== "EUR" ||
                  e.status !== data.status ||
                  !["REGULAR", "SMALL_BUSINESS"].includes(e.status) ||
                  e.items.some(
                    (i) =>
                      (hasInputSetting(i) && i.input !== 10000) ||
                      i.deduction !== 10000 ||
                      isReverse(i.vat),
                  )
                }
              >
                <summary>
                  {t("Advanced settings")} · {e.currency} ·{" "}
                  {t(vatStatusOptions.find((v) => v.value === e.status)!.label)}
                  {e.items.some((i) => i.deduction !== 10000 || (hasInputSetting(i) && i.input !== 10000)) &&
                    <> · {t("Adjusted deductions")}</>}
                </summary>
                <PurchaseSettings
                  expense={e}
                  current={data.status}
                  matchingCurrency={matchingCurrency}
                  fee={fee}
                  changeStatus={(status) => patch({ status })}
                  changeCurrency={switchCurrency}
                />
                {e.items.map((item, index) => (
                  <ItemDeductions key={item.id} expense={e} item={item}
                    index={index} amounts={preview.items[index]} edit={edit} />
                ))}
                {fee && (
                  <small>
                    {t(
                      "Reverse the bank conversion to change this fee or its payment.",
                    )}
                  </small>
                )}
                {(feeValue === undefined || e.valuations.length > 0) && (
                  <Valuations
                    assets={!!d.assets.length}
                    currency={e.currency}
                    amount={e.total}
                    date={needsDates ? (e.vatDate ?? e.date) : e.date}
                    values={e.valuations}
                    set={(valuations) => patch({ valuations })}
                  />
                )}
              </AdvancedPurchase>
            )}
            <details className="tax-impact">
              <summary>{t("Tax impact")}</summary>
              {(split ? [totals, ...breakdown] : [totals]).map((v, k) => {
                return (
                  <div key={k} className="finance-item">
                    <strong>
                      {k === 0 ? t("Total expense") : t("Item") + " " + k}
                    </strong>
                    {(
                      [
                        ["Professional amount", v.business],
                        ["Private amount", v.private],
                        ["Deductible input VAT", v.input],
                        ["Income tax expense", v.income],
                        ["Non-deductible amount", v.disallowed],
                      ] as const
                    ).map(([label, amount]) => (
                      <div className="finance-total" key={label}>
                        <span>{t(label)}</span>
                        <strong>{m(amount)}</strong>
                      </div>
                    ))}
                    {!!v.depreciation && (
                      <div className="finance-total">
                        <span>{t("Estimated depreciation")}</span>
                        <strong>{m(v.depreciation)}</strong>
                      </div>
                    )}
                  </div>
                );
              })}
              <small>{t("Estimates before payment timing and review.")}</small>
              <PostingEstimate entries={preview.entries} frequency={frequency} />
            </details>
            {initial.expense.confirmed && !confirmed && (
              <p className="posting-warning">
                {t("Calculation rules changed. Review and confirm again.")}
              </p>
            )}
            {!!preview.reasons.length && (
              <details className="expense-checks" open={!created || dirty}>
                <summary>{t("Review before confirming")}</summary>
                {preview.reasons.map((reason) => (
                  <button
                    type="button"
                    className="expense-link posting-warning"
                    key={reason}
                    onClick={() => jump(check(reason))}
                  >
                    {t(reviewMessage(reason))}
                  </button>
                ))}
              </details>
            )}
          </fieldset>
          {(error || actions.error) && (
            <p ref={alert} tabIndex={-1} role="alert" className="error-message">
              {errorText(error || actions.error)}
            </p>
          )}
        </form>
      </InvalidAmounts.Provider>
    </Dialog>
  );
}
