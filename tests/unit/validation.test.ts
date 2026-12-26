/**
 * @file Exercise tracker input boundaries and preservation of elapsed time through
 * edits, including daylight-saving changes and subsecond timestamps.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  duration,
  entrySchema,
  manualSchema,
  csvCell,
} from "../../src/lib/validation";

test("measures real elapsed time across midnight and DST changes", () => {
  const now = new Date("2026-12-12T12:00:00Z");
  assert.equal(
    duration("2026-12-10T23:30:00Z", "2026-12-11T00:15:00Z", now),
    2700,
  );
  assert.equal(
    duration("2026-10-25T00:30:00Z", "2026-10-25T02:30:00Z", now),
    7200,
  );
});
test("allows future ends but rejects future starts, reversed, invalid and excessively long intervals", () => {
  const now = new Date("2026-12-12T12:00:00Z");
  assert.throws(() =>
    duration("2026-12-10T12:00:00Z", "2026-12-10T11:00:00Z", now),
  );
  assert.throws(() => duration("bad", "bad", now));
  assert.equal(
    duration("2026-12-12T11:00:00Z", "2026-12-13T11:00:00Z", now),
    86400,
  );
  assert.throws(() =>
    duration("2026-12-12T12:01:00Z", "2026-12-13T11:00:00Z", now),
  );
  assert.throws(() =>
    duration("2026-10-01T12:00:00Z", "2026-12-10T11:00:00Z", now),
  );
});
test("requires description and project and validates billing state", () => {
  assert.equal(
    entrySchema.safeParse({
      description: "  ",
      projectId: "p1",
      status: "UNBILLED",
    }).success,
    false,
  );
  assert.equal(
    entrySchema.safeParse({
      description: "Work",
      projectId: "",
      status: "UNBILLED",
    }).success,
    false,
  );
  assert.equal(
    entrySchema.safeParse({
      description: "Work",
      projectId: "p1",
      status: "PAID",
    }).success,
    false,
  );
  assert.equal(
    manualSchema.safeParse({
      description: "Work",
      projectId: "p1",
      status: "BILLED",
      startedAt: "2026-12-11T10:00:00Z",
      endedAt: "2026-12-11T11:00:00Z",
    }).success,
    true,
  );
});
test("CSV escaping handles commas, newlines, quotes and formula injection", () => {
  assert.equal(csvCell('A,"B"\nC'), '"A,""B""\nC"');
  assert.equal(csvCell("=SUM(A1:A2)"), '"\'=SUM(A1:A2)"');
  assert.equal(csvCell("@danger"), '"\'@danger"');
});

import { inputTimestamp, localInput } from "../../src/lib/types";

test("editing status preserves the original seconds and milliseconds", () => {
  const original = "2026-12-10T12:34:56.789Z";
  assert.equal(inputTimestamp(localInput(original), original), original);
  assert.notEqual(
    inputTimestamp(localInput("2026-12-10T12:35:10.000Z"), original),
    original,
  );
});
