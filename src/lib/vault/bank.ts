/**
 * @file Local command entry point for Bank, Expenses and tax review. One command
 * edits a private snapshot. client.ts handles the encrypted save. See
 * docs/architecture.md and the command table in docs/testing.md.
 */

import {
  undoConflict,
  emptyLedger,
  type BankSaveResult,
  type Ledger,
} from "../ledger";
import {
  parseWorkspaceBackup,
  type WorkspaceBackup,
} from "../workspace-backup";
import {
  classifyTransaction,
  releasePersonalShare,
} from "./bank-classifications";
import { bankCommandSchema, type BankCommand } from "./bank-commands";
import {
  deleteExpense,
  linkBills,
  saveExpense,
  unlinkExpensePayment,
} from "./bank-expenses";
import {
  deleteImportProfile,
  importStatement,
  removeTransaction,
  saveImportProfile,
  undoImport,
} from "./bank-imports";
import { archive, beginBankChange } from "./bank-ledger";
import {
  allocateInvoicePayments,
  recordInvoiceReceipt,
  reverseInvoicePayment,
} from "./bank-sales";
import { confirmExpenses, reopenReview, reviewSale } from "./bank-tax-review";
import { invalid } from "./workspace";

const uuid = () => crypto.randomUUID();

// A single inverse belongs to the exact validated snapshot installed after a
// successful save. Never accept ledger data from an Undo button or carry a
// chain of old snapshots through subsequent edits, restores or vault locks.
const inverses = new WeakMap<
  Ledger,
  {
    token: string;
    action: string;
    prior: Omit<Ledger, "revision" | "history" | "documents">;
  }
>();

/**
 * Build a validated candidate snapshot and the UI result for one command.
 * The caller still has to commit the encrypted save. Keep the returned
 * ledger instance intact because a single-use Undo is tied to its identity.
 * @throws On invalid input, a stale revision or an inconsistent result.
 *   The original snapshot remains unchanged.
 */
export function bankWrite(snapshot: WorkspaceBackup, input: unknown) {
  const req = bankCommandSchema.parse(input);
  const before = snapshot.ledger ?? emptyLedger();
  const data = structuredClone(snapshot);
  if (req.action === "undo") {
    const inverse = inverses.get(before);
    if (
      !inverse ||
      req.revision !== before.revision ||
      inverse.token !== req.token
    )
      invalid(undoConflict, 409);
    const b = data.ledger!;
    // Keep uploaded originals and the append-only audit history.
    Object.assign(b, inverse.prior);
    b.revision++;
    archive(b, req.token, "undo", {
      action: inverse.action,
      revision: req.revision,
    });
    return {
      backup: parseWorkspaceBackup(data),
      result: { ok: true, undone: true, revision: b.revision },
    };
  }
  const result = applyChange(data, req);
  const backup = parseWorkspaceBackup(data);
  const b = backup.ledger!;
  result.revision = b.revision;
  // These commands return no immediate Undo token. A batch has a separate reversal
  // path based on saved row IDs that survives a reload.
  if (
    req.action === "import" ||
    req.action === "undoImport" ||
    req.action === "profile" ||
    req.action === "deleteProfile" ||
    req.action === "remove" ||
    req.action === "confirm"
  )
    return { backup, result };
  const { history, documents, revision, ...prior } = before;
  if (
    req.action === "expense" &&
    !before.expenses.some((e) => e.id === req.expense.id)
  ) {
    // Undoing a new bank allocation must not delete the bill or its evidence.
    if (!req.payments.some((p) => p.links.length)) return { backup, result };
    const expense = b.expenses.find((e) => e.id === req.expense.id)!;
    prior.expenses = [
      ...prior.expenses,
      { ...expense, confirmed: false, rule: null },
    ];
    prior.assets = b.assets;
    result.notice =
      "Expense created. Undo keeps the bill and removes its payments.";
  }
  const token = uuid();
  inverses.set(b, { token, action: req.action, prior });
  result.undo = { action: "undo", token, revision: b.revision };
  return { backup, result };
}

/**
 * Mutate only bankWrite's private copy. One command can change several records under
 * one ledger revision. parseWorkspaceBackup checks the complete graph afterwards, so
 * no branch has to roll back partial edits.
 */
function applyChange(
  data: WorkspaceBackup,
  req: Exclude<BankCommand, { action: "undo" }>,
): BankSaveResult {
  beginBankChange(data, req.revision);
  const { ledger } = data;
  // Release the old personal amount before any handler measures the unused balance.
  // Keep both steps under the same ledger revision.
  if (
    req.action === "expense" ||
    req.action === "receipt" ||
    req.action === "allocate"
  )
    releasePersonalShare(ledger, req);

  switch (req.action) {
    case "import":
      return importStatement(data, req);
    case "undoImport":
      return undoImport(data, req.id);
    case "profile":
      return saveImportProfile(data, req.accountId, req.profile);
    case "deleteProfile":
      return deleteImportProfile(data, req.id);
    case "remove":
      return removeTransaction(data, req.id);
    case "classify":
      return classifyTransaction(data, req);
    case "reopen":
      return reopenReview(ledger, req);
    case "confirm":
      return confirmExpenses(data, req.ids);
    case "reviewSale":
      return reviewSale(data, req);
    case "expense":
      return saveExpense(data, req);
    case "deleteExpense":
      return deleteExpense(ledger, req.id);
    case "unlink":
      return unlinkExpensePayment(data, req);
    case "bills":
      return linkBills(data, req);
    case "allocate":
      return allocateInvoicePayments(data, req);
    case "receipt":
      return recordInvoiceReceipt(data, req);
    case "reverse":
      return reverseInvoicePayment(ledger, req);
  }
}
