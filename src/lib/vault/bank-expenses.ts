/**
 * @file Translate complete expense drafts and bill matches into ledger edits. Payment
 * identity and match origin determine what unlinking can remove. See
 * docs/accounting.md and the examples in docs/testing.md.
 */

import { conversionFees } from "../accounting";
import type { BankTransaction } from "../bank";
import { billPairs, type BillShare } from "../bill-pairs";
import { isSelectableCategory } from "../expense-categories";
import {
  bankBalances,
  draftOf,
  expenseMatchUndo,
  feeStatementIndex,
  indexLedger,
  type BankSaveResult,
  type Draft,
  type Ledger,
} from "../ledger";
import { finance } from "../ledger-validation";
import type { BankCommand } from "./bank-commands";
import { archive, type BankWorkspace } from "./bank-ledger";
import { addPayment, detachPayments } from "./bank-payments";
import { lostExpenseEvidence, reviewExpenseEdit } from "./bank-tax-review";
import { invalid } from "./workspace";

type ExpenseCommand = Extract<BankCommand, { action: "expense" }>;
type UnlinkCommand = Extract<BankCommand, { action: "unlink" }>;
type BillsCommand = Extract<BankCommand, { action: "bills" }>;

/**
 * Archive the original draft and free its allocations for the replacement. A payment
 * shared by several debits must survive until those links are resolved.
 */
function detachForEdit(ledger: Ledger, previous: Draft, replacement: Draft) {
  const { expense, payments } = previous;
  const retained = new Set(replacement.payments.map((payment) => payment.id));
  if (
    payments.some(
      (payment) => payment.links.length > 1 && !retained.has(payment.id),
    )
  )
    invalid("Unlink the other bank transactions before removing this payment.");

  // The editor replaces the whole draft. Remove assets even for lines
  // omitted from the replacement, but keep the uploaded originals.
  archive(ledger, expense.id, "edited", previous);
  detachPayments(ledger, new Set(payments.map((payment) => payment.id)));
  const items = new Set(expense.items.map((item) => item.id));
  ledger.assets = ledger.assets.filter((asset) => !items.has(asset.itemId));
  ledger.expenses = ledger.expenses.filter((entry) => entry.id !== expense.id);
}

/**
 * Rebuild the payment graph using the allocation IDs captured before detachment.
 * Derive deletion rights from stored matches and the initiating bank row.
 */
function saveExpensePayments(
  ledger: Ledger,
  command: ExpenseCommand,
  previous: Draft | null,
  targets: ReturnType<typeof indexLedger>["targets"],
) {
  const saved = new Map(
    previous?.payments.map((payment) => [payment.id, payment]),
  );
  for (const payment of command.payments) {
    const prior = saved.get(payment.id);
    const links = new Map(prior?.links.map((link) => [link.id, link]));
    for (const link of payment.links) {
      // Origin controls what Undo may delete. Only the same payment,
      // match and bank row can inherit that right from the saved ledger.
      const original = links.get(link.id);
      delete link.created;
      if (original?.bankId === link.bankId && original.created)
        link.created = original.created;
      else if (!prior && command.bankId === link.bankId)
        link.created = previous ? "payment" : "expense";
    }
    addPayment(
      ledger,
      command.expense.id,
      "expense",
      payment,
      targets.get(payment.id)?.id,
    );
  }
}

/**
 * Choose which unfinished debit the caller should reopen, if any. An explicit
 * originating row takes priority over all other links.
 */
function expenseContinuation(
  { ledger, transactions }: BankWorkspace,
  { bankId, payments }: ExpenseCommand,
): BankSaveResult {
  // A save from a bank row can resume only that row. From the expense
  // editor, resume the first unfinished debit in statement order.
  const candidates = bankId
    ? new Set([bankId])
    : new Set(
        payments.flatMap((payment) => payment.links.map((link) => link.bankId)),
      );
  if (!candidates.size) return { ok: true };

  const used = bankBalances(ledger);
  const split = transactions.find(
    (row) =>
      candidates.has(row.id) && (used.get(row.id) ?? 0) < -row.amountMinor,
  );
  return split ? { ok: true, continueBank: split.id } : { ok: true };
}

/**
 * Create or replace a bill, its item assets and payments. Append new evidence and
 * recheck tax eligibility before publishing the replacement on the working copy.
 */
export function saveExpense(
  data: BankWorkspace,
  command: ExpenseCommand,
): BankSaveResult {
  const { ledger } = data;
  const { expense, assets, documents } = command;
  // Capture allocation IDs and fee evidence before detaching anything.
  // The statement lookup evaluates the proposed links against those records.
  const index = indexLedger(ledger);
  const books = finance(data);
  const feeValue = conversionFees(books).get(expense.id);
  const statement = feeStatementIndex(books)(command);
  const saved = ledger.expenses.find((entry) => entry.id === expense.id);
  const previous = saved ? index.draft(saved) : null;

  // A retired category can stay on its original line, never on a new one.
  for (const item of expense.items) {
    if (
      !isSelectableCategory(item.category) &&
      !saved?.items.some(
        (prior) => prior.id === item.id && prior.category === item.category,
      )
    )
      invalid(
        "This category is no longer available. Choose another expense category.",
      );
  }
  if (previous) detachForEdit(ledger, previous, command);
  if (
    !assets.every((asset) =>
      expense.items.some((item) => item.id === asset.itemId),
    ) ||
    !documents.every((document) => expense.documents.includes(document.id))
  )
    invalid("Invalid request.");
  ledger.documents.push(...documents);
  ledger.assets.push(...assets);
  saveExpensePayments(ledger, command, previous, index.targets);
  reviewExpenseEdit(ledger, command, previous, feeValue, statement);
  ledger.expenses.push(expense);
  return expenseContinuation(data, command);
}

/**
 * Archive and remove the bill, assets and payment links. Conversion fees must be
 * removed through their parent settlement.
 */
function removeExpenseDraft(ledger: Ledger, draft: Draft) {
  const { expense, payments, assets } = draft;
  if (ledger.conversions.some((sale) => sale.feeExpense === expense.id))
    invalid("Reverse the bank conversion to change this fee or its payment.");
  archive(ledger, expense.id, "deleteExpense", draft);
  detachPayments(ledger, new Set(payments.map((payment) => payment.id)));
  const ids = new Set(assets.map((asset) => asset.id));
  ledger.assets = ledger.assets.filter((asset) => !ids.has(asset.id));
  ledger.expenses = ledger.expenses.filter((entry) => entry.id !== expense.id);
}

/**
 * Delete the selected bill independently of any one bank match. A stale selection
 * raises a conflict.
 */
export function deleteExpense(ledger: Ledger, id: string): BankSaveResult {
  const expense = ledger.expenses.find((entry) => entry.id === id);
  if (!expense)
    invalid("This transaction changed. Reopen it and try again.", 409);
  removeExpenseDraft(ledger, draftOf(ledger, expense));
  return { ok: true, notice: "Expense deleted." };
}

/**
 * Apply the requested unlink choice to one verified expense match. Removing cash or
 * losing fee evidence can invalidate the saved tax review.
 * @returns The released statement row and a notice describing which records remain.
 */
export function unlinkExpensePayment(
  data: BankWorkspace,
  command: UnlinkCommand,
): BankSaveResult {
  const { ledger } = data;
  const { bankId, matchId } = command;
  const link = ledger.matches.find(
    (match) => match.id === matchId && match.bankId === bankId,
  );
  const allocation = ledger.allocations.find(
    (entry) => entry.paymentId === link?.paymentId && entry.kind === "expense",
  );
  const expense = ledger.expenses.find(
    (entry) => entry.id === allocation?.target,
  );
  if (!link || !expense)
    invalid("This transaction changed. Reopen it and try again.", 409);

  const draft = draftOf(ledger, expense);
  const payment = draft.payments.find((entry) => entry.id === link.paymentId)!;
  // A pre-existing payment can remain paid even when its bank evidence
  // was incorrect. Recheck the match's origin and any other links now.
  const plan = expenseMatchUndo(draft, payment, link);
  if (command.payment === "deleteExpense") {
    if (!plan.deleteExpense)
      invalid("This transaction changed. Reopen it and try again.", 409);
    removeExpenseDraft(ledger, draft);
    return {
      ok: true,
      releasedBank: bankId,
      notice: "Classification undone and expense deleted.",
    };
  }

  archive(ledger, expense.id, "unlink", draft);
  if (
    command.payment === "remove" ||
    (command.payment === "undoMatch" && plan.removePayment)
  ) {
    if (payment.links.length > 1)
      invalid(
        "Unlink the other bank transactions before removing this payment.",
      );
    detachPayments(ledger, new Set([payment.id]));
    expense.confirmed = false;
    expense.rule = null;
    return {
      ok: true,
      releasedBank: bankId,
      notice: "Payment removed. Review the expense again.",
    };
  }

  ledger.matches = ledger.matches.filter((match) => match.id !== link.id);
  if (lostExpenseEvidence(data, expense)) {
    expense.confirmed = false;
    expense.rule = null;
    return {
      ok: true,
      releasedBank: bankId,
      notice: "Bank link removed. Check the fee evidence again.",
    };
  }
  return {
    ok: true,
    releasedBank: bankId,
    notice:
      command.payment === "undoMatch"
        ? "Match undone. Expense kept."
        : "Bank link removed. Payment retained.",
  };
}

/**
 * Match one share to an existing payment or record a new payment on the debit date.
 * Only the latter needs a fresh review.
 */
function linkBillShare(
  ledger: Ledger,
  row: BankTransaction,
  draft: Draft,
  share: BillShare,
) {
  const { expense } = draft;
  archive(ledger, expense.id, "linkBills", draft);
  const paymentId = share.paymentId ?? crypto.randomUUID();
  const { amount } = share;
  const link = {
    id: crypto.randomUUID(),
    paymentId,
    bankId: row.id,
    amount,
    bankAmount: amount,
    rate: "1",
  };
  // Matching a saved payment adds evidence. Creating a payment changes
  // the cash date or paid amount used by the expense preview.
  if (share.paymentId) {
    ledger.matches.push(link);
    return;
  }
  addPayment(ledger, expense.id, "expense", {
    id: paymentId,
    method: "bank",
    currency: expense.currency,
    amount,
    date: row.date,
    links: [{ ...link, created: "payment" }],
  });
  expense.confirmed = false;
  expense.rule = null;
}

/**
 * Recompute the suggested pair and apply both shares together. A stale payment ID
 * invalidates the pair even if the two amounts still add up.
 */
export function linkBills(
  data: BankWorkspace,
  command: BillsCommand,
): BankSaveResult {
  const { ledger } = data;
  const row = data.transactions.find((entry) => entry.id === command.bankId);
  if (!row || row.amountMinor >= 0) invalid("Invalid request.");

  // Recompute suggestions for the remaining debit. Equal totals alone
  // cannot tell us whether a payment already exists for either bill.
  const index = indexLedger(ledger);
  const available = {
    ...row,
    amountMinor: row.amountMinor + (bankBalances(ledger).get(row.id) ?? 0),
  };
  const drafts = ledger.expenses.map(index.draft);
  const pair = billPairs(drafts, available).find((candidate) =>
    candidate.every((share, i) => {
      const part = command.parts[i];
      return (
        share.expenseId === part.expenseId &&
        share.paymentId === part.paymentId &&
        share.amount === part.amount
      );
    }),
  );
  if (!pair) invalid("This transaction changed. Reopen it and try again.", 409);
  for (const share of pair) {
    const draft = drafts.find((entry) => entry.expense.id === share.expenseId)!;
    linkBillShare(ledger, row, draft, share);
  }
  return { ok: true };
}
