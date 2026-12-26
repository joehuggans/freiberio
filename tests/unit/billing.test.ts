/**
 * @file Examples of currency precision, rate precedence and optional billing details.
 * A missing override and a deliberately free rate have different effects.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseHourlyRate,
  rateInput,
  effectiveRate,
  validIban,
} from "../../src/lib/billing";
import {
  monetaryRateSchema,
  businessProfileSchema,
} from "../../src/lib/billing-validation";
import { clientSchema } from "../../src/lib/validation";

test("rates preserve currency precision and distinguish zero from an unset rate", () => {
  assert.equal(parseHourlyRate("85.25", "GBP"), 8525);
  assert.equal(parseHourlyRate("85,25", "EUR"), 8525);
  assert.equal(parseHourlyRate("0.10", "GBP"), 10);
  assert.equal(parseHourlyRate("0", "GBP"), 0);
  assert.equal(parseHourlyRate(" ", "GBP"), null);
  assert.equal(parseHourlyRate("8500", "JPY"), 8500);
  assert.equal(parseHourlyRate("1.234", "KWD"), 1234);
  assert.equal(rateInput(1234, "KWD"), "1.234");
  assert.equal(rateInput(0, "GBP"), "0.00");
  for (const bad of [
    "-1",
    "1.999",
    "1e3",
    "NaN",
    "1,234.56",
    "10000000",
    "1.2.3",
  ])
    assert.throws(() => parseHourlyRate(bad, "GBP"));
  assert.throws(() => parseHourlyRate("1.5", "JPY"));
  assert.equal(
    monetaryRateSchema.safeParse({ currencyCode: "INVALID", hourlyRate: "85" })
      .success,
    false,
  );
});

test("hourly rates prefer project, then client, then business, including zero rates", () => {
  const business = { amount: 8500, currency: "GBP" as const };
  const client = { amount: 9500, currency: "GBP" as const };
  assert.deepEqual(effectiveRate("GBP", { project: 12000, client, business }), {
    amount: 12000,
    source: "project",
  });
  assert.deepEqual(effectiveRate("GBP", { project: null, client, business }), {
    amount: 9500,
    source: "client",
  });
  assert.deepEqual(
    effectiveRate("GBP", { client: { ...client, amount: null }, business }),
    { amount: 8500, source: "business" },
  );
  assert.deepEqual(effectiveRate("GBP", { project: 0, client, business }), {
    amount: 0,
    source: "project",
  });
  assert.deepEqual(
    effectiveRate("GBP", { client: { ...client, amount: 0 }, business }),
    { amount: 0, source: "client" },
  );
  assert.deepEqual(
    effectiveRate("GBP", { business: { ...business, amount: 0 } }),
    { amount: 0, source: "business" },
  );
  assert.equal(
    effectiveRate("GBP", { business: { ...business, amount: null } }),
    null,
  );
});

test("rate inheritance skips currencies that do not match instead of converting them", () => {
  const business = { amount: 8500, currency: "GBP" as const };
  const client = { amount: 10000, currency: "EUR" as const };
  assert.deepEqual(effectiveRate("GBP", { client, business }), {
    amount: 8500,
    source: "business",
  });
  assert.deepEqual(effectiveRate("EUR", { client, business }), {
    amount: 10000,
    source: "client",
  });
  assert.equal(effectiveRate("USD", { client, business }), null);
  assert.equal(effectiveRate("EUR", { business }), null);
  assert.deepEqual(effectiveRate("USD", { project: 12000, client, business }), {
    amount: 12000,
    source: "project",
  });
});

test("profile validation normalises bank details and rejects invalid financial input", () => {
  const profile = {
    legalName: "Example Freelancer",
    tradingName: "",
    email: "",
    phone: "",
    addressLine1: "",
    addressLine2: "",
    postalCode: "",
    city: "",
    countryCode: "DE",
    taxNumber: "",
    vatId: "",
    vatStatus: "NOT_SET",
    accountHolder: "Example Freelancer",
    iban: "de89 3704 0044 0532 0130 00",
    bic: "cobadeffxxx",
    currencyCode: "GBP",
    defaultHourlyRate: "85.25",
    paymentTermsDays: 14,
  };
  const parsed = businessProfileSchema.parse({
    ...profile,
    workspaceId: "ignored",
  });
  assert.equal(parsed.defaultHourlyRateMinor, 8525);
  assert.equal(
    businessProfileSchema.parse({ ...profile, countryCode: undefined })
      .countryCode,
    "DE",
  );
  assert.equal(parsed.iban, "DE89370400440532013000");
  assert.equal(parsed.bic, "COBADEFFXXX");
  assert.equal("workspaceId" in parsed, false);
  assert.equal(parsed.vatFrequency, undefined);
  for (const vatFrequency of ["NOT_SET", "MONTHLY", "QUARTERLY", "YEARLY"]) {
    assert.equal(
      businessProfileSchema.parse({ ...profile, vatFrequency }).vatFrequency,
      vatFrequency,
    );
  }
  for (const change of [
    { iban: "DE00370400440532013000" },
    { paymentTermsDays: -1 },
    { paymentTermsDays: 1.5 },
    { legalName: " " },
    { countryCode: "ZZ" },
    { countryCode: "GB" },
    { defaultHourlyRate: "-5" },
    { vatFrequency: "WEEKLY" },
    { vatFrequency: null },
  ])
    assert.equal(
      businessProfileSchema.safeParse({ ...profile, ...change }).success,
      false,
    );
  assert.equal(validIban("DE00370400440532013000"), false);
});

test("adding billing details remains optional and omitted details are not overwritten", () => {
  const client = clientSchema.parse({
    name: "Example client",
    email: "",
    notes: "",
  });
  assert.equal(client.billingName, undefined);
  assert.equal(client.billingCurrency, undefined);
  assert.equal(client.hourlyRate, undefined);
  assert.equal(
    clientSchema.safeParse({
      name: "Client",
      countryCode: "",
      billingCurrency: "GBP",
    }).success,
    true,
  );
  assert.equal(
    clientSchema.safeParse({ name: "Client", countryCode: "UK" }).success,
    false,
  );
});
