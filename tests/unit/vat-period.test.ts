/**
 * @file Check the date behind a VAT period label across locales, frequency changes
 * and older saved selections.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { formatVatPeriod, periodDate, vatPeriod, vatPeriodOptions } from "../../src/lib/vat-period";

test("VAT period labels follow frequency and locale, with a monthly fallback", () => {
  const day = "2026-03-31";
  assert.equal(formatVatPeriod(day, "MONTHLY", "en-GB"), "March 2026");
  assert.equal(formatVatPeriod(day, "NOT_SET", "de-DE"), "März 2026");
  assert.equal(formatVatPeriod(day, "QUARTERLY", "de-DE"), "Q1 2026");
  assert.equal(formatVatPeriod("2026-04-01", "QUARTERLY", "en-GB"), "Q2 2026");
  assert.equal(formatVatPeriod(day, "YEARLY", "en-GB"), "2026");
});

test("selecting a period keeps matching days and only falls back to its start without a source", () => {
  for (const frequency of ["MONTHLY", "QUARTERLY", "YEARLY", "NOT_SET"] as const) {
    for (const day of ["2024-02-29", "2026-03-31", "2026-12-31"]) {
      const key = vatPeriod(day, frequency);
      assert.equal(periodDate(key, frequency, [null, day, "2026-01-01"]), day);
      assert.equal(vatPeriod(periodDate(key, frequency, []), frequency), key);
    }
  }
  assert.equal(periodDate("2026-Q4", "QUARTERLY", ["2026-06-30", "2026-12-17"]), "2026-12-17");
  assert.equal(periodDate("2026-Q3", "QUARTERLY", []), "2026-07-01");
  assert.equal(periodDate("2026", "YEARLY", []), "2026-01-01");
});

test("period options follow changes across years and retain the original date within each frequency", () => {
  const data = {
    status: "REGULAR" as const, vatFrequency: "MONTHLY" as const,
    taxHistory: [
      { from: null, values: { vatStatus: "REGULAR" as const, vatFrequency: "QUARTERLY" as const } },
      { from: "2026-07-01", values: { vatStatus: "REGULAR" as const, vatFrequency: "MONTHLY" as const } },
      { from: "2027-01-01", values: { vatStatus: "REGULAR" as const, vatFrequency: "YEARLY" as const } },
    ],
  };
  const options = vatPeriodOptions(data, "2026-07-03", "2026-07-21",
    ["2026-06-26", "2026-07-21", "2026-07-30"]);
  assert.deepEqual([...options.keys()].filter((id) => id.startsWith("2026")),
    ["2026-Q1", "2026-Q2", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
  assert.equal(options.get("2026-Q2"), "2026-06-26");
  assert.equal(options.get("2026-07"), "2026-07-21");
  assert.equal(options.get("2027"), "2027-01-01");
  assert.equal(options.has("2027-01"), false);
  data.taxHistory[1].from = "2026-07-15";
  const midMonth = vatPeriodOptions(data, "2026-07-10", null, ["2026-07-10"]);
  assert.equal(midMonth.get("2026-Q3"), "2026-07-10");
  assert.equal(midMonth.get("2026-07"), "2026-07-15");
});
