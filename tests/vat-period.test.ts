import test from "node:test";
import assert from "node:assert/strict";
import { formatVatPeriod, periodDate, vatPeriod } from "../src/lib/vat-period";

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
