import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { parse, stringify } from "yaml";
import { finance } from "../src/lib/ledger-validation";
import { draftOf } from "../src/lib/ledger";
import { writeData } from "../src/lib/vault/data";
import { annualBalance, taxOverview } from "../src/lib/tax-overview";
import { rulesForYear, supportedYears } from "../src/lib/tax-rules";
import type { WorkspaceBackup } from "../src/lib/workspace-backup";
import { runScenario } from "./annual/run-scenario";
import {
  expected, movePurchase, parseActivities, parseResults, scenario, withExtraTransactions, type ScenarioInput,
} from "./annual/scenario";
import { expectedPurchases, sources } from "./annual/expected-sources";
import { checkPurchases, checkSettled, compareFields, compareSources } from "./annual/checks";

const { annual, delayedPurchase, income, missingReceipt, months, profile, quarters, revision, year } = expected;
const label = [profile, year, revision].join(" ");
type Quarter = keyof typeof quarters;
const periods: Quarter[] = ["Q1", "Q2", "Q3", "Q4"];

test("annual coverage includes each enabled tax release", () => {
  assert.deepEqual(supportedYears.map((y) => [y, rulesForYear(y)?.id]), [[year, revision]]);
  assert.equal(months.length, 12);
  assert.deepEqual(Object.keys(quarters).sort(), periods);
  assert.deepEqual(scenario.activities.filter((a) => a.action === "restore-backup")
    .map((a) => new Date(a.at).getUTCMonth() + 1), [6, 12]);
});

function editedCalendar(edit: (input: ScenarioInput) => void) {
  const input = parse(readFileSync(new URL("./annual/architect-2026.yaml", import.meta.url), "utf8"));
  edit(input);
  return parseActivities(stringify(input));
}

test("annual YAML rejects invalid references, dates, actions and incomplete results before replay", () => {
  assert.throws(() => editedCalendar(({ activities }) => {
    activities.find((a) => a.action === "work")!.project = "Unknown";
  }), /Unknown project/);
  assert.throws(() => editedCalendar(({ activities }) => {
    activities[0].at = "2026-02-30 09:00";
  }), /Invalid calendar date/);
  assert.throws(() => editedCalendar(({ activities }) => {
    const first = activities.findIndex((a) => a.action === "work");
    activities[first + 1].at = activities[first].at;
  }), /cannot overlap/);
  assert.throws(() => editedCalendar(({ activities }) => {
    activities.splice(activities.findIndex((a) => a.action === "issue-invoice"), 1);
  }), /Missing earlier issue-invoice/);
  assert.throws(() => editedCalendar(({ business }) => { business.hourlyRate = 100.001; }), /decimal places/);
  const results = parse(readFileSync(new URL("./annual/architect-2026-expected.yaml", import.meta.url), "utf8"));
  delete results.quarters.Q3;
  assert.throws(() => parseResults(stringify(results)), /Q3/);
});

test("an edited payment date reaches the ledger and fails the unchanged EÜR source check", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const first = months[0].sale;
  const earlier = new Date(Date.parse(first.paid) - 86400000).toISOString().slice(0, 10);
  const changed = editedCalendar(({ activities }) => {
    activities.find((a) => a.action === "receive-payment")!.at = earlier + " 09:00";
  });
  const data = await runScenario(changed, { advance: (utc) => t.mock.timers.setTime(utc) });
  assert.equal(data.transactions?.find((r) => r.externalId === first.source)?.date, earlier);
  assert.throws(() => checkYear(data, false), /EÜR Kz 112 sources, dates and amounts/);
});

test("annual actions reject retired categories, inconsistent tax details and invalid links", () => {
  for (const category of ["stock", "not-a-category", undefined]) {
    assert.throws(() => editedCalendar(({ activities }) => {
      Object.assign(activities.find((a) => a.action === "purchase")!, { category });
    }), /category/);
  }
  assert.throws(() => editedCalendar(({ activities }) => {
    delete activities.find((a) => a.action === "pay-tax")!.period;
  }), /Specify the VAT period/);
  assert.throws(() => editedCalendar(({ activities }) => {
    activities.find((a) => a.action === "pay-tax")!.type = "personal";
  }), /VAT period does not apply/);
  assert.throws(() => editedCalendar(({ activities }) => {
    activities.find((a) => a.action === "draft-invoice")!.client = "Unknown";
  }), /Invoice client/);
  assert.throws(() => editedCalendar(({ activities }) => {
    activities.find((a) => a.action === "import-statement")!.account = "Different account";
  }), /No previous payment/);
});

test("replay rejects inconsistent purchase amounts, missing asset details and unrelated payments", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const driver = { advance: (utc: number) => t.mock.timers.setTime(utc) };
  const wrongVat = editedCalendar(({ activities }) => {
    activities.find((a) => a.action === "purchase")!.vat += 1;
  });
  await assert.rejects(runScenario(wrongVat, driver), /VAT amount does not match/);
  const missingAsset = editedCalendar(({ variants }) => {
    for (const step of variants.mixed) if (step.action === "purchase") delete step.asset;
  });
  await assert.rejects(runScenario(withExtraTransactions(missingAsset), driver), /check asset details/);
  const wrongInvoice = editedCalendar(({ activities }) => {
    activities.find((a) => a.action === "receive-payment")!.invoice = "INV-2025-0001";
  });
  await assert.rejects(runScenario(wrongInvoice, driver), /Payment does not match/);
});

test("per-visit billing and an account change preserve the same payment and tax totals", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const changed = editedCalendar(({ activities }) => {
    activities.find((a) => a.action === "work")!.description = "Site visit";
    const draft = activities.find((a) => a.action === "draft-invoice")!;
    draft.groupBy = "entry";
    draft.notes = "January design";
    const lastImport = activities.findLast((a) => a.action === "import-statement")!;
    lastImport.account = "Second account";
    lastImport.includePreviousPayment = false;
  });
  const data = await runScenario(changed, { advance: (utc) => t.mock.timers.setTime(utc) });
  checkSettled(data, revision);
  checkYear(data, false);
  const invoice = data.invoices.find((i) => i.issued?.number === months[0].invoice)!;
  assert.equal(invoice.notes, "January design");
  assert.deepEqual(invoice.lines.map((line) => ({ net: line.amountMinor, vat: line.vatAmountMinor })),
    expected.januaryLines);
  assert.equal(invoice.lines[0].description, "Site visit");
  assert.equal(data.transactions!.find((r) => r.externalId === months[11].sale.source)!.account, "Second account");
});

test("the mixed calendar preserves purchases, evidence and tax classifications across restore", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const calendar = withExtraTransactions(scenario);
  const data = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
  checkSettled(data, revision);
  checkPurchases(data, calendar);
  const report = taxOverview(finance(data), "Q1", year);
  assert.equal(report.incomplete, false);
  const { mixed } = expected;
  const journal = sources(false, mixed);
  compareFields("mixed purchases EÜR", report.income.fields, mixed.income.fields);
  compareFields("mixed purchases Q1", report.period!.fields, mixed.q1.fields);
  compareFields("mixed purchases USt 2 A", report.annual!.fields, mixed.annual.fields);
  compareSources("mixed purchases EÜR", data, report.income.fields, journal["EÜR"]);
  compareSources("mixed purchases Q1", data, report.period!.fields, journal.UStVA, (date) => date < "2026-04-01");
  compareSources("mixed purchases USt 2 A", data, report.annual!.fields, journal["USt 2 A"]);
  assert.deepEqual(report.period!.totals, {
    sales: mixed.q1.sales, input: mixed.q1.fields[66], reverse: 0, net: mixed.q1.net,
  });
  assert.deepEqual(report.annual!.totals, mixed.annual.totals);
  assert.deepEqual(report.income.totals, mixed.income.totals);
});

test("a purchase without a receipt stays in review and creates no attachment", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { reference } = scenario.variants.earlyPayment;
  const changed = editedCalendar(({ activities }) => {
    for (const step of activities)
      if (step.action === "purchase" && step.reference === reference) step.receipt = false;
  });
  const data = await runScenario(changed, { advance: (utc) => t.mock.timers.setTime(utc) });
  checkPurchases(data, changed);
  const expense = data.ledger!.expenses.find((e) => e.reference === reference)!;
  assert.equal(expense.confirmed, false);
  const report = taxOverview(finance(data), "Q1", year);
  assert.ok(report.pending.some((p) => p.id === expense.id && p.reasons.includes("Missing evidence")));
  const withheld = expected.purchases.find((p) => p.source === reference)!.inputVat;
  assert.equal(report.period?.totals?.input, quarters.Q1.fields[66] - withheld);
});

function checkMonth(data: WorkspaceBackup, month: number, moved: boolean, calendar = scenario) {
  const ledger = data.ledger!;
  const throughMonth = (row: { date: string }) => Number(row.date.slice(5, 7)) <= month;
  const purchases = expectedPurchases(moved).filter(throughMonth).length;
  const taxes = expected.taxPayments.filter(throughMonth).length;
  assert.equal(data.entries.length, months.slice(0, month).reduce((sum, m) => sum + m.visits, 0));
  assert.ok(data.entries.every((e) => e.status === "BILLED"));
  assert.equal(data.invoices.length, month);
  assert.equal(ledger.conversions.length, month);
  assert.equal(ledger.expenses.length, purchases);
  checkPurchases(data, calendar, month);
  assert.equal(ledger.classifications.length, taxes);
  assert.equal(data.transactions!.length, month + purchases + taxes);
  checkSettled(data, revision);

  const { invoice: number, issued, serviceFrom, serviceTo, sale, yearToDate } = months[month - 1];
  const invoice = data.invoices.find((i) => i.issued?.number === number);
  assert.ok(invoice, number);
  assert.equal(invoice.issued?.date, issued);
  assert.equal(invoice.issued?.from, serviceFrom);
  assert.equal(invoice.issued?.to, serviceTo);
  assert.equal(invoice.subtotalMinor, sale.net);
  assert.equal(invoice.vatMinor, sale.vat);
  assert.equal(invoice.totalMinor, sale.net + sale.vat);

  const report = taxOverview(finance(data), periods[Math.floor((month - 1) / 3)], year);
  assert.deepEqual(report.pending.flatMap((p) => p.reasons), []);
  assert.equal(report.toClassify.length, 0);
  assert.equal(report.invoiceChecks, 0);
  assert.equal(report.incomplete, false);
  assert.deepEqual(report.income.totals, moved && month === 3 ? delayedPurchase.march : yearToDate,
    label + " cumulative EÜR month " + month);
}

function checkQuarter(data: WorkspaceBackup, period: Quarter, moved: boolean) {
  const expected = moved && (period === "Q1" || period === "Q2") ? delayedPurchase[period] : quarters[period];
  const prefix = label + " " + period + " UStVA";
  const report = taxOverview(finance(data), period, year).period;
  assert.ok(report, prefix);
  compareFields(prefix, report.fields, expected.fields);
  assert.deepEqual(report.totals, {
    sales: expected.sales, input: expected.fields[66], reverse: 0, net: expected.net,
  }, prefix);
  assert.equal(report.collected, expected.sales, prefix + " collected VAT");
  compareSources(prefix, data, report.fields, sources(moved).UStVA,
    (date) => "Q" + Math.ceil(Number(date.slice(5, 7)) / 3) === period);
  return report.totals;
}

function checkYear(data: WorkspaceBackup, moved: boolean) {
  const report = taxOverview(finance(data), "Q4", year);
  const expected = sources(moved);
  assert.ok(report.annual);
  compareFields(label + " USt 2 A", report.annual.fields, annual.fields);
  compareFields(label + " EÜR", report.income.fields, income.fields);
  compareSources(label + " USt 2 A", data, report.annual.fields, expected["USt 2 A"]);
  compareSources(label + " EÜR", data, report.income.fields, expected["EÜR"]);
  assert.deepEqual(report.annual.totals, annual.totals);
  assert.deepEqual(report.income.totals, income.totals);
  assert.deepEqual(annualBalance(report, ""), { declared: null, balance: null });
  assert.deepEqual(annualBalance(report, String(scenario.annualReview.paymentsOnly / 100)), annual.usingPaymentsOnly);
  assert.deepEqual(annualBalance(report, String(scenario.annualReview.declaredAdvances / 100)),
    { declared: annual.declared, balance: annual.balance });
  return { periods: periods.map((q) => checkQuarter(data, q, moved)),
    annual: report.annual.totals, income: report.income.totals };
}

async function replay(t: TestContext, variant?: "restore" | "delayedPurchase" | "earlyPayment") {
  const moved = variant === "delayedPurchase";
  const calendar = variant && variant !== "restore" ? movePurchase(scenario, scenario.variants[variant]) : scenario;
  const closed: number[] = [];
  const data = await runScenario(calendar, {
    advance: (utc) => t.mock.timers.setTime(utc),
    closeMonth(data, month) {
      closed.push(month);
      if (month <= 12) {
        checkMonth(data, month, moved, calendar);
        if (month % 3 === 0) checkQuarter(data, periods[month / 3 - 1], moved);
      }
      if (month >= 12) checkYear(data, moved);
    },
  }, variant === "restore");
  assert.deepEqual(closed, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  for (const unsupported of [2025, 2027]) {
    const other = taxOverview(finance(data), "Q1", unsupported);
    assert.equal(other.period, null);
    assert.equal(other.annual, null);
    assert.equal(other.income.totals, null);
    assert.ok(other.incomplete);
  }
  return data;
}

test(label + " full year with and without encrypted restore in June and December", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const original = await replay(t);
  const restored = await replay(t, "restore");
  assert.deepEqual(checkYear(restored, false), checkYear(original, false));
});

test(label + " moving the March purchase changes only Q1 and Q2 VAT", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const data = await replay(t, "delayedPurchase");
  const before = quarters.Q1.fields[66], after = delayedPurchase.Q1.fields[66];
  const diagnostic = label + " Q1 UStVA Kz 66 expected " + before +
    ", actual " + after + ", difference " + (after - before) + " cents";
  assert.throws(() => checkQuarter(data, "Q1", false), (e: Error) => e.message.startsWith(diagnostic));
});

test(label + " January 5 materials require year-end review", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  await assert.rejects(replay(t, "earlyPayment"),
    (error: Error) => error.message.endsWith("confirm-expenses — " + expected.earlyPayment.reason));
});

test(label + " removing December evidence excludes the bill until reconfirmed", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const data = await replay(t);
  const ledger = data.ledger!;
  const { reference, removeAt, reattachAt } = scenario.variants.missingReceipt;
  const original = ledger.expenses.find((e) => e.reference === reference)!;
  const edit = {
    action: "expense", ...draftOf(ledger, original), revision: ledger.revision,
    expense: { ...original, documents: [] }, documents: [],
  };
  t.mock.timers.setTime(removeAt);
  assert.throws(() => writeData(data, "/api/bank", { ...edit, confirm: "confirm" }), { message: missingReceipt.reason });
  const pending = writeData(data, "/api/bank", { ...edit, confirm: "review" }).backup;
  const report = taxOverview(finance(pending), "Q4", year);
  assert.ok(report.incomplete);
  assert.deepEqual(report.pending.map((p) => p.reasons), [[missingReceipt.reason]]);
  assert.equal(annualBalance(report, String(scenario.annualReview.declaredAdvances / 100)).balance, null);
  compareFields(label + " missing receipt Q4", report.period!.fields, missingReceipt.q4);
  compareFields(label + " missing receipt annual", report.annual!.fields, missingReceipt.annual);
  compareFields(label + " missing receipt EÜR", report.income.fields, missingReceipt.income);
  checkQuarter(pending, "Q3", false);

  t.mock.timers.setTime(reattachAt);
  const corrected = writeData(pending, "/api/bank", {
    ...edit, expense: original, revision: pending.ledger!.revision, confirm: "confirm",
  }).backup;
  checkMonth(corrected, 12, false);
  checkYear(corrected, false);
});
