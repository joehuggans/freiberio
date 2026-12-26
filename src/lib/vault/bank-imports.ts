/**
 * @file Apply reviewed statement imports, account mappings and reversals. The CSV
 * parser never writes the ledger. Batch ownership comes from inserted row IDs, as
 * described in docs/accounting.md.
 */

import {
  accountKey,
  accountLookup,
  previewImport,
  resolvedImport,
  type BankAccount,
} from "../bank";
import { previewUndo, summarizeImport } from "../import-history";
import type { ImportProfile } from "../import-profiles";
import type { BankCommand } from "./bank-commands";
import { archive, type BankWorkspace } from "./bank-ledger";
import { invalid } from "./workspace";

type ImportCommand = Extract<BankCommand, { action: "import" }>;
type ProfileChange = Extract<BankCommand, { action: "profile" }>["profile"];

/**
 * Profiles and batch receipts require all three version 8 collections. An import
 * without a filename or profile can keep its earlier format.
 */
function enableImports(data: BankWorkspace) {
  data.version = 8;
  const { ledger } = data;
  ledger.adjustments ??= [];
  ledger.imports ??= [];
  ledger.profiles ??= [];
  return { imports: ledger.imports, profiles: ledger.profiles };
}

/**
 * Bind reusable column settings to an existing account. Names must be unique ignoring
 * case across the workspace, including on rename.
 */
export function saveImportProfile(
  data: BankWorkspace,
  accountId: string,
  change: ProfileChange,
) {
  const { profiles } = enableImports(data);
  if (!data.bankAccounts.some((account) => account.id === accountId))
    invalid("Choose the exact bank account.");
  const index = profiles.findIndex((profile) => profile.id === change.id);
  if (change.id && index < 0)
    invalid("This transaction changed. Reopen it and try again.", 409);

  const name = change.settings.name.toLowerCase();
  if (profiles.some((p) => p.id !== change.id && p.name.toLowerCase() === name))
    invalid("This profile name is already in use.");
  const profile: ImportProfile = {
    ...change.settings,
    id: change.id ?? crypto.randomUUID(),
    accountId,
  };
  if (index < 0) profiles.push(profile);
  else profiles[index] = profile;
  return { ok: true };
}

/**
 * Remove a mapping without changing transactions or the receipts of earlier imports.
 */
export function deleteImportProfile(data: BankWorkspace, id: string) {
  const { profiles } = data.ledger;
  const index = profiles?.findIndex((profile) => profile.id === id) ?? -1;
  if (!profiles || index < 0)
    invalid("This transaction changed. Reopen it and try again.", 409);
  profiles.splice(index, 1);
  return { ok: true };
}

/**
 * Resolve or create accounts on the working copy and fill in missing IDs on the
 * parsed rows. A named file must describe one explicit account selection.
 * @returns The first row’s account ID for the batch and optional profile.
 */
function resolveAccounts(accounts: BankAccount[], command: ImportCommand) {
  const { filename, addAccount, revision, rows } = command;
  if (filename && (addAccount === undefined || revision === undefined))
    invalid("Choose the exact bank account.");

  const names = accountLookup(accounts);
  const byId = new Map(accounts.map((account) => [account.id, account.name]));
  const first = rows[0];
  // Resolving a new account fills in each parsed row. Compare subsequent
  // rows against the original selection, before the first row gained an ID.
  const selectedId = first.accountId;
  for (const row of rows) {
    if (
      addAccount !== undefined &&
      (row.account !== first.account || row.accountId !== selectedId)
    )
      invalid("Choose the exact bank account.");

    if (row.accountId) {
      if (addAccount || byId.get(row.accountId) !== row.account)
        invalid("Choose the exact bank account.");
      continue;
    }

    const key = accountKey(row.account);
    let accountId = names.get(key);
    // A null lookup means several legacy accounts share this name.
    // Only the first row can collide with an explicit request to add one.
    if (
      accountId === null ||
      addAccount === false ||
      (accountId && addAccount && row === first)
    )
      invalid("Choose the exact bank account.");
    if (!accountId) {
      accountId = crypto.randomUUID();
      names.set(key, accountId);
      accounts.push({ id: accountId, name: row.account });
    }
    row.accountId = accountId;
  }
  return first.accountId!;
}

/**
 * Reproduce the reviewed selection against current rows, including any possible
 * duplicates explicitly accepted by the user. The optional profile and batch are part
 * of the same save.
 * @returns Counts of added rows, skipped rows and submitted overlap decisions.
 * @throws DataError with status 409 if the selected indices have changed.
 */
export function importStatement(data: BankWorkspace, command: ImportCommand) {
  const accountId = resolveAccounts(data.bankAccounts, command);
  const { rows, decisions, expectedIndices, profile, filename } = command;

  // Recheck after resolving account IDs. Comparing just the count would
  // miss a different occurrence of a repeated purchase being selected.
  const freshIndices = resolvedImport(
    previewImport(data.transactions, rows),
    decisions,
  );
  if (
    !freshIndices ||
    freshIndices.length !== expectedIndices.length ||
    freshIndices.some((index, i) => index !== expectedIndices[i])
  )
    invalid(
      "The statement preview changed. Check the transactions again.",
      409,
    );
  if (data.transactions.length + freshIndices.length > 100000)
    invalid("This import would exceed the limit of 100,000 bank transactions.");

  if (profile) saveImportProfile(data, accountId, profile);
  const added = freshIndices.map((index) => ({
    ...rows[index],
    id: crypto.randomUUID(),
    version: 1,
  }));
  data.transactions.push(...added);
  const skipped = rows.length - added.length;
  const disputed = decisions.length;
  if (filename) {
    const { imports } = enableImports(data);
    imports.push({
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      filename,
      accountId,
      ...summarizeImport(rows, added),
      rowIds: added.map((row) => row.id),
      skipped,
      disputed,
      excluded: command.excluded,
    });
  }
  return { imported: added.length, skipped, disputed };
}

/**
 * Reverse a saved batch by ID, even after reload. Previously removed rows need no
 * work. A link or classification on any remaining row blocks the entire reversal.
 * Keep the dated receipt and archive its original row IDs.
 */
export function undoImport(data: BankWorkspace, id: string) {
  const { ledger, transactions } = data;
  const batch = ledger.imports?.find((item) => item.id === id);
  if (!batch || batch.undoneAt)
    invalid("This transaction changed. Reopen it and try again.", 409);
  if (previewUndo(batch, transactions, ledger).blocked)
    invalid("Remove links and classifications first.");

  // Overlapping statements may contain the same transactions. Only the
  // batch that inserted a row owns its ID, even after subsequent imports.
  const ids = new Set(batch.rowIds);
  data.transactions = transactions.filter((row) => !ids.has(row.id));
  batch.undoneAt = new Date().toISOString();
  archive(ledger, id, "undoImport", batch.rowIds);
  return { ok: true };
}

/**
 * Archive and remove one unallocated row. Its ID stays in the original batch so the
 * history can account for an earlier removal.
 */
export function removeTransaction(data: BankWorkspace, id: string) {
  const { ledger, transactions } = data;
  const index = transactions.findIndex((row) => row.id === id);
  if (
    index < 0 ||
    ledger.matches.some((match) => match.bankId === id) ||
    ledger.classifications.some((entry) => entry.bankId === id)
  )
    invalid("Remove links and classifications first.");
  archive(ledger, id, "remove", transactions[index]);
  transactions.splice(index, 1);
  return { ok: true };
}
