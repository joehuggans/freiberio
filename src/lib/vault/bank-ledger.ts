/**
 * @file Shared revision and history operations for the private copy in bankWrite. The
 * ledger counter guards local edits independently of the server envelope revision.
 * See docs/architecture.md.
 */

import { emptyLedger, type Ledger } from "../ledger";
import type { WorkspaceBackup } from "../workspace-backup";
import { invalid } from "./workspace";

/**
 * A workspace after its first bank mutation has initialized the optional collections
 * used by every handler.
 */
export type BankWorkspace = WorkspaceBackup &
  Required<Pick<WorkspaceBackup, "transactions" | "bankAccounts" | "ledger">>;

/**
 * Check the expected ledger revision before initializing a legacy workspace. Advances
 * the copy once for the whole command, including dependent edits.
 * @throws DataError with status 409 if the submitted revision is stale.
 */
export function beginBankChange(
  data: WorkspaceBackup,
  expectedRevision: number | undefined,
): asserts data is BankWorkspace {
  const ledger = data.ledger ?? emptyLedger();
  if (expectedRevision !== undefined && expectedRevision !== ledger.revision)
    invalid("This transaction changed. Reopen it and try again.", 409);

  data.transactions ??= [];
  data.ledger = ledger;
  if (data.version < 6) data.version = 6;
  data.bankAccounts ??= [];
  ledger.revision++;
}

/**
 * Append a serialized payload now so later in-place edits cannot change history.
 * @param before - Action-specific evidence. Usually the prior record, but a confirmed
 *   event stores the decision just made. Immediate Undo uses a separate in-memory
 *   snapshot.
 */
export function archive(
  ledger: Ledger,
  record: string,
  action: string,
  before: unknown,
) {
  ledger.history.push({
    revision: ledger.revision,
    record,
    action,
    at: new Date().toISOString(),
    before: JSON.stringify(before),
  });
}
