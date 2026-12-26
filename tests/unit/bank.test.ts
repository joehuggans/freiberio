/**
 * @file Pin statement parsing, amount precision and duplicate matching independently
 * of ledger writes. See imports.test.ts for saved profiles and batch undo.
 */

import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  mapStatement,
  readStatement,
  suggestMapping,
} from "../../src/lib/bank-csv";
import {
  bankTotals,
  statementParty,
  parseBankAmount,
  parseInteractiveAmount,
  previewImport,
  resolvedImport,
  type StatementRow,
} from "../../src/lib/bank";
import { readData, writeData } from "../../src/lib/vault/data";
import { createEmptyWorkspace } from "../../src/lib/vault/setup";
import {
  parseWorkspaceBackup,
  readWorkspaceBackup,
} from "../../src/lib/workspace-backup";
import { defaultNumbering } from "../../src/lib/invoice-number";
import { exampleBackup } from "../fixtures/workspace-backup";
import { formatRate } from "../../src/lib/billing";

test("statement display names prefer mapped parties and preserve ambiguous descriptions", () => {
  assert.equal(statementParty("Kartentransaktion über 11,90 EUR bei Testladen Berlin"), "Testladen Berlin");
  assert.equal(statementParty("Received money from Example Payer with reference 123"), "Example Payer");
  assert.equal(statementParty("Einzahlung von Beispiel GmbH mit Referenz"), "Beispiel GmbH");
  assert.equal(statementParty("Converted from GBP to EUR"), "Converted from GBP to EUR");
  assert.equal(statementParty("Card transaction of 2.00 USD at Example", "Custom name"), "Custom name");
});

const row: StatementRow = {
  date: "2026-12-01",
  amountMinor: -11900,
  currencyCode: "EUR",
  description: "Software",
  account: "Business",
  externalId: "",
};

const load = (rows: StatementRow[]) => ({
  action: "import",
  rows,
  expectedIndices: rows.map((_, i) => i),
});

test("mapped CSV keeps quoted fields, calendar dates and currency-specific integer precision", () => {
  const csv = readStatement(
    '\uFEFFDate;Narrative;Betrag;Währung;ID\r\n31.12.2026;"Food; ""A""";-1.234,56;EUR;x\r\n2026-12-30;Sale;200;JPY;y',
  );
  const map = suggestMapping(csv);
  assert.throws(() => mapStatement(csv, map, "Main"));
  const result = mapStatement(csv, { ...map, description: 1 }, "Main");
  assert.deepEqual(result.rows, [
    {
      ...row,
      account: "Main",
      description: 'Food; "A"',
      date: "2026-12-31",
      amountMinor: -123456,
      externalId: "x",
    },
    {
      ...row,
      account: "Main",
      description: "Sale",
      date: "2026-12-30",
      amountMinor: 200,
      currencyCode: "JPY",
      externalId: "y",
    },
  ]);
  assert.equal(parseBankAmount("9.013", "KWD", "."), 9013);
  assert.equal(parseBankAmount("1.234", "EUR", "."), null);
  assert.equal(parseBankAmount("12.0", "JPY", "."), null);
  assert.equal(parseBankAmount("1e3", "EUR", "."), null);
  assert.equal(parseBankAmount("1,23.00", "EUR", "."), null);
  assert.throws(() => readStatement("a,b,c\n1,2"));
  assert.throws(() => readStatement("a,b,c\n" + "1,2,3\n".repeat(10001)));
});

test("separate debit and credit columns reject ambiguous or invalid rows before import", () => {
  const csv = readStatement(
    "Date,Description,Debit,Credit\n12/31/2026,Book,5,\n12/01/2026,Sale,,15.99",
  );
  const map = { ...suggestMapping(csv), monthFirst: true };
  assert.deepEqual(
    mapStatement(csv, map, "A").rows?.map((r) => [r.date, r.amountMinor]),
    [
      ["2026-12-31", -500],
      ["2026-12-01", 1599],
    ],
  );
  csv.rows[1][2] = "5";
  assert.deepEqual(mapStatement(csv, map, "A"), {
    invalid: 3,
    field: "Amount",
  });
  csv.rows[0][0] = "02/29/2026";
  assert.deepEqual(mapStatement(csv, map, "A"), {
    invalid: 2,
    field: "Booking date",
  });
  assert.throws(() => mapStatement(csv, { ...map, credit: map.debit }, "A"));
});

test("overlap checks preserve repeated purchases and isolate bank IDs by account", () => {
  const identified = { ...row, externalId: "id1" };
  const existing = writeData(
    createEmptyWorkspace(),
    "/api/bank",
    load([row, row, identified]),
  ).backup.transactions!;
  const another = { ...identified, account: "Savings" };
  assert.deepEqual(
    previewImport(existing, [row, row, row, identified, another, another]),
    { freshIndices: [2, 4], skipped: 4, possibleDuplicates: [] },
  );
  assert.throws(() =>
    previewImport(existing, [{ ...identified, amountMinor: 100 }]),
  );
  assert.throws(() =>
    previewImport(existing, [
      { ...identified, fee: { amount: 50, currency: "EUR" } },
    ]),
  );
  assert.deepEqual(
    bankTotals([row, { ...row, amountMinor: 1250, currencyCode: "GBP" }]),
    [
      { currencyCode: "EUR", incoming: 0, outgoing: 11900 },
      { currencyCode: "GBP", incoming: 1250, outgoing: 0 },
    ],
  );
});

test("overlapping CSVs reserve the Paper shop purchase before considering Taxi in either order", () => {
  function mapped(file: string) {
    const csv = readStatement(readFileSync("tests/fixtures/" + file, "utf8"));
    return mapStatement(csv, suggestMapping(csv), "Test").rows!;
  }
  const first = mapped("overlap-first.csv");
  const [taxi, paper] = mapped("overlap-next.csv");
  const data = writeData(
    createEmptyWorkspace(),
    "/api/bank",
    load(first),
  ).backup;
  const saved = data.transactions!;
  const bankId = saved[0].id;
  for (const other of [
    taxi,
    { ...taxi, reference: "ABC" },
    { ...taxi, counterparty: "Paper shop" },
  ]) {
    assert.deepEqual(previewImport(saved, [other]), {
      skipped: 0,
      possibleDuplicates: [{ index: 0, bankId }],
      freshIndices: [],
    });
  }
  for (const rows of [
    [taxi, paper],
    [paper, taxi],
  ]) {
    const pair = { index: rows.indexOf(paper), bankId };
    const review = previewImport(saved, rows);
    assert.deepEqual(review, {
      skipped: 0,
      possibleDuplicates: [pair],
      freshIndices: [rows.indexOf(taxi)],
    });
    const decisions = [{ ...pair, choice: "skip" as const }];
    const next = writeData(data, "/api/bank", {
      ...load(rows),
      decisions,
      expectedIndices: resolvedImport(review, decisions),
    }).backup.transactions!;
    assert.deepEqual(
      next.map((r) => [
        r.reference,
        r.counterparty,
        r.amountMinor,
        r.externalId,
      ]),
      [
        ["ABC", "Paper shop", -2180, ""],
        ["DEF", "Taxi", -2180, ""],
      ],
    );
    assert.deepEqual(bankTotals(next), [
      { currencyCode: "EUR", incoming: 0, outgoing: 4360 },
    ]);
    const repeat = previewImport(next, rows);
    assert.deepEqual(repeat, {
      skipped: 1,
      possibleDuplicates: [pair],
      freshIndices: [],
    });
    assert.deepEqual(resolvedImport(repeat, decisions), []);
    assert.deepEqual(previewImport(next, first), {
      skipped: 1,
      possibleDuplicates: [],
      freshIndices: [],
    });
  }
  // The same priority applies when the saved statement had the ID.
  const reversed = [
    { ...saved[0], externalId: paper.externalId },
    { ...taxi, id: crypto.randomUUID(), version: 1 },
  ];
  assert.deepEqual(previewImport(reversed, [first[0], taxi]), {
    skipped: 1,
    possibleDuplicates: [{ index: 0, bankId }],
    freshIndices: [],
  });
});

test("compatible partial details outrank a shared but conflicting reference", () => {
  const purchase = { ...row, reference: "ABC", counterparty: "Paper shop" };
  const taxi = { ...purchase, counterparty: "Taxi" };
  const paper = { ...purchase, externalId: "T-ABC", reference: undefined };
  const saved = { ...purchase, version: 1, id: crypto.randomUUID() };
  assert.deepEqual(previewImport([saved], [taxi, paper]), {
    skipped: 0,
    possibleDuplicates: [{ index: 1, bankId: saved.id }],
    freshIndices: [0],
  });
  const other = { ...taxi, version: 1, id: crypto.randomUUID() };
  assert.deepEqual(
    previewImport(
      [other, { ...saved, externalId: "T-ABC", reference: undefined }],
      [purchase],
    ),
    {
      skipped: 0,
      possibleDuplicates: [{ index: 0, bankId: saved.id }],
      freshIndices: [],
    },
  );
});

test("changed ID mapping needs a decision in either direction, including on the local write path", () => {
  const withId = {
    ...row,
    externalId: "A",
    reference: "Invoice A",
    counterparty: "Fictional",
  };
  const extra = { ...row, description: "Unrelated" };
  for (const [saved, incoming] of [
    [row, withId],
    [withId, row],
  ]) {
    const data = writeData(
      createEmptyWorkspace(),
      "/api/bank",
      load([saved]),
    ).backup;
    const rows = [incoming, extra];
    const result = previewImport(data.transactions!, rows);
    const pair = { index: 0, bankId: data.transactions![0].id };
    assert.deepEqual(result, {
      freshIndices: [1],
      skipped: 0,
      possibleDuplicates: [pair],
    });
    assert.equal(resolvedImport(result, []), null);
    assert.throws(
      () => writeData(data, "/api/bank", load(rows)),
      /preview changed/,
    );
    assert.throws(
      () =>
        writeData(data, "/api/bank", {
          ...load(rows),
          decisions: [
            { ...pair, bankId: crypto.randomUUID(), choice: "import" },
          ],
        }),
      /preview changed/,
    );
    for (const choice of ["skip", "import"] as const) {
      const decisions = [{ ...pair, choice }];
      const expectedIndices = resolvedImport(result, decisions);
      assert.deepEqual(expectedIndices, choice === "skip" ? [1] : [0, 1]);
      const next = writeData(data, "/api/bank", {
        ...load(rows),
        expectedIndices,
        decisions,
      }).backup;
      assert.equal(next.transactions!.length, choice === "skip" ? 2 : 3);
      assert.deepEqual(next.transactions![0], data.transactions![0]);
      assert.equal(next.transactions!.at(-1)?.description, extra.description);
      assert.throws(
        () =>
          writeData(next, "/api/bank", {
            ...load(rows),
            expectedIndices,
            decisions,
          }),
        /preview changed/,
      );
    }
    assert.equal(data.transactions!.length, 1);
  }
});

test("overlap reserves exact matches, uses references and counterparties and pairs each occurrence at most once", () => {
  const identified = ["A", "B", "C"].map((externalId) => ({
    ...row,
    externalId,
    reference: externalId,
    counterparty: "Name " + externalId,
  }));
  const data = writeData(
    createEmptyWorkspace(),
    "/api/bank",
    load(identified),
  ).backup;
  const saved = data.transactions!;
  const result = previewImport(saved, [
    row,
    { ...row, reference: "C" },
    identified[0],
    { ...row, counterparty: "Name B" },
    { ...identified[0], externalId: "D" },
  ]);
  assert.deepEqual(result, {
    freshIndices: [0, 4],
    skipped: 1,
    possibleDuplicates: [
      { index: 1, bankId: saved[2].id },
      { index: 3, bankId: saved[1].id },
    ],
  });
  assert.equal(
    resolvedImport(result, [
      { ...result.possibleDuplicates[0], choice: "skip" },
    ]),
    null,
  );
  // A shared reference alone must not use up a stronger match later in the file.
  const shared = saved.map((r) => ({ ...r, reference: "Order" }));
  assert.deepEqual(
    previewImport(shared, [
      { ...row, reference: "Order" },
      { ...row, reference: "Order", counterparty: "Name A" },
    ]).possibleDuplicates,
    [
      { index: 0, bankId: saved[1].id },
      { index: 1, bankId: saved[0].id },
    ],
  );
  assert.deepEqual(
    previewImport(saved, [
      { ...row, account: "Other" },
      { ...row, date: "2026-12-02" },
      { ...row, currencyCode: "GBP" },
      { ...row, amountMinor: 11900 },
      { ...row, description: "Other" },
    ]).freshIndices,
    [0, 1, 2, 3, 4],
  );
  const pair = writeData(
    createEmptyWorkspace(),
    "/api/bank",
    load([row, row]),
  ).backup;
  assert.deepEqual(previewImport(pair.transactions!, [row, row, row]), {
    freshIndices: [2],
    skipped: 2,
    possibleDuplicates: [],
  });
  assert.deepEqual(previewImport(saved, [identified[1], identified[1]]), {
    freshIndices: [],
    skipped: 2,
    possibleDuplicates: [],
  });
  assert.throws(
    () =>
      previewImport(
        [],
        [identified[0], { ...identified[0], reference: "other" }],
      ),
    /same transaction ID/,
  );
});

test("interactive amounts round-trip English and German pasted money without guessing CSV settings", () => {
  for (const locale of ["en", "de"] as const) {
    for (const currency of ["EUR", "JPY", "KWD"] as const) {
      assert.equal(
        parseInteractiveAmount(formatRate(1234567, currency, locale), currency),
        1234567,
      );
      assert.equal(
        parseInteractiveAmount(
          formatRate(-1234567, currency, locale),
          currency,
          "signed",
        ),
        -1234567,
      );
    }
  }
  for (const text of [
    "1,234.56",
    "1.234,56",
    " 1234.56 ",
    "1234,56",
    "EUR\u00a01,234.56",
    "1.234,56 EUR",
  ]) {
    assert.equal(parseInteractiveAmount(text, "EUR"), 123456, text);
  }
  for (const text of [
    "1,234",
    "1.234",
    "1.23.456",
    "1,23.45",
    "1.234,567",
    "1,234.567",
    "1.234,",
    "1,2,3",
    "-1",
    "-EUR 1,000.50",
    "1.2e3",
    "1,00 GBP",
    "EUR 1 EUR",
    "12 34",
    "-0",
    "",
  ]) {
    assert.equal(parseInteractiveAmount(text, "EUR"), null, text);
  }
  assert.equal(parseInteractiveAmount("100.01", "EUR", "percent"), null);
  assert.equal(parseInteractiveAmount("19,5", "EUR", "percent"), 1950);
  assert.equal(parseBankAmount("1,234", "EUR", "."), 123400);
  assert.equal(parseBankAmount("1,234.56", "EUR", ","), null);
});

test("vault keeps transaction edits atomic, versioned and independent of invoice numbering", async () => {
  const empty = createEmptyWorkspace();
  const data = writeData(empty, "/api/bank", load([row])).backup;
  assert.equal(data.version, 6);
  assert.equal(empty.transactions, undefined);
  assert.throws(() => writeData(data, "/api/bank", load([row])));
  const { id } = data.transactions![0];
  const change = {
    action: "classify",
    revision: 1,
    bankId: id,
    entry: {
      id: crypto.randomUUID(),
      bankId: id,
      kind: "personal",
      amount: 11900,
      status: "REGULAR",
      reference: "",
      vatMinor: null,
      vatDate: null,
      confirmed: true,
    },
  };
  const updated = writeData(data, "/api/bank", change).backup;
  assert.deepEqual(updated.transactions, data.transactions);
  assert.equal(updated.ledger!.classifications.length, 1);
  assert.throws(() =>
    writeData(data, "/api/bank", {
      ...change,
      entry: { ...change.entry, amount: 11901 },
    }),
  );
  assert.throws(() =>
    writeData(updated, "/api/bank", { action: "remove", id, revision: 2 }),
  );
  assert.throws(() => writeData(updated, "/api/bank", change));
  const read = async (query: string) =>
    readData(
      updated,
      new URL("https://test.invalid/api/workspace" + query),
      "de",
    ).json();
  assert.equal((await read("")).transactions, undefined);
  assert.deepEqual(
    (await read("?bank=true")).transactions,
    updated.transactions,
  );
  assert.deepEqual(readWorkspaceBackup(JSON.stringify(updated)), updated);
  assert.throws(() => parseWorkspaceBackup({ ...updated, version: 1 }));
  assert.throws(() =>
    parseWorkspaceBackup({ ...updated, transactions: undefined }),
  );
  assert.throws(() =>
    parseWorkspaceBackup({
      ...updated,
      transactions: [...updated.transactions!, ...updated.transactions!],
    }),
  );
  const cleared = writeData(updated, "/api/bank", {
    ...change,
    revision: 2,
    entry: null,
  }).backup;
  const removed = writeData(cleared, "/api/bank", {
    action: "remove",
    id,
    revision: 3,
  }).backup;
  assert.deepEqual(removed.transactions, []);
  const v2 = exampleBackup();
  v2.version = 2;
  v2.businessProfile!.numbering = defaultNumbering;
  const combined = writeData(v2, "/api/bank", load([row])).backup;
  assert.deepEqual(combined.invoices, v2.invoices);
  assert.deepEqual(combined.businessProfile, v2.businessProfile);
  assert.equal(combined.version, 6);
});

test("CSV fixtures preserve conversion facts and reject ambiguous original currency", () => {
  const csv = readStatement(
    readFileSync("tests/fixtures/expenses-eur.csv", "utf8"),
  );
  const columns = suggestMapping(csv);
  const rows = mapStatement(csv, columns, "Main").rows!;
  assert.equal(rows.length, 7);
  assert.deepEqual(rows[6], {
    account: "Main",
    date: "2026-04-19",
    description: "Converted invoice payment",
    counterparty: "Example Customer",
    amountMinor: 116415,
    currencyCode: "EUR",
    externalId: "fiction-007",
    reference: "FX-2026",
    original: { amount: 100000, currency: "GBP" },
    rate: "1.17",
    fee: { amount: 500, currency: "GBP" },
  });
  assert.equal(
    mapStatement(
      csv,
      { ...columns, originalCurrency: -1, feeCurrency: -1 },
      "Main",
    ).invalid,
    7,
  );
  assert.throws(() =>
    mapStatement(csv, { ...columns, original: columns.amount }, "Main"),
  );
  const gbp = readStatement(
    readFileSync("tests/fixtures/conversion-gbp.csv", "utf8"),
  );
  assert.deepEqual(
    mapStatement(gbp, suggestMapping(gbp), "GBP").rows?.map(
      (r) => r.amountMinor,
    ),
    [100000, -99500, -500],
  );
});

test("account IDs survive spelling changes and disambiguate legacy names", () => {
  const debit = {
    ...row,
    account: "Studio EUR",
    amountMinor: -14280,
    externalId: "TEST-1023",
  };
  const data = writeData(
    createEmptyWorkspace(),
    "/api/bank",
    load([debit]),
  ).backup;
  const alias = { ...debit, account: "studio  EUR" };
  assert.equal(previewImport(data.transactions!, [alias]).skipped, 1);
  assert.throws(() =>
    writeData(data, "/api/bank", { ...load([alias]), addAccount: true }),
  );
  const accountId = data.bankAccounts![0].id;
  data.bankAccounts![0].name = "Renamed";
  assert.equal(
    previewImport(data.transactions!, [
      { ...debit, account: "Renamed", accountId },
    ]).skipped,
    1,
  );
  assert.throws(() =>
    writeData(data, "/api/bank", {
      ...load([{ ...debit, accountId }]),
      addAccount: false,
    }),
  );
  const second = writeData(data, "/api/bank", {
    ...load([{ ...debit, account: "Other" }]),
    addAccount: true,
  }).backup;
  const legacy = {
    ...second,
    version: 5,
    bankAccounts: undefined,
    transactions: second.transactions!.map(({ accountId, ...r }, i) => ({
      ...r,
      account: i ? alias.account : debit.account,
    })),
  };
  const upgraded = parseWorkspaceBackup(legacy);
  assert.equal(upgraded.bankAccounts?.length, 2);
  assert.deepEqual(
    upgraded.transactions?.map((r) => r.id),
    second.transactions?.map((r) => r.id),
  );
  assert.throws(() => previewImport(upgraded.transactions!, [alias]));
  assert.throws(() =>
    writeData(second, "/api/bank", { ...load([row]), revision: 1 }),
  );
});
test("duplicate candidate headers require an explicit mapping", () => {
  const csv = readStatement(
    "Date,Description,Amount,ID,Transaction ID\n2026-02-01,Sale,15,A,B",
  );
  assert.equal(suggestMapping(csv).externalId, -1);
});
