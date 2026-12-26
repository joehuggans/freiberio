import { emptyLedger, type Ledger } from "../ledger";
import type { WorkspaceBackup } from "../workspace-backup";
import { invalid } from "./workspace";

export type BankWorkspace = WorkspaceBackup &
  Required<Pick<WorkspaceBackup, "transactions" | "bankAccounts" | "ledger">>;

// Older workspaces can reach their first bank write without a ledger.
// All mutations on this private copy, including history, share one revision.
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
