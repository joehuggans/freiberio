/**
 * @file Apply direct classifications to statement rows and release personal shares
 * for replacement. Changes to transfer evidence can also reopen an expense through
 * the checks in bank-tax-review.ts. See docs/business-rules.md.
 */

import {
  bankBalances,
  sameClassification,
  type BankSaveResult,
  type Ledger,
} from "../ledger";
import type { BankCommand } from "./bank-commands";
import { archive, type BankWorkspace } from "./bank-ledger";
import { confirmationRule, lostExpenseEvidence } from "./bank-tax-review";
import { invalid } from "./workspace";

type ClassifyCommand = Extract<BankCommand, { action: "classify" }>;
type ReplacementCommand = Extract<
  BankCommand,
  { action: "expense" | "receipt" | "allocate" }
>;

/**
 * Prepare a replacement on the private ledger. If the new allocation fails, bankWrite
 * discards the removal along with the rest of the attempted command.
 */
export function releasePersonalShare(
  ledger: Ledger,
  command: ReplacementCommand,
) {
  if (!command.replacePersonal) return;

  // Release just the share the editor opened. Otherwise the new allocation
  // and the old personal share would both consume the same bank amount.
  const share = ledger.classifications.find(
    (entry) =>
      entry.bankId === command.bankId &&
      entry.id === command.replacePersonal &&
      entry.kind === "personal",
  );
  if (!share)
    invalid("This transaction changed. Reopen it and try again.", 409);

  // An expense can contain several payments, or none. It must actually
  // link back to the row whose personal share it is replacing.
  if (
    command.action === "expense" &&
    !command.payments.some((payment) =>
      payment.links.some((match) => match.bankId === share.bankId),
    )
  )
    invalid("This transaction changed. Reopen it and try again.", 409);
  archive(ledger, share.bankId, "reclassify", share);
  ledger.classifications = ledger.classifications.filter(
    (entry) => entry !== share,
  );
}

/**
 * Reassess a confirmed fee after changing its source-account transfer. Another form
 * of evidence may still support the existing review.
 */
function recheckTransferFee(data: BankWorkspace, conversionId: string) {
  const { ledger } = data;
  const feeId = ledger.conversions.find(
    (sale) => sale.id === conversionId,
  )?.feeExpense;
  const fee = ledger.expenses.find((expense) => expense.id === feeId);
  if (!fee || !lostExpenseEvidence(data, fee)) return;

  archive(ledger, fee.id, "reopen", fee);
  fee.confirmed = false;
  fee.rule = null;
}

/**
 * Replace or clear a row’s direct classification. The result tells the caller whether
 * to resume an unfinished debit.
 * A null entry currently allows a redundant clear, even for an absent row. See the
 * open question in docs/codebase-review.md.
 */
export function classifyTransaction(
  data: BankWorkspace,
  { bankId, entry }: ClassifyCommand,
): BankSaveResult {
  const { ledger, transactions } = data;
  if (entry && entry.bankId !== bankId) invalid("Invalid request.");
  const previous = ledger.classifications.find((c) => c.bankId === bankId);
  const row = transactions.find((r) => r.id === bankId);

  if (entry) {
    if (!row) invalid("Invalid request.");
    // Unchanged facts retain the saved decision, including a historical
    // rule ID. A new confirmation uses the bank date and the local rules.
    if (previous?.confirmed && sameClassification(previous, entry)) {
      entry.confirmed = true;
      entry.rule = previous.rule;
    } else {
      entry.rule = entry.confirmed ? confirmationRule(row.date) : null;
    }
  }

  if (previous) archive(ledger, bankId, "classify", previous);
  ledger.classifications = ledger.classifications.filter(
    (c) => c.bankId !== bankId,
  );
  if (entry) ledger.classifications.push(entry);
  if (previous?.conversionId && previous.conversionId !== entry?.conversionId)
    recheckTransferFee(data, previous.conversionId);

  // Only a debit can have a remaining expense split. Removing its
  // personal share returns to the split editor if a bill is still linked.
  const partial =
    row && (bankBalances(ledger).get(bankId) ?? 0) < -row.amountMinor;
  const removedPersonal = !entry && previous?.kind === "personal";
  const continueSplit =
    partial &&
    (entry !== null ||
      (removedPersonal && ledger.matches.some((m) => m.bankId === bankId)));
  let notice: BankSaveResult["notice"] = "Classification updated.";
  if (removedPersonal && partial) notice = "Personal allocation removed.";
  else if (entry?.kind === "personal" && !entry.confirmed)
    notice = "Marked as personal. Tax confirmation is still required.";
  return {
    ok: true,
    continueBank: continueSplit ? bankId : undefined,
    releasedBank: entry ? undefined : bankId,
    notice,
  };
}
