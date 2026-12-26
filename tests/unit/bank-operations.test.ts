/**
 * @file Exercise the complete bankWrite command boundary on fictional snapshots. Use
 * docs/testing.md to find individual handlers and their focused tests.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { summary } from "../../src/lib/accounting";
import { type BankSaveResult, emptyLedger, newExpense, undoConflict } from "../../src/lib/ledger";
import { finance } from "../../src/lib/ledger-validation";
import { bankWrite } from "../../src/lib/vault/bank";
import { writeData } from "../../src/lib/vault/data";
import { parseWorkspaceBackup, type WorkspaceBackup } from "../../src/lib/workspace-backup";
import { issuedWorkspace } from "../fixtures/issued-workspace";
import { receivables } from "../fixtures/receivables";

/**
 * Flatten ledger collections for comparison. History and revision need separate
 * checks because Undo restores the records while advancing both.
 */
function records({ ledger = emptyLedger(), ...workspace }: WorkspaceBackup) {
  const { history, revision, ...collections } = ledger;
  return { ...workspace, ...collections };
}

type Command = { action: string; [key: string]: unknown };
type Effects = {
  changes: readonly (keyof ReturnType<typeof records>)[];
  history?: [action: string, record: string][];
  undo: boolean;
  reply?: BankSaveResult;
};

/**
 * Compare complete workspaces without fixing generated IDs or timestamps. Each
 * scenario names the only collections allowed to change in that step.
 * @returns The original successful save result's snapshot, even after exercising Undo
 * on a separate candidate.
 */
function save(before: WorkspaceBackup, command: Command, effects: Effects) {
  const original = structuredClone(before);
  const revision = before.ledger?.revision ?? 0;
  const request = { ...command, revision };
  const { backup, result } = bankWrite(before, request);
  const ledger = backup.ledger!;
  assert.deepEqual(before, original, command.action);
  assert.equal(ledger.revision, revision + 1);
  assert.equal(result.revision, ledger.revision);
  assert.partialDeepStrictEqual(result, effects.reply ?? { ok: true });

  const prior = records(original);
  const next = records(backup);
  const keys = Object.keys({ ...prior, ...next }) as (keyof typeof prior)[];
  assert.deepEqual(
    keys.filter((k) => !isDeepStrictEqual(prior[k], next[k])).sort(),
    [...effects.changes].sort(),
    command.action,
  );
  const history = original.ledger?.history ?? [];
  assert.deepEqual(ledger.history.slice(0, history.length), history);
  assert.deepEqual(
    ledger.history.slice(history.length).map((h) => [h.action, h.record, h.revision]),
    (effects.history ?? []).map(([action, id]) => [action, id, revision + 1]),
    command.action,
  );

  const saved = structuredClone(backup);
  assert.throws(() => bankWrite(backup, request), {
    status: 409,
    message: "This transaction changed. Reopen it and try again.",
  });
  if (effects.undo) {
    // Exercise the same dispatch as the browser. Undo depends on retaining
    // the exact ledger object returned by the successful write.
    const { undo } = result;
    assert.ok(undo);
    assert.equal(undo.revision, ledger.revision);
    const restored = writeData(backup, "/api/bank", undo);
    assert.deepEqual(restored.result, { ok: true, undone: true, revision: revision + 2 });
    assert.deepEqual(records(restored.backup), prior);
    const audit = restored.backup.ledger!;
    assert.equal(audit.revision, revision + 2);
    assert.deepEqual(audit.history.slice(0, -1), ledger.history);
    const last = audit.history.at(-1)!;
    assert.deepEqual([last.action, last.record, last.revision], ["undo", undo.token, revision + 2]);
    assert.deepEqual(JSON.parse(last.before), { action: command.action, revision: revision + 1 });
  } else {
    assert.equal(result.undo, undefined);
  }
  assert.deepEqual(backup, saved);
  return backup;
}

test("import upgrades a v6 ledger and keeps batch ownership separate from profiles", () => {
  const before = receivables([10000], [1190]);
  assert.equal(before.version, 6);
  const { id: accountId, name: account } = before.bankAccounts![0];
  const row = {
    accountId,
    account,
    date: "2026-12-10",
    description: "Hosting",
    currencyCode: "EUR",
    amountMinor: -700,
    externalId: "new",
  };
  const imported = save(
    before,
    {
      action: "import",
      filename: "statement.csv",
      addAccount: false,
      rows: [row],
      expectedIndices: [0],
    },
    {
      changes: ["version", "transactions", "adjustments", "profiles", "imports"],
      reply: { imported: 1, skipped: 0, disputed: 0 },
      undo: false,
    },
  );
  assert.equal(imported.version, 8);
  const [original, added] = imported.transactions!;
  const [batch] = imported.ledger!.imports!;
  assert.deepEqual(added, { ...row, id: added.id, version: 1 });
  assert.deepEqual(batch.rowIds, [added.id]);

  const settings = {
    name: "Monthly",
    format: "statement",
    currencyCode: "EUR",
    balance: null,
    headers: { date: "Day", description: "Description", amount: "Amount" },
    split: false,
    monthFirst: false,
    decimal: ".",
  };
  const profiled = save(
    imported,
    { action: "profile", accountId, profile: { settings } },
    { changes: ["profiles"], undo: false },
  );
  const id = profiled.ledger!.profiles![0].id;
  assert.deepEqual(profiled.ledger!.profiles, [{ ...settings, id, accountId }]);
  const deleted = save(
    profiled,
    { action: "deleteProfile", id },
    { changes: ["profiles"], undo: false },
  );
  assert.deepEqual(deleted.ledger!.profiles, []);

  const removed = save(
    deleted,
    { action: "remove", id: original.id },
    { changes: ["transactions"], history: [["remove", original.id]], undo: false },
  );
  assert.deepEqual(removed.transactions, [added]);
  assert.deepEqual(JSON.parse(removed.ledger!.history.at(-1)!.before), original);
  const undone = save(
    removed,
    { action: "undoImport", id: batch.id },
    { changes: ["imports", "transactions"], history: [["undoImport", batch.id]], undo: false },
  );
  assert.deepEqual(undone.transactions, []);
  assert.ok(undone.ledger!.imports![0].undoneAt);
  assert.deepEqual(JSON.parse(undone.ledger!.history.at(-1)!.before), batch.rowIds);
});

const paymentRecords = ["payments", "allocations", "matches"] as const;
const saleRecords = [...paymentRecords, "conversions"] as const;

const fields = (data: WorkspaceBackup) => summary(finance(data), "Q4", 2026).fields;

test("one debit settles two bills in one revision and each bill can be released independently", () => {
  let data = receivables([10000], [-9520]);
  const row = data.transactions![0];
  row.counterparty = "Studio";
  row.reference = "WP-4310 WP-4311";
  for (const [k, amount] of [7140, 2380].entries()) {
    const expense = newExpense("REGULAR", "2026-12-01", amount);
    expense.supplier = "Studio";
    expense.reference = "WP-" + (4310 + k);
    expense.external = true;
    expense.items[0].category = "hosting";
    expense.items[0].vat = "exempt";
    data = save(
      data,
      { action: "expense", expense, assets: [], payments: [], documents: [], confirm: "review" },
      { changes: ["expenses"], undo: false },
    );
  }
  const bills = data.ledger!.expenses;
  const [first, second] = bills;
  const linked = save(
    data,
    {
      action: "bills",
      bankId: row.id,
      parts: bills.map((e) => ({ expenseId: e.id, paymentId: null, amount: e.total })),
    },
    { changes: paymentRecords, history: bills.map((e) => ["linkBills", e.id]), undo: true },
  );
  assert.deepEqual(
    linked.ledger!.matches.map((m) => m.bankAmount),
    [7140, 2380],
  );
  assert.deepEqual(fields(linked), []);

  const prior = structuredClone(linked);
  assert.throws(
    () =>
      bankWrite(linked, {
        action: "confirm",
        revision: linked.ledger!.revision,
        ids: [first.id, crypto.randomUUID()],
      }),
    { status: 409 },
  );
  assert.deepEqual(linked, prior);
  const confirmed = save(
    linked,
    { action: "confirm", ids: [first.id, second.id] },
    { changes: ["expenses"], history: bills.map((e) => ["confirmed", e.id]), undo: false },
  );
  // For a "confirmed" event the field named "before" already includes the
  // new decision. An audit reader cannot use it to reconstruct the prior bill.
  assert.deepEqual(
    confirmed.ledger!.history.slice(-2).map((h) => JSON.parse(h.before).expense),
    confirmed.ledger!.expenses,
  );
  assert.deepEqual(
    fields(confirmed).map((f) => [f.form, f.line, f.amount]),
    [["EÜR", 51, 9520]],
  );

  const unlinked = save(
    confirmed,
    {
      action: "unlink",
      bankId: row.id,
      matchId: confirmed.ledger!.matches[0].id,
      payment: "remove",
    },
    {
      changes: [...paymentRecords, "expenses"],
      history: [["unlink", first.id]],
      undo: true,
      reply: { ok: true, releasedBank: row.id },
    },
  );
  assert.deepEqual(
    unlinked.ledger!.expenses.map((e) => e.confirmed),
    [false, true],
  );
  assert.equal(fields(unlinked)[0].amount, 2380);
  const deleted = save(
    unlinked,
    { action: "deleteExpense", id: second.id },
    {
      changes: [...paymentRecords, "expenses"],
      history: [["deleteExpense", second.id]],
      undo: true,
    },
  );
  assert.deepEqual(deleted.ledger!.expenses, [unlinked.ledger!.expenses[0]]);
  assert.deepEqual(fields(deleted), []);
});

test("Undo keeps a new bill and its receipt but releases the bank payment", () => {
  const before = receivables([10000], [-9520]);
  const { id: bankId, date } = before.transactions![0];
  const document = {
    id: crypto.randomUUID(),
    objectId: crypto.randomUUID(),
    filename: "hosting.pdf",
    type: "pdf",
    size: 1024,
    digest: "A".repeat(43),
    salt: "B".repeat(43),
    iv: "C".repeat(16),
  };
  const amount = 7140;
  const expense = newExpense("REGULAR", date, amount);
  expense.supplier = "Studio";
  expense.reference = "WP-4310";
  expense.documents = [document.id];
  expense.items[0].category = "hosting";
  expense.items[0].vat = "exempt";
  const paymentId = crypto.randomUUID();
  const link = {
    id: crypto.randomUUID(),
    bankId,
    paymentId,
    amount,
    bankAmount: amount,
    rate: "1",
  };
  const { backup, result } = bankWrite(before, {
    action: "expense",
    bankId,
    revision: before.ledger!.revision,
    expense,
    assets: [],
    documents: [document],
    confirm: "confirm",
    payments: [{ id: paymentId, date, method: "bank", currency: "EUR", amount, links: [link] }],
  });
  assert.equal(result.continueBank, bankId);
  assert.equal(backup.ledger!.matches[0].created, "expense");
  assert.equal(fields(backup)[0].amount, amount);
  assert.ok(result.undo);
  const undone = bankWrite(backup, result.undo).backup;
  assert.deepEqual(records(undone), {
    ...records(before),
    expenses: [expense],
    documents: [document],
  });
  assert.deepEqual(fields(undone), []);
});

test("instalments assign the rounding cent to its bank row and reopen after reversal", () => {
  const before = receivables([1679], [999, 999]);
  const [first, second] = before.transactions!;
  const invoiceId = before.invoices[0].id;
  const entry = {
    id: crypto.randomUUID(),
    bankId: first.id,
    amount: 999,
    kind: "personal",
    status: "REGULAR",
    reference: "",
    vatMinor: null,
    vatDate: null,
    confirmed: true,
  };
  const personal = save(
    before,
    { action: "classify", bankId: first.id, entry },
    { changes: ["classifications"], undo: true },
  );
  const allocation = {
    action: "allocate",
    bankId: first.id,
    date: first.date,
    parts: [{ invoiceId, amount: 999 }],
  };
  // The bad second share is encountered after the personal classification
  // has been removed and the first payment has been added to the working copy.
  const prior = structuredClone(personal);
  assert.throws(
    () =>
      bankWrite(personal, {
        ...allocation,
        revision: personal.ledger!.revision,
        replacePersonal: entry.id,
        parts: [
          { invoiceId, amount: 500 },
          { invoiceId, amount: 499 },
        ],
      }),
    /Check payment amounts/,
  );
  assert.deepEqual(personal, prior);
  const partial = save(
    personal,
    { ...allocation, replacePersonal: entry.id },
    {
      changes: [...saleRecords, "classifications"],
      history: [["reclassify", first.id]],
      undo: true,
    },
  );
  assert.deepEqual(
    JSON.parse(partial.ledger!.history.at(-1)!.before),
    prior.ledger!.classifications[0],
  );
  let paid = save(
    partial,
    { ...allocation, bankId: second.id },
    { changes: saleRecords, undo: true },
  );
  assert.deepEqual(fields(paid), []);
  const vatDate = "2026-12-02";
  for (const { id } of paid.ledger!.conversions) {
    paid = save(
      paid,
      { action: "reviewSale", id, confirmed: true, vatDate, valuations: [] },
      { changes: ["conversions"], history: [["reviewSale", id]], undo: true },
    );
  }

  // The rounding cent moves between net and VAT. Totals alone cannot tell
  // which bank row supplied it, or whether the cash and VAT dates swapped.
  const net = [
    [first.id, vatDate, 839],
    [second.id, vatDate, 840],
  ];
  assert.deepEqual(
    fields(paid).map((f) => [
      f.form,
      f.field,
      f.amount,
      f.contributions.map((c) => [c.id, c.date, c.amount]),
    ]),
    [
      ["UStVA", 81, 1679, net],
      [
        "EÜR",
        112,
        1679,
        [
          [first.id, first.date, 839],
          [second.id, second.date, 840],
        ],
      ],
      [
        "EÜR",
        140,
        319,
        [
          [first.id, first.date, 160],
          [second.id, second.date, 159],
        ],
      ],
      ["USt 2 A", 177, 1679, net],
    ],
  );
  const [sale, later] = paid.ledger!.conversions;
  const reopened = save(
    paid,
    { action: "reopen", kind: "sale", id: sale.id },
    { changes: ["conversions"], history: [["reopen", sale.id]], undo: true },
  );
  assert.deepEqual(reopened.ledger!.conversions, [
    { ...sale, confirmed: false, rule: null },
    later,
  ]);
  const reversed = save(
    paid,
    { action: "reverse", bankId: first.id },
    { changes: saleRecords, history: [["reverse", first.id]], undo: true },
  );
  assert.deepEqual(reversed.ledger!.conversions, [{ ...later, confirmed: false, rule: null }]);
  assert.deepEqual(fields(reversed), []);
});

test("a GBP receipt and its fee reverse together without spending the EUR credit twice", () => {
  const before = issuedWorkspace();
  const imported = save(
    before,
    {
      action: "import",
      expectedIndices: [0],
      rows: [
        {
          account: "Studio",
          date: "2026-12-12",
          description: "FX settlement",
          externalId: "A",
          currencyCode: "EUR",
          amountMinor: 115420,
        },
      ],
    },
    {
      changes: ["version", "bankAccounts", "transactions"],
      undo: false,
      reply: { imported: 1, skipped: 0, disputed: 0 },
    },
  );
  const bankId = imported.transactions![0].id;
  const receipt = {
    action: "receipt",
    invoiceId: imported.invoices[0].id,
    bankId,
    date: "2026-12-05",
    conversionDate: "2026-12-10",
    source: "Example FX statement",
    rate: "1.16",
    fee: 500,
    feeCurrency: "GBP",
    valuations: [],
  };
  const changes = [...saleRecords, "expenses"] as const;
  const settled = save(imported, receipt, {
    changes,
    undo: true,
    reply: { ok: true, continueBank: bankId },
  });
  const ledger = settled.ledger!;
  assert.deepEqual(
    ledger.payments.map((p) => [p.method, p.currency, p.amount, p.date]),
    [
      ["bank", "GBP", 100000, receipt.date],
      ["conversion", "GBP", 500, receipt.conversionDate],
    ],
  );
  assert.deepEqual(
    ledger.matches.map((m) => [m.amount, m.bankAmount]),
    [[100000, 115420]],
  );
  assert.equal(ledger.conversions[0].feeExpense, ledger.expenses[0].id);
  assert.deepEqual(fields(settled), []);
  const reversed = save(
    settled,
    { action: "reverse", bankId },
    { changes, history: [["reverse", bankId]], undo: true },
  );
  assert.deepEqual(records(reversed), records(imported));
});

test("a rejected review preserves Undo, but a reloaded ledger with the same revision cannot use it", () => {
  const before = receivables([10000], [11900]);
  const { backup, result } = bankWrite(before, {
    action: "allocate",
    revision: before.ledger!.revision,
    bankId: before.transactions![0].id,
    date: "2026-12-10",
    parts: [{ invoiceId: before.invoices[0].id, amount: 11900 }],
  });
  const { undo } = result;
  assert.ok(undo);
  const saved = structuredClone(backup);
  // The command schema accepts a missing VAT date. Final ledger validation
  // must reject it when the same command marks this sale confirmed.
  assert.throws(
    () =>
      bankWrite(backup, {
        action: "reviewSale",
        id: backup.ledger!.conversions[0].id,
        revision: undo.revision,
        confirmed: true,
        vatDate: null,
        valuations: [],
      }),
    /Check payment amounts/,
  );
  const conflict = { status: 409, message: undoConflict };
  assert.throws(() => bankWrite(backup, { ...undo, token: crypto.randomUUID() }), conflict);
  assert.throws(() => bankWrite(parseWorkspaceBackup(backup), undo), conflict);
  assert.deepEqual(backup, saved);
  const restored = bankWrite(backup, undo).backup;
  assert.deepEqual(records(restored), records(before));
  assert.throws(() => bankWrite(restored, undo), conflict);
});
