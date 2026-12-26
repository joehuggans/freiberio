/**
 * @file Follow Wise balance selection, saved mappings and reversible statement
 * batches through local bank writes. Compare bank.test.ts for individual cell and
 * duplicate rules.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  detectFormat,
  mapStatement,
  readStatement,
  suggestMapping,
} from "../../src/lib/bank-csv";
import { previewImport } from "../../src/lib/bank";
import {
  applyProfile,
  profileFromMapping,
  profileChoices,
} from "../../src/lib/import-profiles";
import { previewUndo } from "../../src/lib/import-history";
import { bankWrite } from "../../src/lib/vault/bank";
import {
  parseWorkspaceBackup,
  type WorkspaceBackup,
} from "../../src/lib/workspace-backup";
import {
  decryptWorkspace,
  encryptWorkspace,
  generateRecoveryKey,
  importRecoveryKey,
} from "../../src/lib/vault/crypto";
import { exampleBackup } from "../fixtures/workspace-backup";

const fixture = (name: string) =>
  readStatement(readFileSync("tests/fixtures/" + name + ".csv", "utf8"));

const history = fixture("wise-history");
const balance = fixture("wise-balance");
const map = { ...suggestMapping(history), balance: "EUR" as const };
const settings = profileFromMapping(history.headers, map, "history", "Travel");

function firstImport() {
  return bankWrite(exampleBackup(), {
    action: "import",
    revision: 0,
    addAccount: true,
    filename: "private.csv",
    profile: { settings },
    rows: mapStatement(history, map, "Travel account").rows,
    expectedIndices: [0],
    excluded: 2,
  }).backup;
}

test("history needs a balance and EUR selects only the target credit of a conversion", () => {
  assert.equal(detectFormat(history.headers), "history");
  assert.equal(detectFormat(balance.headers), "balance");
  assert.throws(
    () => mapStatement(history, suggestMapping(history), "Main"),
    /balance currency/,
  );
  assert.notEqual(history.headers[map.description], "Reference");
  const rows = mapStatement(history, map, "Main").rows!;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].currencyCode, "EUR");
  assert.equal(rows[0].amountMinor, 7761);
  assert.equal(rows[0].date, "2026-03-02");
  assert.deepEqual(rows[0].original, { currency: "GBP", amount: 6600 });
  assert.deepEqual(
    mapStatement(history, { ...map, balance: "GBP" }, "Main").rows?.map(
      (r) => r.amountMinor,
    ),
    [-6610, -400],
  );
  assert.deepEqual(
    mapStatement(balance, suggestMapping(balance), "Main").rows?.map(
      (r) => r.amountMinor,
    ),
    [7761, -400],
  );
  const sparse = readStatement(
    "Date,Description,Amount,Reference\n2026-05-01,,5,First\n2026-05-02,Only,3,Second",
  );
  assert.equal(suggestMapping(sparse).description, 3);
});
test("encrypted profile roundtrip uses header names and account IDs without samples or file metadata", async () => {
  const data = firstImport();
  const key = await importRecoveryKey(generateRecoveryKey());
  const envelope = await encryptWorkspace(key, data, {
    workspaceId: "demo",
    keyId: crypto.randomUUID(),
    revision: 2,
  });
  const restored = await decryptWorkspace(key, envelope);
  assert.deepEqual(restored, data);
  const p = restored.ledger!.profiles![0];
  assert.equal(p.accountId, data.bankAccounts![0].id);
  assert.equal(restored.bankAccounts!.length, 1);
  assert.equal(p.balance, "EUR");
  assert.doesNotMatch(
    JSON.stringify(p),
    /private.csv|Studio A|demo-convert|2026-03|77\.61/,
  );
  const reordered = {
    headers: history.headers.slice().reverse(),
    rows: history.rows.map((r) => r.slice().reverse()),
  };
  const applied = applyProfile(p, reordered.headers);
  assert.deepEqual(applied.issues, []);
  const rows = mapStatement(reordered, applied.mapping, "Travel account").rows!;
  assert.equal(previewImport(restored.transactions!, rows).skipped, 1);
  assert.throws(
    () =>
      bankWrite(restored, {
        action: "import",
        addAccount: false,
        revision: 1,
        filename: "again.csv",
        rows: rows.map((r) => ({ ...r, accountId: p.accountId })),
        expectedIndices: [0],
      }),
    /preview changed/,
  );
  assert.deepEqual(
    applyProfile(
      p,
      reordered.headers.filter((h) => h !== p.headers.targetAmount),
    ).issues,
    ["targetAmount"],
  );
  assert.deepEqual(
    applyProfile(p, [...reordered.headers, " FINISHED ON "]).issues,
    ["date"],
  );
  assert.ok(applyProfile(p, balance.headers).issues.length);
  assert.equal(
    profileChoices([p], balance.headers, "balance").options.length,
    0,
  );
  assert.equal(
    profileChoices([p], reordered.headers, "history").suggested?.id,
    p.id,
  );
  const ambiguous = profileChoices(
    [p],
    [...reordered.headers, "Finished on"],
    "history",
  );
  assert.deepEqual(ambiguous.options[0].issues, ["date"]);
  const withoutHistory = structuredClone(data);
  delete withoutHistory.ledger!.adjustments;
  assert.throws(() => parseWorkspaceBackup(withoutHistory));
  assert.throws(() =>
    bankWrite(data, {
      action: "profile",
      revision: 1,
      accountId: p.accountId,
      profile: { id: p.id, settings: { ...settings, filename: "private.csv" } },
    }),
  );
  const bad = structuredClone(data);
  bad.ledger!.profiles![0].accountId = crypto.randomUUID();
  assert.throws(() => parseWorkspaceBackup(bad));
});
test("manual split mapping survives reordered headers, profile changes and deletion leave transactions alone", () => {
  const file = readStatement("Day;Who;In;Out\n12/31/2026;Cafe;;3,25");
  const manual = {
    ...suggestMapping(file),
    split: true,
    date: 0,
    description: 1,
    credit: 2,
    debit: 3,
    monthFirst: true,
    decimal: "," as const,
    currencyCode: "GBP" as const,
  };
  const settings = profileFromMapping(
    file.headers,
    manual,
    "statement",
    "Custom",
  );
  const data = bankWrite(exampleBackup(), {
    action: "import",
    revision: 0,
    addAccount: true,
    filename: "manual.csv",
    profile: { settings },
    rows: mapStatement(file, manual, "Custom").rows,
    expectedIndices: [0],
  }).backup;
  const p = data.ledger!.profiles![0],
    accountId = p.accountId;
  const next = readStatement("Who;In;Out;Day\nCafe;;3,25;12/31/2026");
  const { mapping } = applyProfile(p, next.headers);
  assert.equal(
    mapStatement(next, mapping, "Custom").rows![0].amountMinor,
    -325,
  );
  mapping.currencyCode = "EUR";
  assert.equal(p.currencyCode, "GBP");
  const renamed = bankWrite(data, {
    action: "profile",
    revision: 1,
    accountId,
    profile: { id: p.id, settings: { ...settings, name: "Changed" } },
  }).backup;
  assert.equal(renamed.ledger!.profiles![0].name, "Changed");
  const deleted = bankWrite(renamed, {
    action: "deleteProfile",
    revision: 2,
    id: p.id,
  }).backup;
  assert.deepEqual(deleted.ledger!.profiles, []);
  assert.deepEqual(deleted.transactions, data.transactions);
  assert.deepEqual(deleted.ledger!.imports, data.ledger!.imports);
});

test("a profile name conflict rolls back the new account and permits a retry", () => {
  const before = firstImport();
  const original = structuredClone(before);
  const mapping = suggestMapping(balance);
  const profile = profileFromMapping(
    balance.headers,
    mapping,
    "balance",
    "TRAVEL",
  );
  const request = {
    action: "import",
    revision: before.ledger!.revision,
    addAccount: true,
    filename: "second.csv",
    rows: mapStatement(balance, mapping, "Second account").rows,
    expectedIndices: [0, 1],
  };
  const originalRequest = structuredClone(request);
  assert.throws(
    () => bankWrite(before, { ...request, profile: { settings: profile } }),
    { status: 400, message: "This profile name is already in use." },
  );
  assert.deepEqual(before, original);
  assert.deepEqual(request, originalRequest);

  const { backup } = bankWrite(before, {
    ...request,
    profile: { settings: { ...profile, name: "Second" } },
  });
  assert.equal(backup.bankAccounts!.length, 2);
  const accountId = backup.bankAccounts![1].id;
  assert.deepEqual(
    backup.transactions!.slice(1).map((row) => row.accountId),
    [accountId, accountId],
  );
  assert.equal(backup.ledger!.profiles![1].accountId, accountId);
  assert.equal(backup.ledger!.imports![1].accountId, accountId);
});

function later(first: WorkspaceBackup, expectedIndices = [1]) {
  const account = first.bankAccounts![0];
  const [credit] = first.transactions!;
  const debit = mapStatement(balance, suggestMapping(balance), account.name)
    .rows![1];
  const { version, id, ...original } = credit;
  return bankWrite(first, {
    action: "import",
    revision: first.ledger!.revision,
    addAccount: false,
    filename: "overlap.csv",
    rows: [original, { ...debit, accountId: account.id }],
    expectedIndices,
  }).backup;
}

test("a preview with the right count but the wrong row cannot replace a saved occurrence", () => {
  const before = firstImport();
  const original = structuredClone(before);
  assert.throws(() => later(before, [0]), {
    status: 409,
    message: "The statement preview changed. Check the transactions again.",
  });
  assert.deepEqual(before, original);
});

test("undo targets only IDs actually inserted by the later overlapping batch", () => {
  const before = firstImport(),
    after = later(before);
  const receipt = after.ledger!.imports![1];
  assert.deepEqual(receipt.rowIds, [after.transactions![1].id]);
  assert.equal(receipt.skipped, 1);
  assert.deepEqual(receipt.totals, [
    { currencyCode: "EUR", incoming: 0, outgoing: 400 },
  ]);
  const undo = { action: "undoImport", id: receipt.id, revision: 2 };
  assert.throws(() => bankWrite(after, { ...undo, revision: 1 }));
  const reverted = bankWrite(parseWorkspaceBackup(after), undo).backup;
  assert.deepEqual(reverted.transactions, before.transactions);
  assert.deepEqual(reverted.entries, before.entries);
  assert.deepEqual(reverted.ledger!.profiles, before.ledger!.profiles);
  assert.ok(reverted.ledger!.imports![1].undoneAt);
  assert.throws(() => bankWrite(reverted, { ...undo, revision: 3 }));
  assert.equal(later(reverted).transactions!.length, 2);
  const bad = structuredClone(after);
  bad.ledger!.imports![1].rowIds = [before.transactions![0].id];
  assert.throws(() => parseWorkspaceBackup(bad));
});
test("undo blocks classified and linked rows, and tolerates a previously removed entry", () => {
  const data = later(firstImport());
  const receipt = data.ledger!.imports![1],
    bankId = receipt.rowIds[0];
  const changed = bankWrite(data, {
    action: "classify",
    revision: 2,
    bankId,
    entry: {
      id: crypto.randomUUID(),
      bankId,
      kind: "personal",
      amount: 400,
      status: "REGULAR",
      reference: "",
      vatMinor: null,
      vatDate: null,
      confirmed: true,
    },
  }).backup;
  assert.ok(
    previewUndo(receipt, changed.transactions!, changed.ledger!).classified.has(
      bankId,
    ),
  );
  const undo = { action: "undoImport", id: receipt.id, revision: 3 };
  assert.throws(() => bankWrite(changed, undo), /Remove links/);
  const matched = structuredClone(data);
  matched.ledger!.matches.push({
    id: crypto.randomUUID(),
    bankId,
    paymentId: crypto.randomUUID(),
    bankAmount: 400,
    amount: 400,
    rate: "1",
  });
  assert.ok(
    previewUndo(receipt, matched.transactions!, matched.ledger!).matches.has(
      bankId,
    ),
  );
  assert.throws(
    () => bankWrite(matched, { ...undo, revision: 2 }),
    /Remove links/,
  );
  const removed = bankWrite(data, {
    action: "remove",
    revision: 2,
    id: bankId,
  }).backup;
  assert.deepEqual(
    bankWrite(removed, undo).backup.transactions,
    removed.transactions,
  );
});
