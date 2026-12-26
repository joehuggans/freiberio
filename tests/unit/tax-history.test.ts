/**
 * @file Distinguish availability of a reporting release from the dated settings on a
 * workspace. Test historical boundaries and invalid profile timelines.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { calculatorFor, inVatPeriod, summary } from "../../src/lib/accounting";
import { rulesById, rulesForDate, rulesForYear, supportedYears } from "../../src/lib/tax-rules";
import { taxOverview } from "../../src/lib/tax-overview";
import { draftOf, newExpense } from "../../src/lib/ledger";
import { finance } from "../../src/lib/ledger-validation";
import { readData, writeData } from "../../src/lib/vault/data";
import { parseWorkspaceBackup, type WorkspaceBackup } from "../../src/lib/workspace-backup";
import { profileOn, taxSettingsOn } from "../../src/lib/profile-history";
import { initialReview, prepareDocument } from "../../src/lib/invoice-issue";
import type { DraftInvoice } from "../../src/lib/invoices";
import { categorisationWorkspace } from "../fixtures/bank-categorisation";
import { exampleBackup } from "../fixtures/workspace-backup";
import { issuedWorkspace } from "../fixtures/issued-workspace";

const path = "/api/business-profile";

function taxChange(b: WorkspaceBackup, effectiveFrom: string, vatStatus: string, vatFrequency: string) {
  return writeData(b, path, {
    section: "tax", effectiveFrom,
    fields: { vatStatus, vatFrequency, taxNumber: "123/456/78901", vatId: "" },
  }).backup;
}

function move(b: WorkspaceBackup, effectiveFrom: string, city: string) {
  const { legalName, tradingName, email, phone, addressLine1, addressLine2, postalCode, countryCode } = b.businessProfile!;
  return writeData(b, path, {
    section: "details", effectiveFrom,
    fields: { legalName, tradingName, email, phone, addressLine1, addressLine2, postalCode, city, countryCode },
  }).backup;
}

function books() {
  const b = categorisationWorkspace();
  const bankId = b.transactions!.find((r) => r.description === "Queue D")!.id;
  return writeData(b, "/api/bank", {
    action: "classify", bankId, revision: b.ledger!.revision,
    entry: {
      id: crypto.randomUUID(), bankId, status: "REGULAR", amount: 1190,
      kind: "standard", reference: "Sale", vatDate: "2026-11-18",
      vatMinor: 190, confirmed: true, rule: "client-supplied",
    },
  }).backup;
}

test("only the reviewed 2026 release is available, with inclusive calendar boundaries", () => {
  assert.deepEqual(supportedYears, [2026]);
  assert.equal(rulesForYear(2026)?.id, "DE-2026.2");
  assert.equal(rulesForDate("2026-01-01"), rulesById("DE-2026.2"));
  assert.equal(rulesForDate("2026-12-31")?.id, "DE-2026.2");
  for (const date of ["2025-12-31", "2026-02-29", "2026-09-31", "2027-01-01", "2026-04", ""]) {
    assert.equal(rulesForDate(date), undefined);
  }
  assert.equal(rulesById("DE-2026.3"), undefined);
  assert.equal(inVatPeriod("2027-03-01", "Q1", 2026), false);
  assert.equal(inVatPeriod("2025-03-01", "03", 2026), false);
  const data = finance(books());
  for (const year of [2025, 2027]) {
    assert.equal(calculatorFor(year), undefined);
    assert.deepEqual(summary(data, "Q4", year).fields, []);
    const report = taxOverview(data, "Q4", year);
    assert.equal(report.income.totals, null);
    assert.equal(report.annual, null);
    assert.equal(report.period, null);
    assert.ok(report.incomplete);
  }
});

test("2026 reference books preserve exact fields, FX, bank fees, timing and rounded VAT after restore", () => {
  const source = parseWorkspaceBackup(JSON.parse(JSON.stringify(books())));
  const b = source.ledger!;
  assert.ok(b.expenses.filter((e) => e.confirmed).every((e) => e.rule === "DE-2026.2"));
  assert.equal(b.classifications[0].rule, "DE-2026.2");
  assert.equal(b.conversions[0].rule, "DE-2026.2");
  const changed = taxChange(move(source, "2026-09-01", "Hamburg"), "2026-07-01", "SMALL_BUSINESS", "YEARLY");
  const restored = parseWorkspaceBackup(JSON.parse(JSON.stringify(changed)));
  assert.deepEqual(restored.invoices, source.invoices);
  assert.deepEqual(restored.transactions, source.transactions);
  assert.deepEqual(restored.ledger, source.ledger);
  assert.deepEqual(restored.entries, source.entries);
  for (const workspace of [source, restored]) {
    const data = finance(workspace);
    const report = taxOverview(data, "Q4", 2026);
    const fields = (form: string) => Object.fromEntries(summary(data, "Q4", 2026).fields
      .filter((f) => f.form === form).map((f) => [f.field, f.amount]));
    // Constants are independent of the production mapping and calculator.
    assert.deepEqual(fields("EÜR"), { 103: 116000, 112: 1000, 140: 190, 228: 16000, 229: 1000, 185: 3230, 183: 580 });
    assert.deepEqual(fields("UStVA"), { 45: 125000, 66: 3230, 81: 1000 });
    assert.deepEqual(fields("USt 2 A"), { 205: 125000, 320: 3230, 177: 1000 });
    assert.deepEqual(report.income.totals, { income: 117190, expenses: 20810, profit: 96380 });
    assert.deepEqual(report.period?.totals, { sales: 190, input: 3230, reverse: 0, net: -3040 });
    assert.equal(taxOverview(data, "11", 2026).period?.collected, 0);
    assert.equal(taxOverview(data, "12", 2026).period?.collected, 190);
    assert.deepEqual(taxOverview(data, "01", 2026).annual, report.annual);
  }
});

test("legacy unversioned sales and classifications stay readable without rewriting their backup", () => {
  const original = books();
  const old = structuredClone(original);
  delete old.ledger!.conversions[0].rule;
  delete old.ledger!.classifications[0].rule;
  const before = JSON.stringify(old);
  const restored = parseWorkspaceBackup(old);
  assert.equal(JSON.stringify(old), before);
  assert.equal(restored.businessProfile!.history, undefined);
  assert.equal(restored.ledger!.conversions[0].rule, undefined);
  assert.equal(restored.ledger!.classifications[0].rule, undefined);
  assert.deepEqual(summary(finance(restored), "Q4"), summary(finance(original), "Q4"));
  for (const kind of ["classifications", "conversions", "expenses"] as const) {
    const tampered = structuredClone(original);
    const record = tampered.ledger![kind].find((r) => r.confirmed)!;
    record.rule = "DE-2099.1";
    assert.throws(() => parseWorkspaceBackup(tampered));
    assert.ok(summary(finance(tampered), "").pending.some((p) =>
      p.reasons.includes("Calculation rules changed. Review and confirm again.")));
  }
  for (const kind of ["bank", "sale"] as const) {
    const ledger = original.ledger!;
    const id = kind === "bank" ? ledger.classifications[0].bankId : ledger.conversions[0].id;
    const updated = writeData(original, "/api/bank", {
      action: "reopen", kind, id, revision: ledger.revision,
    }).backup.ledger!;
    const entry = kind === "bank" ? updated.classifications[0] : updated.conversions[0];
    assert.equal(entry.confirmed, false);
    assert.equal(entry.rule, null);
    assert.equal(JSON.parse(updated.history.at(-1)!.before).rule, "DE-2026.2");
  }
});

test("only unchanged classification facts retain a historical review without a rule ID", () => {
  const data = books();
  delete data.ledger!.classifications[0].rule;
  const original = parseWorkspaceBackup(data);
  const ledger = original.ledger!;
  const [entry] = ledger.classifications;
  const save = (reference: string) => writeData(original, "/api/bank", {
    action: "classify", revision: ledger.revision, bankId: entry.bankId,
    entry: { ...entry, reference, confirmed: false, rule: "client-supplied" },
  }).backup.ledger!.classifications[0];

  const same = save(entry.reference);
  assert.equal(same.confirmed, true);
  assert.equal(same.rule, undefined);
  const changed = save("Corrected reference");
  assert.equal(changed.confirmed, false);
  assert.equal(changed.rule, null);

  const reopened = writeData(original, "/api/bank", {
    action: "reopen", kind: "bank", id: entry.bankId, revision: ledger.revision,
  }).backup.ledger!.classifications[0];
  assert.deepEqual(reopened, { ...entry, confirmed: false });
});

test("an unrelated edit keeps the original revision on a compatible older expense", () => {
  const b = books();
  const ledger = b.ledger!;
  const expense = ledger.expenses.find((e) => e.supplier === "Office")!;
  expense.rule = "DE-2026.1";
  const backup = parseWorkspaceBackup(b);
  const draft = draftOf(ledger, expense);
  draft.expense.notes = "Additional filing note";
  const result = writeData(backup, "/api/bank", {
    ...draft, action: "expense", documents: [], confirm: "keep", revision: ledger.revision,
  }).backup;
  const after = result.ledger!.expenses.find((e) => e.id === expense.id)!;
  assert.equal(after.rule, "DE-2026.1");
  assert.ok(after.confirmed);
  assert.deepEqual(taxOverview(finance(result), "Q4").income.totals,
    taxOverview(finance(backup), "Q4").income.totals);
});

test("other years can be recorded and reviewed without using 2026 confirmations or totals", () => {
  const b = writeData(exampleBackup(), "/api/bank", {
    action: "import", expectedIndices: [0],
    rows: [{ date: "2027-02-01", description: "Future", account: "Example", externalId: "future", currencyCode: "EUR", amountMinor: 100 }],
  }).backup;
  const bankId = b.transactions![0].id;
  const request = {
    action: "classify", revision: b.ledger!.revision, bankId,
    entry: { id: crypto.randomUUID(), bankId, amount: 100, status: "REGULAR",
      kind: "personal", vatDate: null, vatMinor: null, reference: "", confirmed: false },
  };
  const draft = writeData(b, "/api/bank", request).backup;
  const report = taxOverview(finance(draft), "02", 2027);
  assert.deepEqual(report.pending[0].years, [2027]);
  assert.deepEqual(report.pending[0].reasons, ["No verified rules for this tax year."]);
  assert.deepEqual(summary(finance(draft), "", 2026).fields, []);
  request.entry.confirmed = true;
  assert.throws(() => writeData(b, "/api/bank", request), /No verified rules/);
});

test("rent recognised in 2026 retains the January 2027 payment date on its contribution", () => {
  const data = finance(exampleBackup());
  const expense = newExpense("REGULAR", "2026-12-12", 32000);
  Object.assign(expense, { supplier: "Office", confirmed: true, rule: "DE-2026.2" });
  Object.assign(expense.items[0], { category: "homeRent", vat: "exempt", rentPeriod: "2026-12", rentDueDate: "2027-01-03" });
  data.ledger.expenses.push(expense);
  const paymentId = crypto.randomUUID();
  data.ledger.payments.push({ id: paymentId, date: "2027-01-04", method: "bank", amount: 32000, currency: "EUR" });
  data.ledger.allocations.push({ id: crypto.randomUUID(), paymentId, kind: "expense", target: expense.id, amount: 32000 });
  const result = summary(data, "", 2026);
  assert.deepEqual(result.fields.map((f) => [f.field, f.amount, f.contributions[0].date]), [[172, 32000, "2027-01-04"]]);
  assert.deepEqual(summary(data, "", 2027).fields, []);
});

test("profile changes are independent, can be inserted out of order, and never leak a scheduled change", async () => {
  const legacy = issuedWorkspace();
  const scheduled = taxChange(legacy, "2099-01-01", "SMALL_BUSINESS", "YEARLY");
  const moved = move(scheduled, "2026-07-01", "Hamburg");
  const first = taxChange(moved, "2026-04-01", "REGULAR", "MONTHLY");
  const updated = taxChange(first, "2026-04-01", "REGULAR", "QUARTERLY");
  assert.equal(updated.businessProfile!.history!.tax!.length, 3);
  assert.equal(profileOn(updated.businessProfile!, "2026-04-01").vatFrequency, "QUARTERLY");
  const restored = parseWorkspaceBackup(JSON.parse(JSON.stringify(first)));
  const p = restored.businessProfile!;
  assert.equal(profileOn(p, "2026-06-30").city, "Berlin");
  assert.equal(profileOn(p, "2026-07-01").city, "Hamburg");
  assert.equal(profileOn(p, "2098-12-31").vatStatus, "REGULAR");
  assert.equal(profileOn(p, "2099-01-01").vatStatus, "SMALL_BUSINESS");
  const data = finance(restored);
  assert.equal(taxSettingsOn(data, "2026-03-31").vatFrequency, "QUARTERLY");
  assert.equal(taxSettingsOn(data, "2026-04-01").vatFrequency, "MONTHLY");
  assert.equal(data.status, "REGULAR");
  assert.ok(!JSON.stringify(data.taxHistory).includes("taxNumber"));
  const body = await readData(restored, new URL("https://example.test" + path), "en").json();
  assert.equal(body.profile.vatStatus, "REGULAR");
  assert.deepEqual(legacy.invoices, restored.invoices);
  assert.equal(restored.invoices[0].issued!.seller.city, "Berlin");
  const invoice = restored.invoices[0];
  const review = initialReview(invoice as DraftInvoice, p, "en");
  const preview = (date: string) => prepareDocument(invoice, { profile: p, customer: restored.clients[0] },
    { ...review, date, from: date, to: date, due: date }, true).seller;
  assert.equal(preview("2026-06-30").city, "Berlin");
  assert.equal(preview("2026-07-01").city, "Hamburg");
  assert.equal(preview("2099-01-01").vatStatus, "SMALL_BUSINESS");
  assert.deepEqual(restored.entries, legacy.entries);
});

test("invalid dates, duplicate boundaries and inconsistent profile histories fail restore", () => {
  const b = taxChange(exampleBackup(), "2026-05-01", "REGULAR", "MONTHLY");
  assert.throws(() => taxChange(b, "2026-02-30", "REGULAR", "YEARLY"));
  for (const date of [null, "2026-05-01", "2026-01-01", "2026-02-30"]) {
    const bad = structuredClone(b);
    const versions = bad.businessProfile!.history!.tax!;
    versions.push({ ...versions[1], from: date });
    assert.throws(() => parseWorkspaceBackup(bad));
  }
  b.businessProfile!.vatFrequency = "YEARLY";
  assert.throws(() => parseWorkspaceBackup(b));
});
