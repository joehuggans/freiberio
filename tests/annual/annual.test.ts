/**
 * @file Node entry for full-year bookkeeping tests. Validate the calendar and
 * independent journal pairs before replaying each selected practice. See
 * docs/tax-year-testing.md for filters and fixture conventions.
 */

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import test, { after, afterEach } from "node:test";
import { stringify } from "yaml";
import { rulesForYear, supportedYears } from "../../src/lib/tax-rules";
import { yearChecks } from "./checks";
import { expenseReport, practiceCoverage, recordExpenses, type ExpenseTest } from "./expense-coverage";
import { sources } from "./expected-sources";
import { registerRegressions } from "./regressions";
import { checkRollover, replay, replayReviews } from "./replay";
import { parseActivities, parseResults, parseYearReference, validatePair } from "./scenario";
import { annualCases, originalInputs, pairScenarios, selectCases, validateCoverage } from "./suite";

const { cases, coverage, locale = "en" } = selectCases(annualCases, process.argv.slice(2));

test("each enabled release has a complete calendar and journal for every practice", () => {
  const profiles = new Set(annualCases.map(({ expected }) => expected.profile));
  assert.equal(annualCases.length, profiles.size * supportedYears.length);
  for (const { scenario, expected, reference } of annualCases) {
    assert.equal(expected.revision, rulesForYear(scenario.year)?.id);
    assert.equal(reference.revision, expected.revision);
    assert.equal(expected.months.length, 12);
    assert.deepEqual(scenario.activities.filter((a) => a.action === "restore-backup")
      .map((a) => new Date(a.at).getUTCMonth() + 1), [6, 12]);
  }
});

// Fictional release metadata exercises discovery without registering another calculator.
const releases = [{ year: 2096, revision: "sample-a" }, { year: 2097, revision: "sample-b" }];
const profiles = ["alpha", "beta"];
const headers = releases.flatMap((release) => profiles.map((profile) => ({ ...release, profile })));

test("coverage rejects missing, duplicate, unsupported and stale practice years", () => {
  const validate = (rows: typeof headers) => validateCoverage(rows, releases, profiles);
  validate(headers);
  assert.throws(() => validate(headers.slice(0, -1)), /Missing annual scenario beta-2097/);
  assert.throws(() => validate(headers.filter((h) => h.profile !== "alpha")), /Missing annual scenario alpha-2096/);
  assert.throws(() => validate([...headers, headers[0]]), /Duplicate scenario alpha-2096/);
  assert.throws(() => validate([...headers, { ...headers[0], year: 2098 }]), /Unsupported tax year 2098/);
  assert.throws(() => validate([{ ...headers[0], revision: "sample-b" }]), /expected revision sample-a/);
  assert.throws(() => validate([...headers, { ...headers[0], profile: "gamma" }]), /Missing annual scenario gamma-2097/);
});

test("financial and browser filters select the same practice and year without falling back", () => {
  const all = headers.map((expected) => ({ expected }));
  assert.deepEqual(selectCases(all, []).cases, all);
  assert.deepEqual(selectCases(all, ["--year=2097"]).cases, all.slice(2));
  assert.deepEqual(selectCases(all, ["--profile=alpha"]).cases, [all[0], all[2]]);
  const args = ["--profile=alpha", "--year=2097"];
  assert.deepEqual(selectCases(all, args).cases, [all[2]]);
  assert.deepEqual(selectCases(all, [...args, "--locale=de", "--headed"], true),
    { cases: [all[2]], locale: "de", headed: true, coverage: false });
  assert.deepEqual(selectCases(all, [...args, "--locale=de", "--expense-coverage"]),
    { cases: [all[2]], locale: "de", headed: false, coverage: true });
  assert.throws(() => selectCases(all, ["--expense-coverage"], true), /Unknown option/);
  assert.throws(() => selectCases(all, ["--year=2098"]), /Unsupported tax year 2098/);
  assert.throws(() => selectCases(all, ["--year=2096.0"]), /four-digit/);
  assert.throws(() => selectCases(all, ["--profile=unknown"]), /Unknown profile/);
  assert.throws(() => selectCases(all, ["--locale=fr"], true), /--locale=en/);
});

test("the parser handles a different leap year, VAT rates and form numbers without running a calculator", () => {
  const identity = { profile: "alpha", year: 2096 };
  const release = parseYearReference(stringify({
    ...releases[0], rates: { standard: 20, reduced: 5 },
    advance: { standard: 11, eu: 15, reduced: 12, outside: 13, input: 14 },
    annual: { standard: 21, eu: 25, reduced: 22, outside: 23, input: 24 },
    income: { fees: 31, small: 36, collected: 32, outside: 33, otherExpenses: 34, input: 35 },
  }));
  const calendar = {
    ...identity, start: "2095-12-31 12:00", title: { en: "Test", de: "Test" },
    business: { name: "Example", street: "A", city: "B", postalCode: "12345", taxNumber: "123",
      bankAccount: "Test", hourlyRate: 10, service: "Test", vatStatus: "regular",
      vatFrequency: "quarterly", invoiceVatPercent: 20 },
    clients: [{ name: "Test", street: "Test", project: "Test" }],
    annualReview: { declaredAdvances: 0, paymentsOnly: 0 },
    activities: [
      { at: "2096-01-02 10:00", action: "open-practice" },
      { at: "2096-01-31 14:00", action: "close-month" },
      { at: "2096-02-29 08:00", action: "work", project: "Test", hours: 1 },
      { at: "2096-02-29 10:00", action: "draft-invoice" },
      { at: "2096-02-29 11:00", action: "issue-invoice" },
      { at: "2096-02-29 12:00", action: "receive-payment", reference: "sale", amount: 12 },
      { at: "2096-02-29 13:00", action: "import-statement" },
      { at: "2096-02-29 14:00", action: "match-payment" },
      { at: "2096-02-29 15:00", action: "confirm-sale", vatDate: "2096-02-29" },
      ...Array.from({ length: 11 }, (_, i) => ({
        at: "2096-" + String(i + 2).padStart(2, "0") + "-29 16:00", action: "close-month",
      })),
      { at: "2097-01-12 10:00", action: "review-year" },
    ],
  };
  const scenario = parseActivities(stringify(calendar));
  const day = "2096-02-29";
  const invoice = { invoice: "A", visits: 1, serviceFrom: day, serviceTo: day, issued: day,
    payments: [{ source: "sale", paid: day, vatDate: day, net: 10, vat: 2 }] };
  const empty = { fields: {}, sales: 0, net: 0 };
  const totals = { income: 12, expenses: 0, profit: 12 };
  const expected = parseResults(stringify({
    ...identity, revision: release.revision, purchases: [], taxPayments: [],
    months: Array.from({ length: 12 }, (_, i) => ({
      invoices: i === 1 ? [invoice] : [], yearToDate: i ? { ...totals } : { income: 0, expenses: 0, profit: 0 },
    })),
    periods: { Q1: { fields: { 11: 10 }, sales: 2, net: 2 }, Q2: empty, Q3: { ...empty, fields: {} }, Q4: { ...empty, fields: {} } },
    annual: { fields: { 21: 10 }, totals: { sales: 2, reverse: 0, input: 0, net: 2 },
      declared: 0, balance: 2, usingPaymentsOnly: { declared: 0, balance: 2 } },
    income: { fields: { 31: 10, 32: 2 }, totals },
  }));
  const pair = () => validatePair("alpha-2096.yaml", scenario, expected, release);
  const journal = sources(pair());
  assert.deepEqual(journal.UStVA[11], [{ source: "sale", date: day, amount: 1000 }]);
  assert.deepEqual(journal["USt 2 A"][21], journal.UStVA[11]);
  assert.deepEqual(journal["EÜR"][32], [{ source: "sale", date: day, amount: 200 }]);
  assert.throws(() => validatePair("alpha-2097.yaml", scenario, expected, release), /profile and tax year/);
  assert.throws(() => validatePair("alpha-2096.yaml", scenario, expected, { ...release, ...releases[1] }), /year reference/);
  expected.periods.Q1.fields[99] = 100;
  assert.throws(pair, /unexpected advance VAT field 99/);
  calendar.activities.at(-1)!.at = "2098-01-12 10:00";
  assert.throws(() => parseActivities(stringify(calendar)), /following January/);
});

for (const { scenario, expected, reference } of cases) {
  const name = scenario.profile + "-" + scenario.year + ".yaml";
  test(name + " requires matching results and the right VAT periods", () => {
    const results = name.replace(/\.yaml$/, "-expected.yaml");
    assert.throws(() => pairScenarios([name]), { message: "Missing " + results });
    assert.throws(() => pairScenarios([results]), { message: "Missing " + name });
    assert.throws(() => validatePair(name, scenario, { ...expected, profile: "other" }, reference), /profile and tax year/);
    const changed = structuredClone(expected);
    const [first] = Object.keys(changed.periods);
    if (first) {
      delete changed.periods[first];
      assert.throws(() => validatePair(name, scenario, changed, reference), /missing VAT period/);
    } else {
      changed.periods.Q1 = { fields: {}, sales: 0, net: 0 };
      assert.throws(() => validatePair(name, scenario, changed, reference), /unexpected VAT periods/);
    }
    const { journal } = originalInputs(expected);
    const row = { source: "duplicate", date: scenario.year + "-03-01", field: 111, amount: 1 };
    journal.taxPayments.push(row, { ...row });
    assert.throws(() => parseResults(stringify(journal)), /Duplicate journal source/);
    journal.taxPayments.pop();
    row.date = (scenario.year + 1) + "-03-01";
    assert.throws(() => parseResults(stringify(journal)), /Journal date outside reporting year/);
  });
}

const practices = cases.map(practiceCoverage);
let outstanding = 0;
let failed = false;
afterEach((t) => {
  if ("passed" in t && t.passed === false) failed = true;
});

for (const [index, item] of cases.entries()) {
  // A failed or skipped contributing test must never yield a partial report.
  const expenseTest: ExpenseTest = (name, check) => {
    outstanding++;
    test(name, async (t) => {
      recordExpenses(practices[index], await check(t));
      outstanding--;
    });
  };
  const { profile, year, revision } = item.expected;
  expenseTest([profile, year, revision, "full year, encrypted restore and January rollover"].join(" "), async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const original = await replay(t, item);
    const restored = await replay(t, item, true);
    const checks = yearChecks(item);
    assert.deepEqual(checks.checkYear(restored.data), checks.checkYear(original.data));
    await checkRollover(restored, item);
    return { verified: restored.data.ledger!.expenses };
  });
  if (item.expected.reviews.length) {
    expenseTest(profile + " " + year + " restricted purchases stay in review after restore", async (t) => {
      t.mock.timers.enable({ apis: ["Date"] });
      return replayReviews(t, item);
    });
  }
  registerRegressions(item, expenseTest);
}

after(() => {
  if (failed || outstanding) return;
  const report = expenseReport(practices, locale);
  console.log(coverage ? report.markdown : report.summary);
  if (cases.length !== annualCases.length) return;
  mkdirSync("coverage", { recursive: true });
  for (const language of ["en", "de"] as const) {
    writeFileSync("coverage/annual-expenses." + language + ".md", expenseReport(practices, language).markdown);
  }
});
