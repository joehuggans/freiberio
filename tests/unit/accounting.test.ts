/**
 * @file Examples of 2026 posting eligibility, payment timing, evidence and historical
 * ledger compatibility. Read alongside docs/accounting.md for scope and assumptions.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  categoryChange,
  rentEuerYear,
  assetOptions,
  cumulativeShares,
  assetSchedule,
  impact,
  expensePreview,
  suggestedExpenseVatDate,
  summary,
  directPreview,
} from "../../src/lib/accounting";
import { externalInvoiceSchema, incomeTypes } from "../../src/lib/external-invoice";
import { filterCategoryIds } from "../../src/lib/category-search";
import { encryptWorkspace, generateRecoveryKey, importRecoveryKey } from "../../src/lib/vault/crypto";
import { unpack } from "../../src/lib/vault/receipts";
import legacyStock from "../fixtures/legacy-stock.json";
import {
  newExpense,
  feeStatementIndex,
  newItem,
  bankBalances,
  expenseAllocations,
  evidence,
  personalLimit,
  draftOf,
  progress,
  type Draft,
  type ExpensePayment,
} from "../../src/lib/ledger";
import { parseWorkspaceBackup, type WorkspaceBackup } from "../../src/lib/workspace-backup";
import { taxOverview } from "../../src/lib/tax-overview";
import { bankWrite } from "../../src/lib/vault/bank";
import { dashboardPeriod } from "../../src/lib/dashboard";
import { readData, writeData } from "../../src/lib/vault/data";
import { exampleBackup } from "../fixtures/workspace-backup";
import { finance } from "../../src/lib/ledger-validation";
import { readBmf, settlement, convert } from "../../src/lib/exchange";
import { categoryIds } from "../../src/lib/expense-categories";
import { category2026, rules2026 } from "../../src/lib/rules-2026";

const day = "2026-03-20",
  uuid = () => crypto.randomUUID();

const row = {
  account: "Local",
  amountMinor: -11900,
  currencyCode: "EUR" as const,
  date: day,
  description: "Test",
  externalId: "A",
};

function start() {
  return writeData(exampleBackup(), "/api/bank", {
    action: "import",
    rows: [row],
    expectedIndices: [0],
  }).backup;
}

function payment(amount = 11900, bankId?: string): ExpensePayment {
  const id = uuid();
  return {
    id,
    amount,
    method: "bank",
    date: day,
    currency: "EUR",
    links: bankId
      ? [
          {
            id: uuid(),
            paymentId: id,
            amount,
            bankAmount: amount,
            rate: "1",
            bankId,
          },
        ]
      : [],
  };
}

function example(): Draft {
  const expense = newExpense("REGULAR", day, 11900);
  Object.assign(expense, {
    supplier: "Business",
    reference: "invoice",
    external: true,
    serviceDate: day,
    received: "2026-04-04",
    vatDate: "2026-04-04",
    invoiceChecked: true,
  });
  Object.assign(expense.items[0], { category: "office", vat: "standard" });
  return { expense, assets: [], payments: [payment()] };
}

const save = (draft: Draft, revision = 1) => ({
  action: "expense",
  ...draft,
  documents: [],
  revision,
  confirm: "confirm",
});

test("legacy stock survives plaintext and encrypted restore, edits and Undo", async () => {
  // A version 6 snapshot saved before retirement. The stock line follows
  // a materials line, so filtering must inspect more than the first item.
  const { backup } = await unpack(JSON.stringify(legacyStock));
  const key = await importRecoveryKey(generateRecoveryKey());
  const envelope = await encryptWorkspace(key, backup, {
    workspaceId: "historical-expenses", keyId: uuid(), revision: 1,
  });
  const { backup: restored } = await unpack(JSON.stringify(envelope), key);
  assert.deepEqual(restored, legacyStock);
  const ledger = restored.ledger!;
  const draft = structuredClone(draftOf(ledger, ledger.expenses[0]));
  const fields = (data: WorkspaceBackup) => summary(finance(data), "", 2026).fields
    .map(({ form, line, field, amount }) => ({ form, line, field, amount }));
  const original = fields(restored);
  assert.deepEqual(draft.expense.items.map((item) => item.category), ["materials", "stock"]);
  assert.ok(filterCategoryIds(ledger.expenses).includes("stock"));
  assert.equal(original.find((f) => f.line === 29 && f.field === 100)?.amount, 20000);
  assert.equal(original.find((f) => f.form === "UStVA" && f.field === 66)?.amount, 3800);
  draft.expense.notes = "Additional filing note";
  const edited = bankWrite(restored, { ...save(draft, ledger.revision), confirm: "keep" }).backup;
  assert.deepEqual(fields(edited), original);
  draft.expense.items.reverse();
  const reordered = bankWrite(edited, save(draft, edited.ledger!.revision)).backup;
  assert.deepEqual(fields(reordered), original);
  draft.expense.items[0].category = "materials";
  const { backup: revised, result } = bankWrite(reordered, save(draft, reordered.ledger!.revision));
  assert.ok(!filterCategoryIds(revised.ledger!.expenses).includes("stock"));
  draft.expense.items[0].category = "stock";
  assert.throws(() => bankWrite(revised, save(draft, revised.ledger!.revision)), /category is no longer available/);
  const undone = bankWrite(revised, result.undo).backup;
  assert.deepEqual(undone.ledger!.expenses, reordered.ledger!.expenses);
  assert.deepEqual(fields(undone), original);
});

test("new expenses, copied lines and duplicate IDs cannot introduce stock", () => {
  const d = example();
  d.expense.items[0].category = "stock";
  const retired = /category is no longer available/;
  assert.throws(() => writeData(start(), "/api/bank", save(d)), retired);

  const restored = parseWorkspaceBackup(legacyStock);
  const ledger = restored.ledger!;
  const draft = draftOf(ledger, ledger.expenses[0]);
  const [materials, stock] = draft.expense.items;
  for (const confirm of ["confirm", "review", "keep"]) {
    const submit = (changes: Partial<Draft["expense"]>) => writeData(restored, "/api/bank", {
      ...save(draft, ledger.revision), confirm, expense: { ...draft.expense, ...changes },
    });
    assert.throws(() => submit({ id: uuid() }), retired);
    assert.throws(() => submit({ items: [materials, { ...stock, id: uuid() }] }), retired);
    assert.throws(() => submit({ items: [{ ...materials, category: "stock" }, stock] }), retired);
    assert.throws(() => submit({ items: [{ ...stock, amount: materials.amount }, stock] }),
      /Check payment amounts, document links and classifications/);
  }
  assert.deepEqual(restored, legacyStock);
});

test("other exemptions remain pending for expenses and unsupported for external or direct income", () => {
  const draft = example();
  draft.expense.status = "OTHER_EXEMPT";
  assert.throws(() => bankWrite(start(), save(draft)), /Check your VAT status/);
  const saved = bankWrite(start(), { ...save(draft), confirm: "review" }).backup;
  assert.deepEqual(summary(finance(saved), "").fields, []);
  assert.throws(() => bankWrite(saved, {
    action: "confirm", ids: [draft.expense.id], revision: saved.ledger!.revision,
  }), /Check your VAT status/);
  const invoice = {
    number: "A", client: "Example", date: day, serviceDate: day, currency: "EUR",
    total: 11900, kind: "standard", status: "REGULAR", vatMinor: 1900,
  };
  assert.ok(externalInvoiceSchema.safeParse(invoice).success);
  assert.ok(!externalInvoiceSchema.safeParse({ ...invoice, status: "OTHER_EXEMPT" }).success);
  assert.ok(!externalInvoiceSchema.safeParse({ ...invoice, kind: "exempt", vatMinor: null }).success);
  for (const kind of incomeTypes) {
    const result = directPreview({
      kind, amount: 11900, reference: "A", vatDate: day, vatMinor: kind === "standard" ? 1900 : null,
    }, { ...row, amountMinor: 11900 }, "OTHER_EXEMPT");
    assert.ok(result.reason);
    assert.deepEqual(result.entries, []);
  }
});

test("2026 category coverage, mixed rates and professional share", () => {
  for (const id of categoryIds) {
    const k = category2026[id];
    if (typeof k === "number") assert.ok(Object.hasOwn(rules2026.euer, k));
  }
  const d = example();
  d.expense.items[0].business = 5000;
  d.expense.items.push({
    ...newItem(10000),
    category: "reading",
    inclusive: false,
    vat: "reduced",
  });
  d.expense.total = 22600;
  d.payments = [payment(22600)];
  const { items, total, entries, reasons } = expensePreview(d);
  assert.deepEqual(reasons, []);
  assert.deepEqual(total, { gross: 22600, net: 20000, vat: 2600 });
  assert.equal(items[0].private, 5950);
  assert.equal(items[0].input, 950);
  assert.equal(
    entries.filter((x) => x.field === 185).reduce((s, e) => s + e.amount, 0),
    1650,
  );
  const b = writeData(start(), "/api/bank", save(d)).backup;
  assert.equal(
    summary(finance(b), "Q1").fields.some((x) => x.form === "UStVA"),
    false,
  );
  assert.equal(
    summary(finance(b), "Q2").fields.find((x) => x.field === 66)?.amount,
    1650,
  );
  assert.equal(impact(d.expense.items[0], "SMALL_BUSINESS").input, 0);
});
test("professional use excludes private spending before any extra deduction limit", () => {
  const d = example();
  const item = d.expense.items[0];
  item.business = 6000;
  let p = expensePreview(d);
  assert.equal(p.items[0].business, 7140);
  assert.equal(p.items[0].input, 1140);
  assert.equal(p.items[0].deductible, 6000);
  assert.deepEqual(p.reasons, []);
  item.deduction = 5000;
  p = expensePreview(d);
  assert.equal(p.items[0].deductible, 3000);
  assert.equal(p.items[0].input, 1140);
  assert.equal(p.reasons.length, 1);
  assert.match(p.reasons[0], /income tax deduction limit/);
  assert.deepEqual(p.entries, []);
});

test("a January membership with import treatment points to VAT, not the year-end rule", () => {
  const d = example();
  d.expense.date = d.payments[0].date = "2026-01-21";
  const item = d.expense.items[0];
  item.category = "membership";
  item.vat = "import";
  let p = expensePreview(d);
  assert.equal(p.reasons.length, 1);
  assert.match(p.reasons[0], /reason for no VAT/);
  assert.deepEqual(p.entries, []);
  assert.throws(() => writeData(start(), "/api/bank", save(d)));
  item.input = 5000;
  item.vat = "foreign";
  item.foreignRate = 2000;
  p = expensePreview(d);
  assert.equal(p.reasons.length, 1);
  assert.match(p.reasons[0], /foreign VAT/);
  item.vat = "exempt";
  assert.deepEqual(expensePreview(d).reasons, []);
  item.vat = "standard";
  assert.ok(expensePreview(d).reasons.includes("Check partial input VAT entitlement."));
  d.expense.status = "SMALL_BUSINESS";
  assert.deepEqual(expensePreview(d).reasons, []);
  assert.equal(item.input, 5000);
});

test("home office rent preserves the gross payment and posts only the entered share", () => {
  const d = example();
  d.expense.external = false;
  d.expense.reference = "";
  const i = d.expense.items[0];
  Object.assign(i, { amount: 10000, inclusive: false });
  Object.assign(i, categoryChange(i, "homeRent", d.expense.status));
  assert.equal(i.amount, 11900);
  assert.equal(i.vat, "exempt");
  assert.equal(i.business, 10000);
  assert.equal(expensePreview(d).items[0].deductible, i.amount);
  i.business = 0;
  assert.ok(expensePreview(d).reasons.includes("Enter the business-use percentage of your rent."));
  i.business = 1250;
  d.payments = [payment(5950), payment(5950)];
  const saved = writeData(start(), "/api/bank", save(d)).backup;
  const stored = parseWorkspaceBackup(saved).ledger!;
  assert.equal(stored.expenses[0].confirmed, true);
  const preview = expensePreview(draftOf(stored, stored.expenses[0]));
  assert.deepEqual(preview.reasons, []);
  assert.equal(preview.paid, 11900);
  assert.equal(preview.items[0].private, 10412);
  assert.deepEqual(preview.entries.map(({ form, line, field, amount }) => [form, line, field, amount]),
    [["EÜR", 66, 172, 744], ["EÜR", 66, 172, 744]]);
  assert.deepEqual(categoryChange(i, "homeRent", d.expense.status), {});
  assert.equal(categoryChange(i, "rent", d.expense.status).vat, "pending");
  i.vat = "standard";
  assert.throws(() => writeData(start(), "/api/bank", save(d)));
});

test("VAT suggestions follow the monthly checks and leave conflicting items for review", () => {
  const d = example();
  const e = d.expense;
  e.date = "2026-03-16";
  e.serviceDate = "2026-01-31";
  e.received = "2026-04-04";
  const item = e.items[0];
  assert.equal(suggestedExpenseVatDate(e), e.received);
  e.serviceDate = "2026-05-01";
  assert.equal(suggestedExpenseVatDate(e), e.serviceDate);
  e.serviceDate = "2026-01-31";
  e.received = null;
  assert.equal(suggestedExpenseVatDate(e), null);
  e.received = "2026-04-04";
  item.vat = "eu";
  assert.equal(suggestedExpenseVatDate(e), "2026-01-31");
  item.vat = "outside";
  assert.equal(suggestedExpenseVatDate(e), "2026-02-28");
  item.vat = "domestic";
  e.date = "2026-02-15";
  assert.equal(suggestedExpenseVatDate(e), e.date);
  e.items.push({ ...newItem(1190), vat: "standard", category: "office" });
  assert.equal(suggestedExpenseVatDate(e), null);
  e.items.pop();
  item.vat = "exempt";
  assert.equal(suggestedExpenseVatDate(e), null);
  assert.equal(e.vatDate, "2026-04-04");
});

test("only input VAT and reverse charge activate expense VAT dates", () => {
  const d = example();
  const e = d.expense;
  e.vatDate = "2025-12-31";
  e.invoiceChecked = false;
  e.items[0].vat = "exempt";
  assert.deepEqual(expensePreview(d).vatDates, []);
  assert.deepEqual(expensePreview(d).reasons, []);
  e.items.push({ ...newItem(1190), vat: "standard", category: "office" });
  e.total += 1190;
  assert.ok(expensePreview(d).reasons.includes("No verified rules for this tax year."));
  e.items[1].input = 0;
  assert.deepEqual(expensePreview(d).vatDates, []);
  e.items[1].vat = "eu";
  assert.deepEqual(expensePreview(d).vatDates, [e.serviceDate, e.received, e.vatDate]);
});

test("monthly rent uses both inclusive year-end cutoffs for the due date and the payment", () => {
  const item = { ...newItem(100000), category: "homeRent", vat: "exempt" } as const;
  for (const [paid, period, due, year] of [
    ["2026-01-01", "2026-01", "2026-01-03", 2026],
    ["2026-01-10", "2025-12", "2025-12-22", 2025],
    ["2026-01-10", "2025-12", "2025-12-21", 2026],
    ["2026-01-11", "2025-12", "2026-01-10", 2026],
    ["2026-12-22", "2027-01", "2027-01-10", 2027],
    ["2026-12-21", "2027-01", "2027-01-10", 2026],
    ["2026-12-22", "2027-01", "2027-01-11", 2026],
    ["2026-01-01", "2025-12", "2026-12-31", 2026],
    ["2026-01-01", "2024-12", "2026-01-01", 2026],
  ] as const) {
    assert.equal(rentEuerYear({ ...item, rentPeriod: period, rentDueDate: due }, paid), year);
  }
  assert.equal(rentEuerYear(item, "2026-01-01"), null);
});

test("year-end rent review persists through confirmation, editing and backup restore", () => {
  const d = example();
  const i = d.expense.items[0];
  Object.assign(i, { category: "homeRent", vat: "exempt", business: 5000 });
  d.expense.date = "2026-01-01";
  d.expense.external = false;
  d.expense.reference = "";
  d.payments[0].date = d.expense.date;
  const needsRent = "Enter the rent period and due date to determine the EÜR year.";
  assert.deepEqual(expensePreview(d).reasons, [needsRent]);
  i.rentPeriod = "2026-01";
  assert.deepEqual(expensePreview(d).reasons, [needsRent]);
  i.rentDueDate = "2026-01-03";
  const saved = parseWorkspaceBackup(writeData(start(), "/api/bank", save(d)).backup);
  const reopened = draftOf(saved.ledger!, saved.ledger!.expenses[0]);
  assert.equal(reopened.expense.confirmed, true);
  assert.equal(reopened.expense.items[0].rentPeriod, "2026-01");
  assert.equal(reopened.expense.items[0].rentDueDate, "2026-01-03");
  assert.deepEqual(expensePreview(reopened).entries.map((x) => [x.field, x.amount]), [[172, 5950]]);
  const edited = structuredClone(reopened);
  edited.expense.items[0].rentPeriod = "2025-12";
  const pending = writeData(saved, "/api/bank", { ...save(edited, saved.ledger!.revision), confirm: "keep" }).backup;
  assert.equal(pending.ledger!.expenses[0].confirmed, false);
  assert.ok(summary(finance(pending), "").pending.find((x) => x.id === d.expense.id)?.years.includes(2025));
  const confirmed = writeData(pending, "/api/bank", save(edited, pending.ledger!.revision)).backup;
  assert.equal(confirmed.ledger!.expenses[0].confirmed, true);
  assert.ok(taxOverview(finance(confirmed), "").years.includes(2025));
  assert.deepEqual(summary(finance(confirmed), "").fields, []);
  // Separate instalments of the same rent can fall in different EÜR years.
  i.rentPeriod = "2026-12";
  i.rentDueDate = "2027-01-04";
  d.payments = ["2027-01-10", "2027-01-11"].map((date) => ({ ...payment(5950), date }));
  d.expense.date = "2026-12-30";
  const split = expensePreview(d);
  assert.deepEqual(split.reasons, []);
  assert.deepEqual(split.rentYears, [2026, 2027]);
  assert.deepEqual(split.entries.map((x) => [x.field, x.date, x.amount]), [[172, "2027-01-10", 2975]]);
  d.payments[1].date = "2026-12-20";
  assert.deepEqual(expensePreview(d).reasons, []);
  assert.equal(expensePreview(d).entries.reduce((sum, x) => sum + x.amount, 0), 5950);
  assert.equal(d.payments[0].date, "2027-01-10");
  d.expense.items.push({ ...newItem(100), category: "office", vat: "exempt" });
  assert.ok(expensePreview(d).reasons.includes("Review the year-end allocation for recurring payments."));
});

test("only rent-only expenses can omit proof, and optional evidence remains visible", () => {
  const d = example();
  d.expense.external = false;
  d.expense.reference = "";
  const rent = { ...newItem(5950), category: "homeRent", vat: "exempt" } as const;
  d.expense.items = [rent, { ...rent, id: uuid() }];
  assert.equal(evidence(d.expense), "Receipt optional");
  assert.deepEqual(expensePreview(d).reasons, []);
  d.expense.items[1].category = "rent";
  assert.ok(expensePreview(d).reasons.includes("Missing evidence"));
  d.expense.items[1].category = "homeRent";
  d.expense.external = true;
  d.expense.reference = "Lease";
  assert.equal(evidence(d.expense), "Evidence stored externally");
  d.expense.documents = [uuid()];
  assert.equal(evidence(d.expense), "Receipt uploaded");
});

test("unpaid VAT reporting, partial cash timing and reverse charge", () => {
  const d = example();
  d.payments = [];
  assert.deepEqual(
    expensePreview(d).entries.map((x) => x.field),
    [66, 320],
  );
  d.payments = [payment(5950)];
  assert.equal(
    expensePreview(d).entries.find((x) => x.field === 229)?.amount,
    5000,
  );
  d.expense.items[0].vat = "eu";
  d.expense.vatDate = day;
  assert.deepEqual(
    expensePreview(d).entries.map((x) => x.field),
    [46, 846, 47, 847, 67, 467, 229],
  );
  d.expense.status = "SMALL_BUSINESS";
  assert.deepEqual(
    expensePreview(d).entries.map((x) => x.field),
    [46, 846, 47, 847, 229],
  );
  d.expense.date = "2027-01-01";
  assert.equal(expensePreview(d).entries.length, 0);
});
test("asset thresholds, residual values and acquisition month", () => {
  const e = example().expense,
    i = e.items[0];
  i.category = "furniture";
  i.amount = 95200;
  assert.ok(assetOptions(i, e)?.gwg);
  i.amount = 95201;
  assert.equal(assetOptions(i, e)?.gwg, false);
  const a = {
    id: uuid(),
    itemId: i.id,
    method: "linear" as const,
    date: "2026-07-12",
    name: "Desk",
    years: 3,
    standalone: true,
  };
  const rows = assetSchedule(a, 60001);
  assert.equal(rows[0].amount, 10000);
  assert.equal(rows.at(-1)?.remaining, 0);
  assert.equal(
    rows.reduce((s, x) => s + x.amount, 0),
    60001,
  );
  assert.equal(assetSchedule({ ...a, method: "it" }, 60001)[0].amount, 60001);
});
test("retrospective links, preserved confirmation and immutable import", () => {
  const original = start(),
    id = original.transactions![0].id;
  const d = example();
  const saved = writeData(original, "/api/bank", save(d)).backup;
  d.payments[0].links = [
    {
      id: uuid(),
      paymentId: d.payments[0].id,
      bankId: id,
      amount: 11900,
      bankAmount: 11900,
      rate: "1",
    },
  ];
  d.expense.notes = "extra";
  const linked = writeData(saved, "/api/bank", {
    ...save(d, 2),
    confirm: "keep",
  }).backup;
  const b = linked.ledger!,
    expense = b.expenses[0];
  assert.ok(expense.confirmed);
  assert.deepEqual(linked.transactions, original.transactions);
  assert.equal(
    progress(draftOf(b, expense).payments, expense.total).paid,
    11900,
  );
  assert.equal(bankBalances(b).get(id), 11900);
  assert.throws(() => writeData(linked, "/api/bank", save(d, 2)));
  const other = example();
  other.payments = [payment(11900, id)];
  assert.throws(() => writeData(linked, "/api/bank", save(other, 3)));
  d.expense.items[0].business = 2000;
  assert.equal(
    writeData(linked, "/api/bank", { ...save(d, 3), confirm: "keep" }).backup
      .ledger!.expenses[0].confirmed,
    false,
  );
  assert.deepEqual(
    parseWorkspaceBackup(JSON.parse(JSON.stringify(linked))),
    linked,
  );
});
test("pre-release bank import upgrade preserves time, invoices and relationships", () => {
  const base = exampleBackup();
  for (const version of [3, 4]) {
    const x = parseWorkspaceBackup({
      ...base,
      version,
      transactions: [
        {
          ...row,
          id: uuid(),
          version: 1,
          category: "expense",
          vatMinor: 1900,
          posting: { code: "4930" },
        },
      ],
    });
    assert.equal(x.version, 6);
    assert.deepEqual(x.entries, base.entries);
    assert.deepEqual(x.projects, base.projects);
    assert.deepEqual(x.clients, base.clients);
    assert.deepEqual(x.invoices, base.invoices);
    assert.equal("posting" in x.transactions![0], false);
    assert.deepEqual(JSON.parse(x.ledger!.history[0].before), {
      category: "expense",
      vatMinor: 1900,
      posting: { code: "4930" },
    });
    assert.equal(x.ledger!.history[0].record, x.transactions![0].id);
    assert.deepEqual(summary(finance(x), "").fields, []);
  }
});
test("foreign currency settlement and explicit BMF direction", () => {
  assert.deepEqual(settlement(100000, "GBP", "EUR", "1.17", 500, "GBP"), {
    before: 117000,
    fee: 585,
    net: 116415,
  });
  assert.equal(
    settlement(100000, "GBP", "EUR", "1.17", 585, "EUR").net,
    116415,
  );
  const rates = readBmf(
    "Umsatzsteuer-Umrechnungskurse 2026\nLand;Währung;Januar;Februar;März;April;Mai;Juni;Juli;August;September;Oktober;November;Dezember\nGroßbritannien;1 Euro;0,86828 GBP;",
  );
  assert.equal(
    convert(86828, "GBP", "EUR", rates["2026-01-GBP"], true),
    100000,
  );
  assert.equal(rates["2026-02-GBP"], undefined);
  assert.equal(convert(1000, "JPY", "EUR", "0.006"), 600);
});

test("a debit can pay two expenses plus a personal remainder, across separate saves", () => {
  const first = start(),
    id = first.transactions![0].id;
  const single = (amount: number) => {
    const d = example();
    d.expense.total = amount;
    d.expense.items[0].amount = amount;
    d.payments = [payment(amount, id)];
    return d;
  };
  const a = writeData(first, "/api/bank", save(single(5000))).backup;
  const b = writeData(a, "/api/bank", save(single(6000), 2)).backup;
  const personal = {
    action: "classify",
    revision: 3,
    bankId: id,
    entry: {
      id: uuid(),
      kind: "personal",
      status: "REGULAR",
      bankId: id,
      amount: 900,
      reference: "",
      vatDate: null,
      vatMinor: null,
      confirmed: true,
    },
  };
  const c = writeData(b, "/api/bank", personal).backup;
  assert.equal(bankBalances(c.ledger!).get(id), 11900);
  assert.equal(
    summary(finance(c), "").fields.find((f) => f.field === 122)?.amount,
    900,
  );
  assert.throws(() => writeData(c, "/api/bank", save(single(1), 4)));
  assert.throws(() =>
    writeData(b, "/api/bank", {
      ...personal,
      entry: { ...personal.entry, amount: 901 },
    }),
  );
  const d = single(3000);
  d.payments = [{ ...payment(3000), method: "cash" }];
  const cash = writeData(c, "/api/bank", save(d, 4)).backup.ledger!;
  assert.equal(bankBalances(cash).get(id), 11900);
  assert.equal(progress(d.payments, d.expense.total).open, 0);
});

test("editing a saved split releases only its own links and shows the one-cent excess before saving", () => {
  const first = writeData(exampleBackup(), "/api/bank", {
    action: "import",
    rows: [{ ...row, amountMinor: -9520 }],
    expectedIndices: [0],
  }).backup;
  const id = first.transactions![0].id;
  const part = (amount: number) => {
    const d = example();
    d.expense.total = d.expense.items[0].amount = amount;
    d.payments = [payment(amount, id)];
    return d;
  };
  const a = writeData(first, "/api/bank", save(part(7140))).backup;
  const b = writeData(a, "/api/bank", save(part(2380), 2)).backup;
  const data = finance(b);
  const draft = structuredClone(draftOf(data.ledger, data.ledger.expenses[0]));
  const [p] = draft.payments,
    [link] = p.links;
  const check = () => expenseAllocations(data, draft);
  assert.equal(check().invalid, false);
  link.amount = link.bankAmount = 7141;
  assert.equal(check().balance(data.rows[0]), -1);
  assert.deepEqual(check().linkIssues.get(link.id), {
    kind: "limit",
    maximum: 7140,
    excess: 1,
    currency: "EUR",
  });
  for (const confirm of ["review", "confirm", "keep"]) {
    assert.throws(() =>
      writeData(b, "/api/bank", { ...save(draft, 3), confirm }),
    );
  }
  assert.equal(bankBalances(data.ledger).get(id), 9520);
  // The bank side alone can be over-allocated, even if the payment permits it.
  p.amount = draft.expense.total = 8000;
  assert.equal(check().linkIssues.get(link.id)?.kind, "limit");
  link.amount = link.bankAmount = 7140;
  draft.expense.total = 7999;
  assert.deepEqual(check().paymentIssues.get(p.id), {
    kind: "limit",
    maximum: 7999,
    excess: 1,
    currency: "EUR",
  });
  draft.expense.total = 8000;
  draft.expense.external = false;
  assert.equal(check().invalid, false);
});

test("one payment cannot be over-allocated across debits or saved with a mismatched conversion", () => {
  const data = finance(start());
  const other = { ...data.rows[0], id: uuid(), externalId: "Second debit" };
  data.rows.push(other);
  const d = example();
  const p = payment(11900, data.rows[0].id);
  d.payments = [p];
  const [a] = p.links;
  a.amount = a.bankAmount = 6000;
  const b = {
    ...a,
    id: uuid(),
    bankId: other.id,
    amount: 5901,
    bankAmount: 5901,
  };
  p.links.push(b);
  const check = () => expenseAllocations(data, d);
  assert.deepEqual(check().linkIssues.get(b.id), {
    kind: "limit",
    maximum: 5900,
    excess: 1,
    currency: "EUR",
  });
  b.amount = b.bankAmount = 5900;
  assert.equal(check().invalid, false);
  other.currencyCode = "GBP";
  b.rate = "0.8";
  assert.deepEqual(check().linkIssues.get(b.id), {
    kind: "conversion",
    expected: 4720,
    currency: "GBP",
  });
  b.bankAmount = 4720;
  assert.equal(check().invalid, false);
  b.rate = "";
  assert.equal(check().linkIssues.get(b.id)?.kind, "rate");
  b.bankAmount = 0;
  assert.equal(check().linkIssues.get(b.id)?.kind, "positive");
});
test("multiple partial payments and unlinking never duplicate cash expenses", () => {
  const start = writeData(exampleBackup(), "/api/bank", {
    action: "import",
    rows: [
      { ...row, amountMinor: -3000 },
      { ...row, externalId: "B", amountMinor: -8900 },
    ],
    expectedIndices: [0, 1],
  }).backup;
  const d = example();
  d.payments = [payment(3000, start.transactions![0].id)];
  assert.equal(progress(d.payments, 11900).status, "Partially paid");
  const a = writeData(start, "/api/bank", save(d)).backup;
  d.payments.push(payment(8900, start.transactions![1].id));
  const b = writeData(a, "/api/bank", save(d, 2)).backup;
  assert.equal(
    summary(finance(b), "").fields.find((f) => f.field === 229)?.amount,
    10000,
  );
  d.payments[0].links = [];
  const c = writeData(b, "/api/bank", {
    ...save(d, 3),
    confirm: "keep",
  }).backup;
  assert.equal(progress(d.payments, 11900).open, 3000);
  assert.equal(
    summary(finance(c), "").fields.find((f) => f.field === 229)?.amount,
    10000,
  );
  const bad = structuredClone(c);
  bad.ledger!.allocations[0].amount++;
  assert.throws(() => parseWorkspaceBackup(bad));
});

test("domestic Kleinunternehmer cash receipts follow the separate 2026 field", () => {
  const entry = {
    amount: 11900,
    kind: "small" as const,
    reference: "K-1",
    vatMinor: null,
    vatDate: null,
  };
  const credit = { ...row, amountMinor: 11900 };
  assert.deepEqual(directPreview(entry, credit, "SMALL_BUSINESS").entries, [
    { form: "EÜR", line: 12, field: 111, date: day, amount: 11900 },
  ]);
  assert.equal(directPreview(entry, credit, "REGULAR").entries.length, 0);
  assert.equal(
    directPreview(entry, { ...credit, date: "2027-03-01" }, "SMALL_BUSINESS")
      .entries.length,
    0,
  );
});
test("asset alternatives and revalidation on changes to amount, date and business use", () => {
  const d = example(),
    i = d.expense.items[0];
  i.category = "furniture";
  const a = {
    id: uuid(),
    itemId: i.id,
    method: "gwg" as const,
    date: day,
    name: "Office furniture",
    years: 13,
    standalone: true,
  };
  d.assets = [a];
  assert.equal(
    expensePreview(d).entries.find((f) => f.line === 37)?.amount,
    10000,
  );
  i.amount = d.expense.total = 100000;
  assert.equal(expensePreview(d).entries.length, 0);
  d.assets = [{ ...a, method: "linear", years: 3 }];
  assert.equal(expensePreview(d).entries.length, 0);
  d.assets[0].basis = "Documented useful life";
  assert.equal(
    expensePreview(d).entries.find((f) => f.line === 34)?.amount,
    23343,
  );
  i.business = 7000;
  assert.equal(expensePreview(d).entries.length, 0);
  assert.deepEqual(
    assetSchedule({ ...a, method: "linear", years: 0 }, 12000),
    [],
  );
});
test("foreign-currency expense retains both tax valuations and actual payment rate", () => {
  const d = example();
  const data = start();
  const id = data.transactions![0].id;
  const e = d.expense;
  e.currency = "GBP";
  e.total = e.items[0].amount = 10000;
  e.valuations = [
    {
      purpose: "income",
      date: day,
      currency: "GBP",
      rate: "1.2",
      direction: "eurPerUnit",
      source: "Fictional evidence",
    },
    {
      purpose: "vat",
      date: day,
      currency: "GBP",
      rate: "0.851",
      direction: "unitsPerEur",
      source: "Fictional evidence",
    },
  ];
  d.payments = [{ ...payment(10000, id), currency: "GBP" }];
  const p = d.payments[0];
  p.links = [
    {
      id: uuid(),
      paymentId: p.id,
      bankId: id,
      amount: 10000,
      bankAmount: 11900,
      rate: "1.19",
    },
  ];
  const saved = writeData(data, "/api/bank", {
    ...save(d),
    confirm: "review",
  }).backup;
  assert.equal(bankBalances(saved.ledger!).get(id), 11900);
  assert.deepEqual(saved.ledger!.expenses[0].valuations, e.valuations);
  assert.equal(summary(finance(saved), "").fields.length, 0);
  p.links[0].rate = "1.2";
  assert.throws(() =>
    writeData(data, "/api/bank", { ...save(d), confirm: "review" }),
  );
});
test("missing evidence blocks bulk confirmation, and partial input entitlement remains under review", () => {
  const data = start(),
    d = example();
  d.expense.external = false;
  const saved = writeData(data, "/api/bank", {
    ...save(d),
    confirm: "review",
  }).backup;
  assert.throws(() =>
    writeData(saved, "/api/bank", {
      action: "confirm",
      revision: 2,
      ids: [d.expense.id],
    }),
  );
  d.expense.external = true;
  d.expense.items[0].input = 5000;
  const preview = expensePreview(d);
  assert.equal(preview.items[0].input, 950);
  assert.deepEqual(preview.entries, []);
});

test("foreign VAT and unsupported treatments stay outside German input tax", () => {
  const d = example();
  const item = d.expense.items[0];
  item.vat = "foreign";
  item.foreignRate = 2000;
  item.amount = d.expense.total = 12000;
  let p = expensePreview(d);
  assert.equal(p.items[0].vat, 2000);
  assert.equal(p.items[0].input, 0);
  assert.equal(p.items[0].cost, 12000);
  assert.deepEqual(p.entries, []);
  for (const vat of ["private", "exempt", "small"] as const) {
    item.vat = vat;
    p = expensePreview(d);
    assert.equal(p.total.vat, 0);
    assert.equal(
      p.entries.some((e) => e.form !== "EÜR"),
      false,
    );
  }
  item.vat = "domestic";
  assert.deepEqual(expensePreview(d).entries, []);
});
test("non-EU reverse charge separates both VAT legs and requires the statutory reporting month", () => {
  const d = example();
  d.expense.items[0].vat = "outside";
  assert.ok(
    expensePreview(d).reasons.includes("Check the VAT reporting period."),
  );
  d.expense.vatDate = day;
  const p = expensePreview(d);
  assert.deepEqual(
    p.entries.filter((v) => v.form === "UStVA").map((v) => [v.field, v.amount]),
    [
      [84, 11900],
      [85, 2261],
      [67, 2261],
    ],
  );
  assert.deepEqual(
    p.entries.filter((v) => v.form === "USt 2 A").map((v) => v.field),
    [877, 878, 467],
  );
  assert.equal(
    p.entries.some((e) => e.line === 58),
    false,
  );
});
test("selected expenses confirm atomically and preserve the original transactions", () => {
  const a = example(),
    b = example();
  b.expense.supplier = "Another supplier";
  const first = writeData(start(), "/api/bank", {
    ...save(a),
    confirm: "review",
  }).backup;
  const second = writeData(first, "/api/bank", {
    ...save(b, 2),
    confirm: "review",
  }).backup;
  const req = {
    action: "confirm",
    revision: 3,
    ids: [a.expense.id, b.expense.id],
  };
  assert.throws(() =>
    writeData(second, "/api/bank", { ...req, ids: [...req.ids, uuid()] }),
  );
  assert.ok(second.ledger!.expenses.every((e) => !e.confirmed));
  const saved = writeData(second, "/api/bank", req).backup;
  assert.ok(saved.ledger!.expenses.every((e) => e.confirmed));
  const repeated = writeData(second, "/api/bank", {
    ...req,
    ids: [b.expense.id, a.expense.id, b.expense.id],
  }).backup.ledger!;
  assert.deepEqual(repeated.expenses, saved.ledger!.expenses);
  assert.deepEqual(
    repeated.history.map((h) => [h.action, h.record, h.revision]),
    [["confirmed", b.expense.id, 4], ["confirmed", a.expense.id, 4]],
  );
  assert.equal(
    summary(finance(saved), "").fields.find((f) => f.field === 66)?.amount,
    3800,
  );
  assert.deepEqual(saved.transactions, second.transactions);
});

test("each 9.99 instalment of 19.98 reconciles and VAT still follows receipt", () => {
  const d = example();
  d.expense.total = d.expense.items[0].amount = 1998;
  const first = payment(999);
  const last = { ...payment(999), date: "2026-04-15" };
  d.payments = [first];
  const cash = () =>
    expensePreview(d)
      .entries.filter((x) => x.form === "EÜR")
      .map((x) => [x.date, x.field, x.amount]);
  assert.deepEqual(cash(), [
    [day, 229, 840],
    [day, 185, 159],
  ]);
  d.payments = [last, first];
  assert.deepEqual(cash(), [
    [day, 229, 840],
    [day, 185, 159],
    [last.date, 229, 839],
    [last.date, 185, 160],
  ]);
  assert.deepEqual(
    expensePreview(d)
      .entries.filter((x) => x.form === "UStVA")
      .map((x) => [x.date, x.amount]),
    [["2026-04-04", 319]],
  );
});

test("every cent is assigned once across mixed rates, business shares, assets and reverse charge", () => {
  const items = (
    [
      { ...newItem(1998), vat: "standard", business: 7761 },
      { ...newItem(1071), vat: "reduced", business: 3333, deduction: 5000 },
      { ...newItem(287), vat: "eu" },
      { ...newItem(3), vat: "standard", business: 1000 },
      { ...newItem(127), vat: "standard", category: "computer" },
    ] as const
  ).map((i) => impact(i, "REGULAR"));
  const total = items.reduce((a, b) => a + b.gross, 0);
  let prev = cumulativeShares(items, 0);
  for (let n = 1; n <= total; n++) {
    const current = cumulativeShares(items, n);
    let delta = 0;
    current.forEach((v, k) => {
      for (const field of [
        "deductible",
        "private",
        "disallowed",
        "input",
      ] as const) {
        const diff = v[field] - prev[k][field];
        assert.ok(diff === 0 || diff === 1);
        delta += diff;
      }
    });
    assert.equal(delta, 1);
    prev = current;
  }
  assert.deepEqual(
    prev,
    items.map(
      ({ deductible, private: personal, disallowed, input, reverse }) => ({
        deductible,
        private: personal,
        disallowed,
        input: reverse ? 0 : input,
      }),
    ),
  );
});

test("100,000 cumulative positions across mixed purchases conserve every cent without decreasing a component", () => {
  // Seed the generator so a failing basket is repeatable.
  let seed = 20261220;
  const random = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * limit);
  };
  const treatments = ["standard", "reduced", "exempt", "eu"] as const;
  const base = newItem(0);
  for (let basket = 0; basket < 10000; basket++) {
    const items = Array.from({ length: 1 + random(7) }, () =>
      impact(
        {
          ...base,
          amount: 10 + random(100000),
          inclusive: !!random(2),
          vat: treatments[random(treatments.length)],
          business: random(10001),
          deduction: random(10001),
          input: random(10001),
        },
        "REGULAR",
      ),
    );
    const gross = items.reduce((n, item) => n + item.gross, 0);
    let previous = cumulativeShares(items, 0);
    for (let step = 1; step <= 10; step++) {
      const paid = Math.floor((step * gross) / 10);
      const current = cumulativeShares(items, paid);
      let sum = 0;
      current.forEach((share, i) => {
        for (const component of [
          "deductible",
          "input",
          "disallowed",
          "private",
        ] as const) {
          assert.ok(share[component] >= previous[i][component]);
          sum += share[component];
        }
      });
      assert.equal(sum, paid);
      previous = current;
    }
  }
});

test("old split and premises confirmations stay readable but need review before using revised fields", () => {
  for (const category of ["office", "utilities"] as const) {
    const d = example();
    d.expense.items[0].category = category;
    if (category === "office") d.payments = [payment(5950)];
    const saved = writeData(start(), "/api/bank", save(d)).backup;
    saved.ledger!.expenses[0].rule = "DE-2026.1";
    const old = parseWorkspaceBackup(saved);
    const review = summary(finance(old), "");
    assert.deepEqual(review.fields, []);
    assert.equal(
      review.pending[0].reasons[0],
      "Calculation rules changed. Review and confirm again.",
    );
    const confirmed = writeData(old, "/api/bank", {
      action: "confirm",
      revision: 2,
      ids: [d.expense.id],
    }).backup;
    const result = summary(finance(confirmed), "");
    const field = result.fields.find(
      (f) => f.line === (category === "office" ? 52 : 42),
    )!;
    assert.equal(field.field, category === "office" ? 229 : 151);
    assert.equal(field.contributions[0].id, d.expense.id);
    assert.equal(result.fields.find((f) => f.field === 66)?.line, 38);
    assert.equal(result.fields.find((f) => f.field === 320)?.line, 85);
    assert.equal(old.ledger!.expenses[0].rule, "DE-2026.1");
  }
});

test("personal undo restores the exact former split and rejects stale reuse", () => {
  const initial = start(),
    bankId = initial.transactions![0].id;
  const classify = (amount: number, revision: number) => ({
    action: "classify",
    bankId,
    revision,
    entry: {
      bankId,
      id: uuid(),
      kind: "personal",
      amount,
      reference: "personal",
      status: "REGULAR",
      vatDate: null,
      vatMinor: null,
      confirmed: false,
    },
  });
  const first = writeData(initial, "/api/bank", classify(100, 1)).backup;
  const next = writeData(first, "/api/bank", classify(11900, 2));
  const { undo } = next.result as { undo: unknown };
  const restored = writeData(next.backup, "/api/bank", undo).backup;
  assert.deepEqual(
    restored.ledger!.classifications,
    first.ledger!.classifications,
  );
  assert.deepEqual(summary(finance(restored), "").fields, []);
  assert.throws(() => writeData(restored, "/api/bank", undo));
});

test("Wolkenpost split keeps each bill, releases only the selected share and undoes both choices", () => {
  const b = writeData(exampleBackup(), "/api/bank", {
    action: "import",
    rows: [{ ...row, amountMinor: -9520 }],
    expectedIndices: [0],
  }).backup;
  const bankId = b.transactions![0].id;
  function purchase(category: "hosting" | "domain", amount: number) {
    const d = example();
    d.expense.supplier = "Wolkenpost";
    d.expense.total = amount;
    Object.assign(d.expense.items[0], { category, amount });
    d.payments = [payment(amount, bankId)];
    return d;
  }
  const hosting = purchase("hosting", 7140),
    domain = purchase("domain", 2380);
  const first = writeData(b, "/api/bank", save(hosting, 1)).backup;
  const second = writeData(first, "/api/bank", save(domain, 2));
  const split = second.backup;
  const gross = (b: typeof split) =>
    summary(finance(b), "")
      .fields.filter((f) => f.form === "EÜR")
      .reduce((n, f) => n + f.amount, 0);
  assert.equal(gross(split), 9520);
  const undoCreation = writeData(
    split,
    "/api/bank",
    (second.result as { undo: unknown }).undo,
  ).backup;
  assert.equal(undoCreation.ledger!.expenses.length, 2);
  assert.equal(gross(undoCreation), 7140);
  for (const choice of ["keep", "remove"]) {
    const { backup, result } = writeData(split, "/api/bank", {
      action: "unlink",
      bankId,
      matchId: domain.payments[0].links[0].id,
      payment: choice,
      revision: 3,
    });
    const l = backup.ledger!;
    assert.equal(bankBalances(l).get(bankId), 7140);
    assert.deepEqual(
      draftOf(l, l.expenses[0]),
      draftOf(split.ledger!, split.ledger!.expenses[0]),
    );
    const d = draftOf(l, l.expenses[1]);
    assert.equal(d.expense.confirmed, choice === "keep");
    const state = progress(d.payments, d.expense.total);
    assert.equal(state.paid, choice === "keep" ? 2380 : 0);
    assert.equal(state.open, state.paid);
    assert.equal(state.status, choice === "keep" ? "Paid" : "Unpaid");
    assert.equal(gross(backup), choice === "keep" ? 9520 : 7140);
    if (choice === "keep")
      assert.deepEqual(d.payments, [{ ...domain.payments[0], links: [] }]);
    const undo = (result as { undo: unknown }).undo;
    const restored = writeData(backup, "/api/bank", undo).backup;
    for (const k of ["expenses", "matches", "payments", "allocations"] as const)
      assert.deepEqual(restored.ledger![k], split.ledger![k]);
    assert.equal(gross(restored), 9520);
    assert.throws(
      () => writeData(structuredClone(backup), "/api/bank", undo),
      /Undo is unavailable/,
    );
    const edited = structuredClone(d);
    edited.expense.notes = "Newer edit";
    const newer = writeData(backup, "/api/bank", {
      ...save(edited, l.revision),
      confirm: "keep",
    }).backup;
    assert.throws(
      () => writeData(newer, "/api/bank", undo),
      /Undo is unavailable/,
    );
    assert.equal(newer.ledger!.expenses[1].notes, "Newer edit");
  }
});

test("only the creating bank match can delete its expense; undo restores the exact allocation", () => {
  const b = start();
  const bankId = b.transactions![0].id;
  const d = example();
  d.payments = [payment(11900, bankId)];
  const created = bankWrite(b, { ...save(d), bankId }).backup;
  const restored = parseWorkspaceBackup(structuredClone(created));
  const match = restored.ledger!.matches[0];
  assert.equal(match.created, "expense");
  const undo = { action: "unlink", bankId, matchId: match.id, revision: 2, payment: "deleteExpense" };
  const deleted = bankWrite(restored, undo);
  assert.deepEqual(deleted.backup.transactions, b.transactions);
  for (const key of ["expenses", "matches", "payments", "allocations"] as const)
    assert.equal(deleted.backup.ledger![key].length, 0);
  assert.deepEqual(bankWrite(deleted.backup, deleted.result.undo!).backup.ledger!.matches, [match]);
  assert.throws(() => bankWrite(deleted.backup, undo));

  // An old link has no reliable evidence of origin.
  const legacy = structuredClone(restored);
  delete legacy.ledger!.matches[0].created;
  assert.throws(() => bankWrite(legacy, undo));
  const legacyResult = bankWrite(legacy, { ...undo, payment: "undoMatch" }).backup.ledger!;
  assert.equal(legacyResult.expenses.length, 1);
  assert.equal(legacyResult.payments.length, 1);

  const revised = draftOf(restored.ledger!, restored.ledger!.expenses[0]);
  revised.expense.total += 2500;
  revised.expense.items[0].amount += 2500;
  revised.payments.push(payment(2500));
  const shared = bankWrite(restored, { ...save(revised, 2), confirm: "review" }).backup;
  assert.equal(shared.ledger!.matches[0].created, "expense");
  assert.throws(() => bankWrite(shared, { ...undo, revision: 3 }));
  const kept = bankWrite(shared, { ...undo, revision: 3, payment: "undoMatch" }).backup.ledger!;
  assert.deepEqual(kept.payments.map((p) => p.amount), [2500]);
  assert.equal(kept.expenses.length, 1);
});

test("moving a payment preserves its allocation but the new bank row cannot delete the bill", () => {
  const imported = bankWrite(exampleBackup(), {
    action: "import",
    rows: [row, { ...row, externalId: "B" }],
    expectedIndices: [0, 1],
  }).backup;
  const [first, second] = imported.transactions!;
  const draft = example();
  draft.payments = [payment(11900, first.id)];
  const created = bankWrite(imported, { ...save(draft), bankId: first.id }).backup;
  const before = created.ledger!;
  const original = draftOf(before, before.expenses[0]);
  assert.equal(original.payments[0].links[0].created, "expense");

  const edit = structuredClone(original);
  edit.payments[0].links[0].bankId = second.id;
  const { backup, result } = bankWrite(created, {
    ...save(edit, before.revision), bankId: second.id, confirm: "keep",
  });
  const after = backup.ledger!;
  assert.deepEqual(after.allocations, before.allocations);
  assert.deepEqual(after.payments, before.payments);
  assert.deepEqual(JSON.parse(after.history.find((h) => h.action === "edited")!.before), original);
  assert.equal(bankBalances(after).get(second.id), 11900);
  assert.equal(bankBalances(after).has(first.id), false);
  assert.equal(after.matches[0].created, undefined);
  assert.throws(() => bankWrite(backup, {
    action: "unlink", bankId: second.id, matchId: after.matches[0].id,
    payment: "deleteExpense", revision: after.revision,
  }), { status: 409 });
  const undone = bankWrite(backup, result.undo).backup.ledger!;
  assert.deepEqual(undone.matches, before.matches);
  assert.deepEqual(undone.allocations, before.allocations);
});

test("expense continuation follows the selected debit, otherwise statement order", () => {
  const imported = bankWrite(exampleBackup(), {
    action: "import",
    rows: [row, { ...row, amountMinor: -5950, externalId: "B" }],
    expectedIndices: [0, 1],
  }).backup;
  const [first, second] = imported.transactions!;
  const draft = example();
  draft.payments = [payment(5000, second.id), payment(6900, first.id)];
  assert.equal(bankWrite(imported, save(draft)).result.continueBank, first.id);
  const fromSecond = () => bankWrite(imported, { ...save(draft), bankId: second.id });
  assert.equal(fromSecond().result.continueBank, second.id);
  draft.payments = [payment(5950, second.id), payment(5950, first.id)];
  assert.equal(fromSecond().result.continueBank, undefined);
});

test("undoing a match restores an existing bill's previous paid or unpaid status", () => {
  for (const alreadyPaid of [false, true]) {
    const b = start();
    const bankId = b.transactions![0].id;
    const d = example();
    const p = payment(11900, bankId);
    d.payments = alreadyPaid ? [{ ...p, links: [] }] : [];
    const stored = bankWrite(b, { ...save(d), confirm: "review" }).backup;
    p.links[0].created = "expense"; // The editor cannot grant deletion rights.
    const linked = bankWrite(stored, { ...save({ ...d, payments: [p] }, 2), bankId }).backup;
    const m = linked.ledger!.matches[0];
    assert.equal(m.created, alreadyPaid ? undefined : "payment");
    const undo = { action: "unlink", revision: 3, bankId, matchId: m.id };
    assert.throws(() => bankWrite(linked, { ...undo, payment: "deleteExpense" }));
    const result = bankWrite(linked, { ...undo, payment: "undoMatch" }).backup.ledger!;
    assert.equal(result.expenses.length, 1);
    assert.deepEqual(result.payments, stored.ledger!.payments);
    assert.equal(result.matches.length, 0);
    assert.equal(result.expenses[0].confirmed, alreadyPaid);
  }
});

test("editing or deleting an asset purchase removes its asset and Undo restores it", () => {
  const imported = start();
  const bankId = imported.transactions![0].id;
  const draft = example();
  const item = draft.expense.items[0];
  item.category = "furniture";
  draft.assets = [{
    id: uuid(), itemId: item.id, name: "Desk", date: day,
    method: "gwg", years: 13, standalone: true,
  }];
  draft.payments = [payment(11900, bankId)];
  const created = bankWrite(imported, { ...save(draft), bankId });
  const saved = created.backup.ledger!;
  assert.deepEqual(saved.assets, draft.assets);

  const edit = structuredClone(draft);
  edit.expense.items = [{ ...item, id: uuid(), category: "office" }];
  assert.throws(() => bankWrite(created.backup, save(edit, saved.revision)), /Invalid request/);
  assert.deepEqual(saved.assets, draft.assets);
  edit.assets = [];
  const edited = bankWrite(created.backup, save(edit, saved.revision));
  assert.deepEqual(edited.backup.ledger!.assets, []);
  const restored = bankWrite(edited.backup, edited.result.undo).backup;
  assert.deepEqual(restored.ledger!.assets, draft.assets);

  const deleted = bankWrite(restored, {
    action: "deleteExpense", id: draft.expense.id, revision: restored.ledger!.revision,
  });
  assert.deepEqual(deleted.backup.ledger!.assets, []);
  const undone = bankWrite(deleted.backup, deleted.result.undo).backup.ledger!;
  assert.deepEqual(draftOf(undone, undone.expenses[0]), draftOf(saved, saved.expenses[0]));
});

test("deleting an older expense releases its share, preserves the other bill and can be undone", () => {
  const b = start();
  const bankId = b.transactions![0].id;
  function bill(amount: number) {
    const d = example();
    d.expense.total = d.expense.items[0].amount = amount;
    d.payments = [payment(amount, bankId)];
    return d;
  }
  const first = bill(7000);
  const a = bankWrite(b, save(first)).backup;
  const second = bill(4900);
  const both = bankWrite(a, save(second, 2)).backup;
  const req = { action: "deleteExpense", revision: 3, id: first.expense.id };
  const removed = bankWrite(both, req);
  const l = removed.backup.ledger!;
  assert.deepEqual(removed.backup.transactions, both.transactions);
  assert.deepEqual(l.expenses, [both.ledger!.expenses[1]]);
  assert.deepEqual(draftOf(l, l.expenses[0]), draftOf(both.ledger!, l.expenses[0]));
  assert.equal(bankBalances(l).get(bankId), 4900);
  assert.throws(() => bankWrite(removed.backup, req));
  const undone = bankWrite(removed.backup, removed.result.undo!).backup.ledger!;
  for (const k of ["expenses", "matches", "payments", "allocations", "assets"] as const)
    assert.deepEqual(undone[k], both.ledger![k]);
});

test("one payment spanning two debits cannot be removed through either editor", () => {
  const b = writeData(exampleBackup(), "/api/bank", {
    action: "import",
    rows: [
      { ...row, amountMinor: -7140 },
      { ...row, amountMinor: -4760, externalId: "B" },
    ],
    expectedIndices: [0, 1],
  }).backup;
  const d = example(),
    p = d.payments[0];
  const saved = writeData(b, "/api/bank", save(d)).backup;
  p.links = b.transactions!.map((r) => ({
    ...payment(-r.amountMinor, r.id).links[0],
    paymentId: p.id,
  }));
  const linked = writeData(saved, "/api/bank", {
    ...save(d, 2),
    confirm: "keep",
  });
  const original = writeData(
    linked.backup,
    "/api/bank",
    (linked.result as { undo: unknown }).undo,
  ).backup;
  assert.deepEqual(original.ledger!.payments, saved.ledger!.payments);
  assert.equal(original.ledger!.matches.length, 0);
  assert.equal(original.ledger!.expenses[0].confirmed, true);
  const req = {
    action: "unlink",
    payment: "remove",
    revision: 3,
    matchId: p.links[0].id,
    bankId: p.links[0].bankId,
  };
  assert.throws(
    () => writeData(linked.backup, "/api/bank", req),
    /other bank transactions/,
  );
  assert.throws(
    () =>
      writeData(linked.backup, "/api/bank", { ...save(d, 3), payments: [] }),
    /other bank transactions/,
  );
  const kept = writeData(linked.backup, "/api/bank", {
    ...req,
    payment: "keep",
  }).backup.ledger!;
  assert.deepEqual(kept.matches, [p.links[1]]);
  assert.equal(
    progress(draftOf(kept, kept.expenses[0]).payments, 11900).open,
    7140,
  );
  assert.equal(kept.expenses[0].confirmed, true);
});

test("personal limits, review reasons and EÜR stay independent of business shares", () => {
  const imported = bankWrite(exampleBackup(), {
    action: "import",
    rows: [{ ...row, amountMinor: -9520 }],
    expectedIndices: [0],
  }).backup;
  const debit = imported.transactions![0];
  const bankId = debit.id;
  const bill = (amount: number) => {
    const d = example();
    d.expense.total = d.expense.items[0].amount = amount;
    d.payments = [payment(amount, bankId)];
    return d;
  };
  const first = bill(7140);
  const receipt = {
    id: uuid(),
    objectId: uuid(),
    filename: "WP-4310.pdf",
    type: "pdf",
    size: 1024,
    digest: "A".repeat(43),
    salt: "B".repeat(43),
    iv: "C".repeat(16),
  };
  first.expense.documents = [receipt.id];
  first.expense.external = false;
  const one = bankWrite(imported, {
    ...save(first),
    documents: [receipt],
  }).backup;
  const entry = {
    id: uuid(),
    bankId,
    kind: "personal",
    amount: 2380,
    status: "REGULAR",
    reference: "",
    vatMinor: null,
    vatDate: null,
    confirmed: false,
  };
  const post = (state: typeof one, amount: number, confirmed = false) =>
    bankWrite(state, {
      action: "classify",
      bankId,
      revision: state.ledger!.revision,
      entry: { ...entry, amount, confirmed },
    }).backup;
  const check = (
    state: typeof one,
    used: number,
    reasons: string[],
    withdrawal: number,
  ) => {
    const report = taxOverview(finance(state), "Q1");
    assert.equal(bankBalances(state.ledger!).get(bankId), used);
    assert.equal(report.toClassify.some((row) => row.id === bankId), used < 9520);
    assert.deepEqual(
      report.pending.find((r) => r.id === bankId)?.reasons ?? [],
      reasons,
    );
    assert.equal(
      report.income.fields.find((f) => f.line === 107)?.amount ?? 0,
      withdrawal,
    );
    assert.deepEqual(report.income.totals, {
      income: 0,
      expenses: 7140,
      profit: -7140,
    });
    assert.deepEqual(state.ledger!.documents, [receipt]);
    assert.deepEqual(state.ledger!.expenses[0], one.ledger!.expenses[0]);
    assert.deepEqual(state.ledger!.matches[0], one.ledger!.matches[0]);
  };
  const review = "Awaiting confirmation";
  check(one, 7140, [], 0);
  const pending = post(one, 2380);
  check(pending, 9520, [review], 0);
  const full = post(pending, 2380, true);
  check(full, 9520, [], 2380);
  assert.equal(personalLimit(debit, full.ledger!.matches), 2380);
  check(post(full, 2380), 9520, [], 2380);
  for (const amount of [0, 2381, 9520]) {
    for (const confirmed of [false, true])
      assert.throws(() => post(full, amount, confirmed));
  }
  const reopen = {
    action: "reopen",
    kind: "bank",
    id: bankId,
    revision: full.ledger!.revision,
  };
  const reopened = bankWrite(full, reopen);
  check(reopened.backup, 9520, [review], 0);
  assert.throws(() => bankWrite(reopened.backup, reopen), /changed/);
  check(
    bankWrite(reopened.backup, reopened.result.undo).backup,
    9520,
    [],
    2380,
  );
  const reduced = post(full, 1000);
  check(reduced, 8140, [review], 0);
  check(post(reduced, 1000, true), 8140, [], 1000);
  const multi = bankWrite(
    reduced,
    save(bill(1380), reduced.ledger!.revision),
  ).backup;
  assert.equal(personalLimit(debit, multi.ledger!.matches), 1000);
  assert.throws(() => post(multi, 1001));
  assert.equal(
    taxOverview(finance(post(multi, 1000, true)), "Q1").income.totals!.profit,
    -8520,
  );
  const remove = bankWrite(full, {
    action: "classify",
    revision: full.ledger!.revision,
    bankId,
    entry: null,
  });
  check(remove.backup, 7140, [], 0);
  assert.equal(remove.result.continueBank, bankId);
  check(bankWrite(remove.backup, remove.result.undo).backup, 9520, [], 2380);
});

test("routine expense saves preserve eligible confirmations and explicit reopening supports Undo", () => {
  const saved = bankWrite(start(), save(example())).backup;
  const d = structuredClone(draftOf(saved.ledger!, saved.ledger!.expenses[0]));
  d.expense.notes = "Filed";
  const noted = bankWrite(saved, { ...save(d, 2), confirm: "review" }).backup;
  assert.equal(noted.ledger!.expenses[0].confirmed, true);
  const reopened = bankWrite(noted, {
    action: "reopen",
    kind: "expense",
    id: d.expense.id,
    revision: 3,
  });
  assert.equal(reopened.backup.ledger!.expenses[0].confirmed, false);
  assert.equal(reopened.backup.ledger!.expenses[0].rule, null);
  assert.equal(taxOverview(finance(reopened.backup), "Q2").income.totals, null);
  const restored = bankWrite(reopened.backup, reopened.result.undo).backup;
  assert.deepEqual(restored.ledger!.expenses, noted.ledger!.expenses);
  d.expense.items[0].category = "hosting";
  const changed = bankWrite(restored, {
    ...save(d, restored.ledger!.revision),
    confirm: "keep",
  }).backup;
  assert.equal(changed.ledger!.expenses[0].confirmed, false);
  assert.throws(
    () => bankWrite(changed, reopened.result.undo),
    /Undo is unavailable/,
  );
});

function feeDraft(category: "bank" | "conversion", bankId?: string): Draft {
  const expense = newExpense("REGULAR", day, 11900);
  expense.supplier = "Example Bank";
  const item = expense.items[0];
  Object.assign(item, categoryChange(item, category, expense.status));
  return { expense, payments: [payment(11900, bankId)], assets: [] };
}

test("classify, save, confirm and undo each move work between the correct counters", async () => {
  const counts = async (data: ReturnType<typeof start>) => {
    const url = new URL("https://example.test/api/dashboard");
    url.search = new URLSearchParams(dashboardPeriod(new Date())).toString();
    const dashboard = await readData(data, url, "en").json();
    const report = taxOverview(finance(data), "Q1");
    const result = [dashboard.bankToClassify, dashboard.taxToReview];
    assert.deepEqual(result, [report.toClassify.length, report.pending.length]);
    const workspace = await readData(data, new URL("https://example.test/api/workspace"), "de").json();
    assert.deepEqual([workspace.bankToClassify, workspace.taxToReview], result);
    assert.ok(!("finance" in workspace) && !("transactions" in workspace));
    return result;
  };
  for (const category of ["bank", "conversion"] as const) {
    const data = start();
    const bankId = data.transactions![0].id;
    const d = feeDraft(category, bankId);
    assert.equal(d.expense.items[0].vat, "exempt");
    assert.deepEqual(await counts(data), [1, 0]);
    const saved = bankWrite(data, { ...save(d), bankId, confirm: "review" }).backup;
    assert.deepEqual(await counts(saved), [0, 1]);
    const done = bankWrite(saved, {
      action: "confirm", revision: saved.ledger!.revision, ids: [d.expense.id],
    }).backup;
    assert.deepEqual(await counts(done), [0, 0]);
    assert.deepEqual(summary(finance(done), "").fields.map((f) => [f.field, f.amount]), [[183, 11900]]);
    assert.ok(parseWorkspaceBackup(JSON.parse(JSON.stringify(done))));
    const unlink = {
      action: "unlink", revision: done.ledger!.revision, bankId, matchId: done.ledger!.matches[0].id,
    };
    const kept = bankWrite(done, { ...unlink, payment: "keep" }).backup;
    assert.deepEqual(await counts(kept), [1, 1]);
    assert.equal(kept.ledger!.expenses[0].confirmed, false);
    assert.deepEqual(summary(finance(kept), "").fields, []);
    const undone = bankWrite(done, { ...unlink, payment: "deleteExpense" }).backup;
    assert.deepEqual(await counts(undone), [1, 0]);
    assert.deepEqual(await counts(bankWrite(data, { ...save(d), bankId }).backup), [0, 0]);
  }
});

test("fee evidence is limited to complete bank debits or retained statements for no-VAT fees", () => {
  const data = start();
  const statement = feeStatementIndex(finance(data));
  const d = feeDraft("bank", data.transactions![0].id);
  const e = d.expense;
  assert.equal(evidence(e, statement(d)), "Linked bank statement");
  d.payments[0].links[0].bankAmount = 100;
  assert.equal(statement(d), undefined);
  d.payments = [payment()];
  assert.throws(() => bankWrite(data, save(d)));
  e.feeStatementKept = true;
  const kept = bankWrite(data, save(d)).backup;
  assert.ok(parseWorkspaceBackup(JSON.parse(JSON.stringify(kept))).ledger!.expenses[0].feeStatementKept);
  assert.equal(evidence(e), "Fee statement kept separately");
  const unrelated = structuredClone(kept);
  unrelated.ledger!.expenses[0].oneOffConversionFee = true;
  assert.throws(() => parseWorkspaceBackup(unrelated));
  const standalone = feeDraft("conversion");
  standalone.expense.date = standalone.payments[0].date = "2026-01-04";
  standalone.expense.oneOffConversionFee = true;
  standalone.expense.feeStatementKept = true;
  assert.ok(expensePreview(standalone).reasons.includes("Review the year-end allocation for recurring payments."));
  assert.throws(() => bankWrite(data, save(standalone)));
  assert.equal(categoryChange(e.items[0], "office", e.status).vat, "pending");
  assert.equal(categoryChange(newItem(11900), "processing", e.status).vat, undefined);
  e.items[0].vat = "standard";
  assert.equal(evidence(e), "Missing evidence");
  assert.throws(() => bankWrite(data, save(d)));
  e.items[0].vat = "exempt";
  e.items.push({ ...newItem(100), category: "office", vat: "exempt" });
  assert.equal(evidence(e), "Missing evidence");
});
