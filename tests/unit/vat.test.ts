/**
 * @file Examples of invoice VAT parsing and line rounding. Ensure incomplete
 * treatment stays distinguishable from a decided zero rate.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calculateVat,
  parseVatRate,
  vatRateInput,
  vatReasonOptions,
} from "../../src/lib/vat";
import { invoiceTotals } from "../../src/lib/invoices";

const tax = (vatRate: string, vatReason = "", vatReasonText = "") => ({
  vatRate,
  vatReason,
  vatReasonText,
});

test("VAT supports exact decimal percentages beyond the suggested presets", () => {
  assert.equal(parseVatRate("19"), 1900);
  assert.equal(parseVatRate("7,5"), 750);
  assert.equal(parseVatRate("16"), 1600);
  assert.equal(parseVatRate("0"), 0);
  assert.equal(parseVatRate(""), null);
  assert.equal(vatRateInput(1900), "19");
  assert.equal(vatRateInput(750), "7.5");
  assert.equal(vatRateInput(0), "0");
  assert.equal(vatRateInput(null), "");
  for (const invalid of ["-1", "101", "19.001", "1e1", "NaN"])
    assert.throws(() => parseVatRate(invalid));
});
test("0% requires a separate reason and relevant explanations", () => {
  assert.throws(() => calculateVat(10000, tax("0")));
  assert.throws(() => calculateVat(10000, tax("0", "NOT_A_REASON")));
  for (const reason of ["OTHER", "EXEMPT", "ZERO_RATED"])
    assert.throws(() => calculateVat(10000, tax("0", reason)));
  assert.equal(vatReasonOptions().length, 5);
  assert.ok(
    !vatReasonOptions().some(
      ({ value }) => value === "OTHER" || value === "ZERO_RATED",
    ),
  );
  assert.ok(vatReasonOptions("OTHER").some(({ value }) => value === "OTHER"));
  const outside = calculateVat(10000, tax("0", "OUTSIDE_GERMANY"));
  assert.equal(outside.vatAmountMinor, 0);
  assert.equal(outside.vatReasonCode, "OUTSIDE_GERMANY");
  assert.equal(outside.vatReasonText, "This is an export outside of the EU");
  assert.equal(
    calculateVat(
      10000,
      tax("0", "OTHER", "Recorded transaction-specific basis"),
    ).vatReasonText,
    "Recorded transaction-specific basis",
  );
  const positive = calculateVat(
    10000,
    tax("19", "OUTSIDE_GERMANY", "Old reason"),
  );
  assert.equal(positive.vatReasonCode, null);
  assert.equal(positive.vatReasonText, "");
});
test("VAT rounds in integer minor units and incomplete VAT never appears as zero", () => {
  assert.equal(calculateVat(650, tax("19")).vatAmountMinor, 124);
  assert.equal(calculateVat(650, tax("16")).vatAmountMinor, 104);
  assert.equal(calculateVat(650, tax("7")).vatAmountMinor, 46);
  assert.equal(calculateVat(0, tax("19")).vatAmountMinor, 0);
  const known = [
    { amountMinor: 10000, vatAmountMinor: 1900 },
    { amountMinor: 650, vatAmountMinor: 46 },
  ];
  assert.deepEqual(invoiceTotals(known), {
    subtotalMinor: 10650,
    vatMinor: 1946,
    totalMinor: 12596,
  });
  assert.deepEqual(
    invoiceTotals([...known, { amountMinor: 200, vatAmountMinor: null }]),
    { subtotalMinor: 10850, vatMinor: null, totalMinor: null },
  );
  assert.throws(() =>
    invoiceTotals([
      { amountMinor: 2_000_000_000, vatAmountMinor: 380_000_000 },
    ]),
  );
});
