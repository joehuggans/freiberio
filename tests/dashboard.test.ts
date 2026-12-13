import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dashboardPeriod,
  summarizeWork,
  type WorkGroup,
} from "../src/lib/dashboard";
import {
  nextGermanWorkingDay,
  nextTaxReminders,
} from "../src/lib/tax-reminders";

const project = {
  id: "gbp",
  currencyCode: "GBP" as const,
  hourlyRateMinor: null,
  client: { billingCurrency: "GBP" as const, hourlyRateMinor: 9550 },
};
const group = (
  projectId: string,
  seconds: number,
  status: WorkGroup["status"] = "UNBILLED",
): WorkGroup => ({
  projectId,
  status,
  _sum: { durationSeconds: seconds },
  _count: 1,
});

test("earnings keep currencies separate, exclude non-billable time and disclose missing rates", () => {
  const result = summarizeWork(
    [
      group("gbp", 3600),
      group("gbp", 1800, "BILLED"),
      group("gbp", 600, "NON_BILLABLE"),
      group("eur", 3600),
      group("unknown", 1200),
      group("free", 600),
    ],
    [
      project,
      { ...project, id: "eur", currencyCode: "EUR", hourlyRateMinor: 8000 },
      { ...project, id: "unknown", currencyCode: "USD" },
      { ...project, id: "free", hourlyRateMinor: 0 },
    ],
    { currencyCode: "GBP", defaultHourlyRateMinor: 5000 },
  );
  assert.deepEqual(result.earnings, [
    { currencyCode: "EUR", amountMinor: 8000 },
    { currencyCode: "GBP", amountMinor: 14325 },
  ]);
  assert.equal(result.trackedSeconds, 11400);
  assert.equal(result.billableSeconds, 10800);
  assert.equal(result.missingRateSeconds, 1200);
  assert.equal(result.entryCount, 6);
});

test("earnings use exact seconds and round once per project, with zero and inherited rates", () => {
  const result = summarizeWork(
    [group("gbp", 1), group("gbp", 1, "BILLED")],
    [{ ...project, hourlyRateMinor: 999999999 }],
    null,
  );
  assert.equal(result.earnings[0].amountMinor, 555556);
  const inherited = summarizeWork(
    [group("gbp", 1800)],
    [{ ...project, client: { ...project.client, hourlyRateMinor: null } }],
    { currencyCode: "GBP", defaultHourlyRateMinor: 1 },
  );
  assert.equal(inherited.earnings[0].amountMinor, 1);
  assert.deepEqual(summarizeWork([], [], null).earnings, []);
});

test("dashboard periods respect Berlin midnight, summer time and year rollover", () => {
  const previousZone = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  try {
    assert.deepEqual(dashboardPeriod(new Date("2026-12-31T23:30:00Z")), {
      yearStart: "2026-12-31T23:00:00.000Z",
      monthStart: "2026-12-31T23:00:00.000Z",
      monthEnd: "2027-01-31T23:00:00.000Z",
    });
    assert.deepEqual(dashboardPeriod(new Date("2026-03-31T22:30:00Z")), {
      yearStart: "2025-12-31T23:00:00.000Z",
      monthStart: "2026-03-31T22:00:00.000Z",
      monthEnd: "2026-04-30T22:00:00.000Z",
    });
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});

test("general tax dates roll into the next year and move weekend deadlines", () => {
  const reminders = nextTaxReminders(new Date("2026-12-13T12:00:00Z"));
  const date = (id: string) => reminders.find((item) => item.id === id)!.date;
  assert.equal(date("vat-monthly"), "2027-01-11");
  assert.equal(date("vat-quarterly"), "2027-01-11");
  assert.equal(date("income-tax"), "2027-03-10");
  assert.equal(date("annual-return"), "2027-08-02");
  assert.match(
    reminders.find((item) => item.id === "vat-quarterly")!.detail,
    /Q4 2026/,
  );
});

test("tax dates include the due day in Berlin and account for nationwide movable holidays", () => {
  assert.equal(
    nextTaxReminders(new Date("2027-01-11T22:59:00Z"))[0].date,
    "2027-01-11",
  );
  assert.equal(
    nextTaxReminders(new Date("2027-01-11T23:01:00Z"))[0].date,
    "2027-02-10",
  );
  assert.equal(
    nextGermanWorkingDay(new Date("2027-03-26T00:00:00Z"))
      .toISOString()
      .slice(0, 10),
    "2027-03-30",
  );
  assert.equal(
    nextGermanWorkingDay(new Date("2027-05-06T00:00:00Z"))
      .toISOString()
      .slice(0, 10),
    "2027-05-07",
  );
  assert.equal(
    nextGermanWorkingDay(new Date("2027-05-17T00:00:00Z"))
      .toISOString()
      .slice(0, 10),
    "2027-05-18",
  );
  assert.equal(
    nextGermanWorkingDay(new Date("2026-12-25T00:00:00Z"))
      .toISOString()
      .slice(0, 10),
    "2026-12-28",
  );
});
