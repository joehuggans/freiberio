/**
 * @file Exercise the test framework itself. Deliberately move cents between periods
 * or lines to ensure equal totals cannot conceal a wrong allocation.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { stringify } from "yaml";
import { yearChecks } from "../checks";
import { runScenario } from "../run-scenario";
import { annualCases } from "../suite";
import { loadEdges, parsePair, selectEdges } from "./suite";

const edges = loadEdges();
const engineer = ["--profile=consulting-engineer", "--year=2026"];
const uneven = [...engineer, "--edge=uneven-instalments"];

test("edge filters intersect without falling back or changing the profession journal", () => {
  const selected = selectEdges(edges, uneven);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].name, "uneven-instalments");
  const original = annualCases.find((e) => e.scenario.profile === "consulting-engineer" && e.scenario.year === 2026)!;
  const credit = (item: typeof original) => item.scenario.activities.filter((a) => a.action === "receive-payment")
    .find((a) => a.reference === "inspection-5a")!.amount;
  assert.equal(credit(original), 35700);
  assert.equal(credit(selected[0].item), 35704);
  assert.equal(original.expected.periods["06"].net, 100700);
  assert.equal(selected[0].item.expected.periods["06"].net, 100681);
  assert.throws(() => selectEdges(edges, [...engineer, "--edge=cancellation"]), /No matching/);
  assert.throws(() => selectEdges(edges, ["--year=2099"]), /No matching/);
  assert.throws(() => selectEdges(edges, ["--profile=unknown"]), /No matching/);
});

test("edge pairs reject missing results, stale releases, bad precision and unmatched references", () => {
  const [{ item }] = selectEdges(edges, uneven);
  const { year, profile } = item.expected;
  const identity = { year, profile };
  const decode = (edit: object, result: object, revision = item.reference.revision) => parsePair(
    profile + "-" + year + ".yaml", stringify({ ...identity, cases: { example: edit } }),
    stringify({ ...identity, revision, cases: result }),
  );
  const results = { example: {} };
  assert.throws(() => decode({}, {}), /must match/);
  assert.throws(() => decode({}, results, "stale"), /revision/);
  assert.throws(() => decode({ credits: { typo: 10 } }, results), /one match/);
  assert.throws(() => decode({ credits: { "inspection-5a": 10.001 } }, results), /decimal places/);
  assert.throws(() => decode({ stages: [{ at: (year + 1) + "-01-03 10:00", check: "lost",
    actions: [{ action: "reverse", reference: "fee-1" }] }] }, results), /unmatched checkpoint/);
  assert.throws(() => decode({ after: "example", stages: [{ at: (year + 1) + "-01-03 10:00",
    check: "reversed", actions: [{ action: "reverse", reference: "fee-1" }] }] },
    { example: { after: "example", checks: { reversed: {} } } }), /standalone parent/);
  assert.throws(() => decode({}, { example: { checks: { invalid: { sameAs: "unknown" } } } }),
    /Unknown earlier checkpoint/);
});

for (const { item } of selectEdges(edges, ["--profile=consulting-engineer", "--edge=uneven-instalments"])) {
  test(item.expected.year + " shifting a cent fails both VAT periods despite unchanged gross and annual totals", async (t) => {
    const { advance, income } = item.reference;
    t.mock.timers.enable({ apis: ["Date"] });
    const { data } = await runScenario(item.scenario, { advance: (utc) => t.mock.timers.setTime(utc) });
    const wrong = structuredClone(item);
    const [first, last] = wrong.expected.months[4].invoices[1].payments;
    first.vat--;
    first.net++;
    last.vat++;
    last.net--;
    wrong.expected.periods["05"].fields[advance.standard]++;
    wrong.expected.periods["06"].fields[advance.standard]--;
    const checks = yearChecks(wrong);
    assert.throws(() => checks.checkPeriod(data, "05"), new RegExp("05 UStVA Kz " + advance.standard + " .*difference -1 cents"));
    assert.throws(() => checks.checkPeriod(data, "06"), new RegExp("06 UStVA Kz " + advance.standard + " .*difference 1 cents"));
    assert.throws(() => checks.checkYear(data), new RegExp("EÜR Kz " + income.fees + " sources, dates and amounts"));
  });
}

for (const { item } of selectEdges(edges, ["--profile=journalist", "--edge=mixed-rate-instalments"])) {
  test(item.expected.year + " offsetting VAT cents evade payment totals but fail per-line checks", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const { data } = await runScenario(item.scenario, { advance: (utc) => t.mock.timers.setTime(utc) });
    const wrong = structuredClone(item);
    const [first, last] = wrong.expected.months[5].invoices[0].payments;
    // Keep each receipt's VAT, both rate bases and the final VAT on each line intact.
    first.shares![0].vat--;
    first.shares![1].vat++;
    last.shares![0].vat++;
    last.shares![1].vat--;
    const checks = yearChecks(wrong);
    checks.checkPeriod(data, "Q2");
    checks.checkPeriod(data, "Q3");
    assert.throws(() => checks.checkYear(data), /credit-6 vat per invoice line/);

    // Swapping the net bases instead preserves both payment totals and annual bases.
    const shifted = structuredClone(item);
    const payments = shifted.expected.months[5].invoices[0].payments;
    for (const [i, direction] of [1, -1].entries()) {
      payments[i].shares![0].net += direction;
      payments[i].shares![1].net -= direction;
    }
    const periods = yearChecks(shifted);
    assert.throws(() => periods.checkPeriod(data, "Q2"), /Q2 UStVA Kz .* sources, dates and amounts/);
    assert.throws(() => periods.checkPeriod(data, "Q3"), /Q3 UStVA Kz .* sources, dates and amounts/);
  });
}
