/**
 * @file Write review decisions for expenses, classifications and settled sales.
 * Calculators supply eligibility and rule revisions. The final ledger check validates
 * the combined result. See docs/accounting.md.
 */

import {
  conversionFees,
  currentConfirmation,
  expensePreview,
} from "../accounting";
import type { BankTransaction } from "../bank";
import {
  draftOf,
  evidence,
  feeStatementIndex,
  indexLedger,
  taxFacts,
  type BankSaveResult,
  type Conversion,
  type Draft,
  type Expense,
  type Ledger,
  type Payment,
} from "../ledger";
import { finance } from "../ledger-validation";
import { taxSettingsOn } from "../profile-history";
import { rulesForDate } from "../tax-rules";
import type { BankCommand } from "./bank-commands";
import { archive, type BankWorkspace } from "./bank-ledger";
import { reconcileInstalments, recordFee } from "./bank-payments";
import { invalid } from "./workspace";

type ReopenCommand = Extract<BankCommand, { action: "reopen" }>;
type ExpenseCommand = Extract<BankCommand, { action: "expense" }>;
type SaleReview = Extract<BankCommand, { action: "reviewSale" }>;

/**
 * Return the supported rule revision for the supplied event date. Reject confirmation
 * if that date has no verified release.
 */
export function confirmationRule(date: string) {
  const rules = rulesForDate(date);
  if (!rules) invalid("No verified rules for this tax year.");
  return rules.id;
}

/**
 * Resolve the identifier according to the review kind. Bank reviews carry the
 * statement row ID, while sale and expense reviews carry the record's own ID.
 */
function reviewTarget(ledger: Ledger, { kind, id }: ReopenCommand) {
  switch (kind) {
    case "bank":
      return ledger.classifications.find((entry) => entry.bankId === id);
    case "sale":
      return ledger.conversions.find((sale) => sale.id === id);
    case "expense":
      return ledger.expenses.find((expense) => expense.id === id);
  }
}

/**
 * Archive a confirmed decision and clear its review flags without undoing the
 * underlying match.
 */
export function reopenReview(
  ledger: Ledger,
  command: ReopenCommand,
): BankSaveResult {
  const record = reviewTarget(ledger, command);
  if (!record?.confirmed)
    invalid("This transaction changed. Reopen it and try again.", 409);

  archive(ledger, command.id, "reopen", record);
  record.confirmed = false;
  // Older reviews may omit either field. Preserve that shape on reopening.
  if ("rule" in record) record.rule = null;
  if ("fxReviewed" in record) record.fxReviewed = false;
  return { ok: true, notice: "Reopened for tax review." };
}

/**
 * A match or a transfer may have supplied the only proof of a fee. Rebuild the
 * statement lookup after the caller has removed the link.
 */
export function lostExpenseEvidence(data: BankWorkspace, expense: Expense) {
  if (!expense.confirmed) return false;
  const statementFor = feeStatementIndex(finance(data));
  return (
    evidence(expense, statementFor(draftOf(data.ledger, expense))) ===
    "Missing evidence"
  );
}

/**
 * Run the expense preview before setting a rule. The first blocking reason aborts the
 * enclosing command.
 */
function confirmExpense(
  draft: Draft,
  feeValue: number | undefined,
  statement?: BankTransaction,
) {
  const preview = expensePreview(draft, feeValue, statement);
  const reason = preview.reasons[0];
  if (reason) invalid(reason);
  draft.expense.confirmed = true;
  // The preview has checked all dates, including cross-year rent.
  draft.expense.rule = preview.revision;
}

/**
 * Confirm each distinct selected bill on the same ledger copy. A stale or ineligible
 * bill rejects the entire selection at the bankWrite boundary.
 */
export function confirmExpenses(data: BankWorkspace, ids: string[]) {
  const { ledger } = data;
  const index = indexLedger(ledger);
  const books = finance(data);
  const fees = conversionFees(books);
  const statementFor = feeStatementIndex(books);
  const expenses = new Map(
    ledger.expenses.map((expense) => [expense.id, expense]),
  );

  for (const id of new Set(ids)) {
    const expense = expenses.get(id);
    const draft = expense && index.draft(expense);
    if (!draft || currentConfirmation(draft))
      invalid("This transaction changed. Reopen it and try again.", 409);
    confirmExpense(draft, fees.get(id), statementFor(draft));
    // For "confirmed" events the history payload includes the new decision.
    archive(ledger, id, "confirmed", draft);
  }
  return { ok: true };
}

/**
 * Decide whether an edited draft qualifies for explicit or carried-forward
 * confirmation. Ignore review flags supplied by the editor.
 */
export function reviewExpenseEdit(
  ledger: Ledger,
  command: ExpenseCommand,
  previous: Draft | null,
  feeValue: number | undefined,
  statement?: BankTransaction,
) {
  const { expense, payments, assets } = command;
  // A match may change the available evidence without changing taxFacts.
  // Carry a review forward only if the new draft still qualifies.
  expense.confirmed = false;
  expense.rule = null;
  if (command.confirm === "confirm")
    confirmExpense(command, feeValue, statement);
  else if (
    previous &&
    currentConfirmation(previous) &&
    taxFacts(previous) === taxFacts(command) &&
    !expensePreview(command, feeValue, statement).reasons.length
  ) {
    expense.confirmed = true;
    expense.rule = previous.expense.rule;
  }
  if (expense.confirmed)
    archive(ledger, expense.id, "confirmed", { expense, payments, assets });
}

/**
 * Apply date and source corrections before reviewing a sale. A paid conversion fee
 * fixes its conversion date until reversal.
 */
function updateSalePayment(
  ledger: Ledger,
  sale: Conversion,
  payment: Payment,
  change: NonNullable<SaleReview["payment"]>,
) {
  const { date, conversionDate, source } = change;
  if (conversionDate < date)
    invalid("Enter the source and a conversion date on or after payment.");
  if (sale.feeExpense && sale.date !== conversionDate)
    invalid("Reverse the bank conversion to change this fee or its payment.");
  if (payment.date !== date) {
    payment.date = date;
    const invoiceId = ledger.allocations.find(
      (a) => a.paymentId === payment.id,
    )!.target;
    reconcileInstalments(ledger, new Set([invoiceId]), payment.id);
  }
  sale.date = conversionDate;
  sale.source = source;
}

/**
 * Save a decision for an existing payment. Date corrections may reopen other
 * instalments and resolving an unknown fee may add a new expense. Final validation
 * checks the chosen valuations and VAT date.
 */
export function reviewSale(data: BankWorkspace, command: SaleReview) {
  const { ledger, transactions } = data;
  const sale = ledger.conversions.find((c) => c.id === command.id);
  if (!sale) invalid("Invalid request.");
  const payment = ledger.payments.find((p) => p.id === sale.paymentId)!;
  const match = ledger.matches.find((m) => m.paymentId === payment.id)!;
  archive(ledger, sale.id, "reviewSale", { conversion: sale, payment, match });

  // Apply date changes first. They determine both instalment order and
  // which VAT settings apply to a fee created during this review.
  if (command.payment)
    updateSalePayment(ledger, sale, payment, command.payment);
  if (command.correction) {
    // Only a pending match with no fee expense can be resolved in place.
    // Never replace an existing expense, payment, document or transfer.
    const row = transactions.find((r) => r.id === match.bankId)!;
    if (
      sale.confirmed ||
      sale.feeExpense ||
      payment.currency === row.currencyCode ||
      row.fee?.amount ||
      ledger.classifications.some((entry) => entry.conversionId === sale.id)
    )
      invalid("Reverse the bank conversion to change this fee or its payment.");
    const books = finance(data);
    const invoiceId = ledger.allocations.find(
      (a) => a.paymentId === payment.id,
    )!.target;
    const invoice = books.invoices.find((i) => i.id === invoiceId)!;
    Object.assign(sale, command.correction);
    match.rate = sale.rate;
    sale.feeExpense = recordFee(
      ledger,
      taxSettingsOn(books, sale.date).vatStatus,
      sale.date,
      sale,
      row.account,
      invoice.number,
    );
  }

  if (command.oneOff) sale.oneOff = true;
  else delete sale.oneOff;
  sale.vatDate = command.vatDate;
  sale.confirmed = command.confirmed;
  sale.rule = command.confirmed ? confirmationRule(payment.date) : null;
  // A prior review cannot authorise changed dates or valuations.
  if (command.fxReviewed !== undefined || sale.fxReviewed !== undefined)
    sale.fxReviewed = command.confirmed && command.fxReviewed === true;
  sale.valuations = command.valuations;
  return { ok: true };
}
