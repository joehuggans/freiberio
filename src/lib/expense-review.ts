/**
 * @file Decide what the expense editor can preview and submit. Use the same
 * accounting calculations as the ledger, which independently validates the
 * actual documents and tax facts in vault/bank-tax-review.ts.
 */

import {
  assetSchedule,
  currentConfirmation,
  expensePreview,
  suggestedExpenseVatDate,
} from "./accounting";
import type { BankTransaction } from "./bank";
import {
  exemptFee,
  receiptOptional,
  taxFacts,
  type Draft,
  type Finance,
  type expenseAllocations,
} from "./ledger";
import { taxSettingsOn } from "./profile-history";
import type { BankRequest } from "./vault/bank-commands";

type Allocations = ReturnType<typeof expenseAllocations>;

/** Evaluate proposed links including their bank-side currency and signed amount. */
export function expenseLinks(
  data: Finance,
  d: Draft,
  allocations: Allocations,
) {
  const e = d.expense;
  const linkedRows = Array.from(allocations.allocated.keys(), (id) =>
    allocations.rows.get(id),
  );
  const matchingCurrency =
    linkedRows.length > 0 &&
    linkedRows.every(
      (row) =>
        row &&
        row.currencyCode === e.currency &&
        (!row.original || row.original.currency === e.currency),
    );
  const simpleBankRent =
    e.items.every(
      (item) => item.category === "homeRent" && item.deduction === 10000,
    ) &&
    e.currency === "EUR" &&
    e.status === data.status &&
    (e.status === "REGULAR" || e.status === "SMALL_BUSINESS") &&
    !e.valuations.length &&
    allocations.allocated.size > 0 &&
    Array.from(allocations.allocated.keys()).every((id) => {
      const row = allocations.rows.get(id);
      return row?.currencyCode === "EUR" && !row.original;
    });
  const splitContext = Array.from(allocations.allocated).some(
    ([id, amount]) => amount !== -allocations.rows.get(id)!.amountMinor,
  );
  return { matchingCurrency, simpleBankRent, splitContext };
}

/** Sum the displayed first-year deductions. Later years stay in the asset schedule. */
function expenseBreakdown(
  d: Draft,
  preview: ReturnType<typeof expensePreview>,
) {
  const e = d.expense;
  const breakdown = preview.items.map((v, k) => {
    const asset = d.assets.find((a) => a.itemId === e.items[k].id);
    const depreciation = asset
      ? (assetSchedule(asset, v.deductible)[0]?.amount ?? 0)
      : 0;
    return {
      business: v.business,
      private: v.private,
      input: v.input,
      disallowed: v.disallowed,
      depreciation,
      income: asset ? depreciation : v.deductible,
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
  return { breakdown, totals };
}

/**
 * Re-evaluate the preview on each draft edit. A proposed match may already
 * be in the opening draft, so compare tax facts with the stored expense.
 */
export function expenseReview(
  data: Finance,
  d: Draft,
  {
    saved,
    feeValue,
    statement,
    pendingFiles,
  }: {
    saved?: Draft;
    feeValue?: number;
    statement?: BankTransaction;
    pendingFiles: boolean;
  },
) {
  const e = d.expense;
  const statementChoice =
    exemptFee(e) &&
    !statement &&
    !e.external &&
    !e.documents.length &&
    !pendingFiles;
  const optional = receiptOptional(e, statement) || statementChoice;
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

  // A queued file can satisfy the preview before it has a document ID.
  // Keep the marker out of the draft. The vault assigns real IDs after
  // checking the originals and revalidates the expense on save.
  const preview = expensePreview(
    {
      ...d,
      expense: {
        ...e,
        documents: pendingFiles ? [...e.documents, "pending"] : e.documents,
      },
    },
    feeValue,
    statement,
  );
  const needsDates = preview.vatDates.length > 0;
  const suggestedDay = needsDates ? suggestedExpenseVatDate(e) : null;
  const frequency = taxSettingsOn(
    data,
    e.vatDate || suggestedDay || e.date,
  ).vatFrequency;

  const confirmed = !!saved && currentConfirmation(saved);
  const stillConfirmed =
    confirmed && !preview.reasons.length && taxFacts(d) === taxFacts(saved);
  const needsReview = !stillConfirmed && confirmed;
  const attention =
    preview.reasons.includes(
      "Check the document, supply date, receipt date and VAT period.",
    ) || preview.reasons.includes("Check the VAT reporting period.");
  return {
    ...expenseBreakdown(d, preview),
    statementChoice,
    optional,
    domestic,
    suggested,
    preview,
    needsDates,
    suggestedDay,
    frequency,
    confirmed,
    stillConfirmed,
    needsReview,
    attention,
  };
}

/** One calculation shared by the item, evidence, VAT and review sections. */
export type ExpenseReviewResult = ReturnType<typeof expenseReview>;

/**
 * Navigation compares against the initial on-screen suggestions. Closing
 * without writing also requires the opening draft to match the stored one.
 */
export function expenseChanges(
  d: Draft,
  {
    startingDraft,
    initial,
    saved,
    pendingFiles,
    checking,
  }: {
    startingDraft: Draft;
    initial: Draft;
    saved?: Draft;
    pendingFiles: boolean;
    checking: boolean;
  },
) {
  const dirty =
    (d !== startingDraft &&
      JSON.stringify(d) !== JSON.stringify(startingDraft)) ||
    pendingFiles ||
    checking;
  const unchanged =
    !!saved && !dirty && JSON.stringify(initial) === JSON.stringify(saved);
  return { dirty, unchanged };
}

/**
 * A draft can be saved for later review with unresolved tax checks. An
 * unchanged confirmed bill closes without saving. Never resubmit the
 * preview's temporary document marker.
 */
export function expenseCommand(
  draft: Draft,
  revision: number,
  bankId: string | undefined,
  { preview, stillConfirmed }: ExpenseReviewResult,
  {
    blocked,
    unchanged,
    confirm,
  }: { blocked: boolean; unchanged: boolean; confirm: boolean },
): Extract<BankRequest, { action: "expense" }> | undefined {
  if (blocked || (unchanged && stillConfirmed)) return;
  if (confirm && (stillConfirmed || preview.reasons.length)) return;
  return {
    action: "expense",
    bankId,
    revision,
    ...draft,
    confirm: confirm ? "confirm" : stillConfirmed ? "keep" : "review",
    documents: [],
  };
}
