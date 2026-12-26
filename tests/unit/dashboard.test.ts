/**
 * @file Check Home estimates and calendar reminders. Keep unpriced hours visible and
 * exercise Berlin due dates independently of the tracker calendar.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dashboardPeriod,
  summarizeWork,
  type WorkGroup,
} from "../../src/lib/dashboard";
import {
  nextGermanWorkingDay,
  nextTaxReminders,
} from "../../src/lib/tax-reminders";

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

test("VAT frequency shows one next item per tax and rolls weekend deadlines into the next year", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  for (const frequency of ["MONTHLY", "QUARTERLY"] as const) {
    const reminders = nextTaxReminders(now, frequency);
    assert.equal(reminders.length, 2);
    assert.equal(reminders[0].id, `vat-${frequency.toLowerCase()}`);
    assert.equal(reminders[0].date, "2027-01-11");
    assert.match(
      reminders[0].detail,
      frequency === "MONTHLY" ? /December 2026/ : /Q4 2026/,
    );
    assert.equal(reminders[1].id, "income-tax");
    assert.equal(reminders[1].date, "2027-03-10");
  }
  for (const frequency of ["YEARLY", "NOT_SET"] as const) {
    const reminders = nextTaxReminders(now, frequency);
    assert.equal(reminders.length, frequency === "YEARLY" ? 2 : 1);
    assert.equal(reminders[0].id, "income-tax");
    assert.equal(reminders[0].date, "2027-03-10");
    if (frequency === "YEARLY") {
      assert.equal(reminders[1].id, "vat-annual");
      assert.equal(reminders[1].date, "2027-08-02");
    }
  }
});

test("monthly and quarterly schedules differ and reminders remain in date order", () => {
  const now = new Date("2027-01-12T12:00:00Z");
  assert.equal(nextTaxReminders(now, "MONTHLY")[0].date, "2027-02-10");
  assert.equal(nextTaxReminders(now, "QUARTERLY")[0].id, "income-tax");
  assert.equal(nextTaxReminders(now, "QUARTERLY")[0].date, "2027-03-10");
  assert.equal(nextTaxReminders(now, "QUARTERLY")[1].date, "2027-04-12");
  const afterAdvance = new Date("2027-03-11T12:00:00Z");
  assert.equal(
    nextTaxReminders(afterAdvance, "QUARTERLY")[0].date,
    "2027-04-12",
  );
  assert.match(
    nextTaxReminders(afterAdvance, "QUARTERLY")[0].detail,
    /Q1 2027/,
  );
  assert.equal(
    nextTaxReminders(afterAdvance, "YEARLY")[0].date,
    "2027-06-10",
  );
});

test("all configured VAT frequencies include the annual return; unset uses income tax only", () => {
  const now = new Date("2027-07-13T12:00:00Z");
  for (const frequency of ["MONTHLY", "QUARTERLY", "YEARLY"] as const) {
    const reminders = nextTaxReminders(now, frequency);
    assert.equal(reminders.length, 2);
    assert.equal(reminders[0].id, "vat-annual");
    assert.equal(reminders[0].date, "2027-08-02");
    assert.match(reminders[0].title, /2026/);
    assert.equal(reminders[1].id, "annual-return");
    assert.equal(reminders[1].date, "2027-08-02");
  }
  assert.equal(nextTaxReminders(now)[0].id, "annual-return");
  assert.equal(nextTaxReminders(now)[0].date, "2027-08-02");
  assert.equal(
    nextTaxReminders(new Date("2027-08-02T22:01:00Z"), "YEARLY")[0].date,
    "2027-09-10",
  );
});

test("monthly VAT never hides a same-day income-tax advance and both roll forward", () => {
  const due = nextTaxReminders(new Date("2027-03-10T22:59:00Z"), "MONTHLY");
  assert.equal(due[0].daysUntil, 0);
  assert.equal(nextTaxReminders(new Date("2027-03-03T11:00:00Z"), "MONTHLY")[0].daysUntil, 7);
  assert.deepEqual(
    due.map(({ id, date }) => ({ id, date })),
    [
      { id: "vat-monthly", date: "2027-03-10" },
      { id: "income-tax", date: "2027-03-10" },
    ],
  );
  const next = nextTaxReminders(new Date("2027-03-10T23:01:00Z"), "MONTHLY");
  assert.deepEqual(
    next.map(({ id, date }) => ({ id, date })),
    [
      { id: "vat-monthly", date: "2027-04-12" },
      { id: "income-tax", date: "2027-06-10" },
    ],
  );
});

test("tax dates include the due day in Berlin and account for nationwide movable holidays", () => {
  assert.equal(
    nextTaxReminders(new Date("2027-01-11T22:59:00Z"), "MONTHLY")[0].date,
    "2027-01-11",
  );
  assert.equal(
    nextTaxReminders(new Date("2027-01-11T23:01:00Z"), "MONTHLY")[0].date,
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
