/**
 * @file Exercise manual intervals in local wall time, including overnight work,
 * explicit end dates and clock values the runtime would otherwise normalise.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { manualInterval, suggestedEndDate } from "../../src/lib/manual-time";

process.env.TZ = "Europe/Berlin";
const now = new Date("2026-12-12T18:00:00Z");

test("the compact form calculates local times and explicit multi-day ranges", () => {
  const interval = manualInterval(
    "2026-12-10",
    "12:34",
    "2026-12-10",
    "14:04",
    now,
  );
  assert.equal(interval.seconds, 5400);
  assert.equal(interval.startedAt, "2026-12-10T11:34:00.000Z");
  assert.equal(
    manualInterval("2026-12-09", "10:00", "2026-12-10", "11:00", now).seconds,
    90000,
  );
});

test("overnight suggestions move forward by a calendar day", () => {
  assert.equal(suggestedEndDate("2026-12-31", "23:30", "00:15"), "2027-01-01");
  assert.equal(suggestedEndDate("2026-12-10", "09:00", "10:00"), "2026-12-10");
  assert.equal(
    manualInterval("2026-12-10", "23:30", "2026-12-11", "00:15", now).seconds,
    2700,
  );
});

test("the compact form allows a future end but rejects a future start", () => {
  assert.equal(
    manualInterval("2026-12-12", "18:00", "2026-12-13", "01:00", now).seconds,
    7 * 3600,
  );
  assert.throws(() =>
    manualInterval("2026-12-13", "10:00", "2026-12-13", "11:00", now),
  );
});

test("the compact form validates zero, reversed and nonexistent local times", () => {
  assert.throws(() =>
    manualInterval("2026-12-10", "10:00", "2026-12-10", "10:00", now),
  );
  assert.throws(() =>
    manualInterval("2026-12-10", "11:00", "2026-12-10", "10:00", now),
  );
  assert.throws(() =>
    manualInterval("2026-02-30", "10:00", "2026-02-30", "11:00", now),
  );
  assert.throws(() =>
    manualInterval("2026-03-29", "02:30", "2026-03-29", "04:00", now),
  );
  assert.equal(
    manualInterval("2026-03-29", "01:30", "2026-03-29", "03:30", now).seconds,
    3600,
  );
});
