/**
 * @file Examples of line rounding, tracked quantities and draft validation. See
 * invoice-issue.test.ts for the additional checks on a final document.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calculateLine,
  draftSchema,
  exactTrackedSeconds,
  invoiceSubtotal,
  lineAmount,
  linesFromEntries,
  quantityUnits,
  trackedQuantity,
  type Candidate,
} from "../../src/lib/invoices";

const entry: Candidate = {
  id: "entry-1",
  updatedAt: "2026-12-10T12:00:00.000Z",
  description: "Design work",
  projectId: "project-1",
  projectName: "Website",
  startedAt: "2026-12-10T10:00:00.000Z",
  durationSeconds: 3600,
  currencyCode: "GBP",
  hourlyRateMinor: 9550,
  rateSource: "client",
  invoiceId: null,
};
test("invoice money rounds each line once and sums integer minor units", () => {
  assert.equal(lineAmount("1.5", 9550), 14325);
  assert.equal(lineAmount("0.5", 1), 1);
  assert.equal(lineAmount("0.49", 1), 0);
  assert.equal(lineAmount("3,25", 200), 650);
  assert.equal(lineAmount("12", 0), 0);
  assert.equal(invoiceSubtotal([14325, 650, 1]), 14976);
  assert.throws(() => invoiceSubtotal([2_000_000_000, 1]));
  assert.throws(() => lineAmount("999999", 999999999));
  for (const bad of [
    "0",
    "-1",
    "1e3",
    "1.0000001",
    "NaN",
    "1000000",
    "1,234.50",
  ])
    assert.throws(() => quantityUnits(bad));
});
test("tracked hours retain exact seconds until the billable quantity is changed", () => {
  assert.equal(trackedQuantity(36000), "10");
  assert.equal(trackedQuantity(1), "0.000278");
  const tiny = { ...entry, durationSeconds: 1 };
  assert.equal(exactTrackedSeconds("0.000278", [tiny]), 1);
  assert.equal(exactTrackedSeconds("0.5", [tiny]), null);
  assert.equal(lineAmount("0.000278", 999999999, 1), 277778);
  assert.equal(lineAmount("0.000278", 999999999), 278000);
  assert.equal(
    calculateLine(
      { quantity: "1", unitRate: "95.50", sourceEntries: [entry] },
      "GBP",
    ).amountMinor,
    9550,
  );
  assert.equal(
    calculateLine(
      { quantity: "2", unitRate: "95.50", sourceEntries: [entry] },
      "GBP",
    ).amountMinor,
    19100,
  );
  assert.throws(() =>
    calculateLine({ quantity: "1", unitRate: "", sourceEntries: [] }, "GBP"),
  );
  assert.throws(() =>
    calculateLine({ quantity: "1", unitRate: "1.5", sourceEntries: [] }, "JPY"),
  );
  assert.equal(
    calculateLine(
      { quantity: "2", unitRate: "1.234", sourceEntries: [] },
      "KWD",
    ).amountMinor,
    2468,
  );
});
test("project grouping preserves source work and keeps different rates separate", () => {
  const another = { ...entry, id: "entry-2", durationSeconds: 1800 };
  const grouped = linesFromEntries([entry, another], "PROJECT");
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].quantity, "1.5");
  assert.equal(grouped[0].sourceEntries.length, 2);
  assert.equal(grouped[0].description, "Website");
  assert.equal(linesFromEntries([entry, another], "ENTRY").length, 2);
  assert.equal(
    linesFromEntries([entry, { ...another, hourlyRateMinor: 10000 }], "PROJECT")
      .length,
    2,
  );
  assert.equal(
    linesFromEntries([{ ...entry, hourlyRateMinor: null }], "ENTRY")[0]
      .unitRate,
    "",
  );
  assert.equal(
    linesFromEntries([{ ...entry, hourlyRateMinor: 0 }], "ENTRY")[0].unitRate,
    "0.00",
  );
});
test("draft validation requires a client and lines but no invoice period", () => {
  const draft = {
    clientId: "client",
    currencyCode: "GBP",
    notes: "",
    periodFrom: "2026-12-01",
    periodTo: "2026-12-31",
    lines: linesFromEntries([entry], "PROJECT"),
  };
  assert.equal(draftSchema.safeParse(draft).success, true);
  const { periodFrom, periodTo, ...withoutPeriod } = draft;
  assert.equal(draftSchema.safeParse(withoutPeriod).success, true);
  assert.equal(
    draftSchema.safeParse({
      ...withoutPeriod,
      periodFrom: null,
      periodTo: null,
    }).success,
    true,
  );
  assert.equal(
    draftSchema.safeParse({ ...withoutPeriod, periodFrom }).success,
    false,
  );
  for (const changes of [
    { clientId: "" },
    { lines: [] },
    { periodTo: "2026-11-30" },
    { periodFrom: "2026-02-30" },
    { lines: [{ ...draft.lines[0], description: " " }] },
  ])
    assert.equal(
      draftSchema.safeParse({ ...draft, ...changes }).success,
      false,
    );
});
