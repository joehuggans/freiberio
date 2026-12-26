/**
 * @file Guard annual template expansion, including year-specific changes and the
 * separation between activity inputs and expected values.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { stringify } from "yaml";
import { rulesForYear } from "../../src/lib/tax-rules";
import { loadEdges, selectEdges } from "./edge-cases/suite";
import { sources } from "./expected-sources";
import { annualCases, loadCases, loadTemplates, selectCases, testYears } from "./suite";
import { parseTestYear, resolveTemplates } from "./templates";

// Exercise the complete loader in memory. There is no calculator for this fictional release.
const baseline = testYears.find((y) => y.reference.year === 2026)!;
const leap = { year: 2096, revision: "fictional-leap-year" };

function sample(facts = {}, results = {}) {
  return parseTestYear(leap, stringify({ ...baseline.input, ...leap, ...facts }),
    stringify({ ...baseline.reference, ...leap, ...results }));
}

test("all professions and edge cases resolve for both years before filtering, including leap day and adjacent years", () => {
  const years = [baseline, sample()];
  const { cases } = loadCases(years);
  const variants = loadEdges(years, cases);
  const select = (year: number) => selectCases(cases, ["--year=" + year], true).cases;
  const profiles = (year: number) => select(year).map((item) => item.expected.profile);
  const names = (year: number) => selectEdges(variants, ["--year=" + year]).map((v) => v.item.expected.profile + "/" + v.name);
  assert.deepEqual(profiles(2096), profiles(2026));
  assert.deepEqual(names(2096), names(2026));
  assert.ok(names(2096).length >= 34);
  assert.deepEqual(select(2026), annualCases.filter((c) => c.expected.year === 2026));
  for (const { scenario, expected } of select(2096)) {
    assert.equal(expected.revision, leap.revision);
    assert.equal(new Date(scenario.start).getUTCFullYear(), 2095);
    const closes = scenario.activities.filter((a) => a.action === "close-month");
    assert.equal(new Date(closes[1].at).toISOString().slice(0, 10), "2096-02-29");
    assert.equal(new Date(scenario.activities.at(-1)!.at).getUTCFullYear(), 2097);
    for (const month of expected.months) for (const bill of month.invoices)
      assert.match(bill.invoice, /^INV-2096-/);
  }
  const edge = (name: string) => selectEdges(variants, ["--year=2096", "--edge=" + name])[0];
  const late = edge("january-overpayment");
  assert.deepEqual(late.journal.december!.outstanding, { "INV-2096-0018": 535500 });
  assert.equal(late.journal.checks.matched.settlements[0].paid, "2097-01-11");
  const rent = edge("recurring-rent").changes.stages[0].actions.find((a) => a.action === "rent")!;
  assert.equal(rent.month, "2096-12");
  assert.equal(rent.due, "2096-12-29");
  assert.deepEqual(edge("acquisition-month").journal.checks.august.asset!.schedule.map((row) => row.year),
    [2096, 2097, 2098, 2099, 2100, 2101, 2102]);
  assert.ok(edge("partial-sterling").journal.checks.blocked.exclude.includes("INV-2096-0001"));
  const mixed = edge("mixed-rate-instalments");
  assert.equal(mixed.item.expected.months[5].invoices[0].payments[1].paid, "2096-07-13");
  assert.equal(edge("asset-carry-forward").journal.checks.projected.asset!.schedule.at(-1)!.year, 2103);
  assert.equal(edge("january-sterling").journal.checks.matched.settlements[0].paid, "2097-01-11");
  assert.equal(edge("historical-backup").journal.checks.corrected.addresses[0].date, "2096-06-30");
  const three = edge("three-instalments"), reversal = edge("reverse-middle");
  assert.deepEqual(reversal.item, three.item);
  assert.notEqual(reversal.item.expected, three.item.expected);
  assert.equal(three.item.expected.months[5].invoices[0].payments[2].vatDate, "2096-10-14");
  assert.equal(reversal.journal.checks.recalculated.revisedPayments[0].paid, "2096-10-14");
  assert.equal(edge("payment-date-correction").journal.checks.corrected.settlements[0].paid, "2096-06-30");
  assert.equal(edge("split-expense").journal.checks.evidenced.bills.boards.received, "2096-04-02");
  const { paid, relinked } = edge("mixed-use-reversal").journal.checks;
  assert.deepEqual(relinked.postings, paid.postings);
  assert.deepEqual(relinked.skipped, []);
  assert.equal(edge("ambiguous-import").journal.checks.decided.unidentified[0].date, "2096-12-11");
  assert.equal(edge("open-invoice-transition").journal.checks.open.outstanding["INV-2096-0006"], 96000);
  assert.equal(edge("historical-expense-correction").journal.checks.corrected.postings[1].date, "2096-10-02");
  assert.equal(rulesForYear(leap.year), undefined);
  assert.throws(() => selectCases(annualCases, ["--year=2096"]), /Unsupported tax year/);
});

test("year inputs change dates, rates and quotes without calculating or rewriting journal amounts", () => {
  const rates = { standard: 20, reduced: 5 };
  const quotes = structuredClone(baseline.input.vatGbpPerEur);
  quotes["web-developer"]["01"] = "0.9111";
  quotes["web-developer"]["12"] = "0.9123";
  const year = sample({ rates, vatGbpPerEur: quotes }, {
    rates,
    advance: { ...baseline.reference.advance, standard: 801 },
    annual: { ...baseline.reference.annual, standard: 802 },
    income: { ...baseline.reference.income, materials: 803 },
  });
  const { cases } = loadCases([year]);
  const architect = cases.find((c) => c.expected.profile === "architect")!;
  assert.equal(architect.scenario.business.invoiceVatPercent, 20);
  assert.equal(architect.expected.periods.Q1.fields[801], 300000);
  assert.equal(architect.expected.annual!.fields[802], 2100000);
  assert.equal(architect.expected.purchases[0].field, 803);
  assert.equal(architect.expected.months[0].invoices[0].payments[0].vat, 19000);
  assert.equal(sources(architect)["EÜR"][803][0].amount, 10000);
  const developer = cases.find((c) => c.expected.profile === "web-developer")!;
  assert.equal(developer.scenario.vatGbpPerEur["2096-01"], "0.9111");
  assert.equal(developer.expected.months[0].invoices[0].payments[0].conversion!.vatBaseEur, 282353);
  const variants = loadEdges([year], cases);
  const sterling = selectEdges(variants, ["--edge=january-sterling"])[0];
  const review = sterling.changes.stages[0].actions.find((a) => a.action === "review-sale")!;
  assert.equal(review.vatRate, "0.9123");
  const mixed = selectEdges(variants, ["--edge=mixed-rate-instalments"])[0];
  assert.deepEqual(mixed.changes.entryLines!.map((line) => line.vatPercent), [5, 20]);
  const first = mixed.item.expected.months[5].invoices[0].payments[0];
  assert.deepEqual(first.shares!.map((line) => [line.rate, line.vat]), [[5, 1033], [20, 2803]]);
  assert.equal(mixed.item.expected.periods.Q2.fields[801], 149751);
  assert.equal(mixed.item.expected.annual!.fields[802], 705000);
  const reverse = selectEdges(variants, ["--edge=reverse-middle"])[0];
  assert.deepEqual(reverse.journal.checks.recalculated.revisedPayments[0].shares!.map((s) => s.rate), [5, 20]);
  assert.equal(reverse.journal.checks.recalculated.annual!.fields[802], 689876);
  const variant = selectEdges(variants, ["--edge=late-evidence"])[0];
  const corrected = variant.journal.checks.corrected;
  assert.equal(corrected.postings[0].income![803], 10000);
  assert.equal(corrected.periods.Q1.fields[801], 300000);
});

test("calendar and journal overrides stay separate and variants inherit only their year's resolved base", () => {
  const engineer = "consulting-engineer";
  const reason = "Fictional difference for the loader test";
  const input = {
    professions: { [engineer]: [{
      path: ["activities", { action: "receive-payment", reference: "inspection-5a" }, "at"],
      value: "Y-05-21 06:15", reason,
    }] },
    edges: { [engineer]: [{
      path: ["cases", "uneven-instalments", "credits", "inspection-5a"], value: 357.05, reason,
    }] },
  };
  const journal = {
    professions: { [engineer]: [{
      path: ["months", 4, "invoices", { invoice: "INV-Y-0008" }, "payments", { source: "inspection-5a" }, "paid"],
      value: "Y-05-22", reason,
    }] },
    edges: { [engineer]: [{
      path: ["cases", "uneven-instalments", "payments", "inspection-5a", "net"], value: 300.06, reason,
    }] },
  };
  const years = [sample(input, journal), baseline];
  const { cases } = loadCases(years);
  const edges = loadEdges(years, cases);
  function split(year: number, edge?: string) {
    const filter = ["--profile=" + engineer, "--year=" + year];
    const { scenario, expected } = edge ? selectEdges(edges, [...filter, "--edge=" + edge])[0].item :
      selectCases(cases, filter).cases[0];
    const activity = scenario.activities.filter((a) => a.action === "receive-payment").find((a) => a.reference === "inspection-5a")!;
    const payment = expected.months[4].invoices[1].payments[0];
    return [new Date(activity.at).toISOString().slice(0, 10), payment.paid, activity.amount, payment.net];
  }
  // Deliberately different dates and amounts prove that neither side supplies the other.
  assert.deepEqual(split(2096), ["2096-05-21", "2096-05-22", 35700, 30000]);
  assert.deepEqual(split(2096, "uneven-instalments"), ["2096-05-21", "2096-05-22", 35705, 30006]);
  assert.deepEqual(split(2026, "uneven-instalments"), ["2026-05-20", "2026-05-20", 35704, 30003]);
  assert.deepEqual(split(2026), ["2026-05-20", "2026-05-20", 35700, 30000]);
});

test("invalid years, quotes, aliases, selectors and overlapping overrides fail before replay", () => {
  assert.throws(() => sample({ year: 2097 }), /Expected year and revision/);
  assert.throws(() => sample({}, { revision: "stale" }), /Expected year and revision/);
  assert.throws(() => sample({ rates: { standard: 20, reduced: 5 } }), /rates disagree/);
  assert.throws(() => sample({}, { income: { ...baseline.reference.income, materials: 112 } }), /Duplicate rate or field/);
  const { materials: _, ...missing } = baseline.reference.income;
  assert.throws(() => loadCases([sample({}, { income: missing })]), /Unknown form field income.materials/);
  assert.throws(() => loadCases([sample({ vatGbpPerEur: {} })]), /Missing GBP per EUR VAT quote/);
  const templates = loadTemplates("professions");
  const apply = (...paths: unknown[][]) => resolveTemplates("professions", templates, [sample({
    professions: { architect: paths.map((path) => ({ path, reason: "Test", value: 0 })) },
  })]);
  assert.throws(() => apply(["activities", { action: "purchase" }, "net"]), /Expected one match/);
  assert.throws(() => apply(["activities", { reference: "lost" }, "net"]), /Expected one match/);
  assert.throws(() => apply(["business", "missing"]), /Unknown override path/);
  assert.throws(() => apply(["profile"]), /Cannot override/);
  assert.throws(() => apply(["business"], ["business", "hourlyRate"]), /Overlapping overrides/);
  assert.throws(() => apply(["activities", 0, "at"], ["activities", { action: "open-practice" }, "at"]), /Overlapping/);
  const invalid = { path: ["activities", 0, "at"], reason: "Test", value: "Y-02-30 09:00" };
  assert.throws(() => loadCases([sample({ professions: { architect: [invalid] } })]), /Invalid calendar date/);
  assert.throws(() => resolveTemplates("edges", [], [sample({}, { edges: { typo: [invalid] } })]), /unknown edges profile/);
});
