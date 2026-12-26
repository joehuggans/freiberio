/**
 * @file Exercise portable workspace validation across historical formats, including
 * relationship integrity, invoice snapshots and running timer constraints.
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
  parseWorkspaceBackup,
  readWorkspaceBackup,
} from "../../src/lib/workspace-backup";
import { exampleBackup } from "../fixtures/workspace-backup";

test("portable backup preserves complete business data and invoice snapshots", () => {
  const backup = exampleBackup();
  assert.deepEqual(readWorkspaceBackup(JSON.stringify(backup)), backup);
  // Current rates/currencies and historical snapshots are independent.
  backup.projects[0].currencyCode = "EUR";
  backup.projects[0].hourlyRateMinor = 9000;
  backup.invoices[0].lines[0].vatRateBasisPoints = 1600;
  assert.deepEqual(parseWorkspaceBackup(backup), backup);
});

test("backup validation rejects unknown formats, omitted fields and authentication data", () => {
  assert.throws(() => readWorkspaceBackup("not JSON"));
  assert.throws(() => parseWorkspaceBackup({ ...exampleBackup(), version: 2 }));
  const incomplete = { ...exampleBackup(), entries: undefined };
  assert.throws(() => parseWorkspaceBackup(incomplete));
  assert.throws(() =>
    parseWorkspaceBackup({ ...exampleBackup(), accounts: [] }),
  );
  const owned = exampleBackup();
  Object.assign(owned.clients[0], { workspaceId: "foreign-workspace" });
  assert.throws(() => parseWorkspaceBackup(owned));
});

test("backup validation refuses broken relationships and duplicate time reservations", () => {
  for (const corrupt of [
    (data: ReturnType<typeof exampleBackup>) => {
      data.clients = [];
    },
    (data: ReturnType<typeof exampleBackup>) => {
      data.projects = [];
    },
    (data: ReturnType<typeof exampleBackup>) => {
      data.entries = [];
    },
    (data: ReturnType<typeof exampleBackup>) => {
      data.invoices = [];
    },
    (data: ReturnType<typeof exampleBackup>) => {
      data.entries[0].invoiceLineId = null;
    },
    (data: ReturnType<typeof exampleBackup>) => {
      data.entries[0].status = "BILLED";
    },
    (data: ReturnType<typeof exampleBackup>) => {
      data.invoices[0].totalMinor!++;
    },
    (data: ReturnType<typeof exampleBackup>) => {
      data.invoices[0].lines[0].trackedSeconds = 1;
    },
    (data: ReturnType<typeof exampleBackup>) => {
      data.invoices[0].lines[0].sourceEntries = [];
    },
    (data: ReturnType<typeof exampleBackup>) => {
      data.entries.push({ ...data.entries[0] });
    },
    (data: ReturnType<typeof exampleBackup>) => {
      data.invoices[0].lines[0].sourceEntries.push({
        ...data.invoices[0].lines[0].sourceEntries[0],
      });
    },
  ]) {
    const data = exampleBackup();
    corrupt(data);
    assert.throws(() => parseWorkspaceBackup(data));
  }
});

test("backups preserve running timers, reject multiple timers and retain subsecond entries", () => {
  const data = exampleBackup();
  data.entries.push({
    ...data.entries[0],
    id: "running",
    endedAt: null,
    durationSeconds: null,
    invoiceLineId: null,
  });
  assert.deepEqual(parseWorkspaceBackup(data), data);
  data.entries.push({ ...data.entries[1], id: "running-again" });
  assert.throws(() => parseWorkspaceBackup(data));
  data.entries.pop();
  data.entries[1].endedAt = "2026-12-01T10:00:00.500Z";
  data.entries[1].durationSeconds = 1;
  assert.deepEqual(parseWorkspaceBackup(data), data);
});

test("earlier backups with empty drafts retain nullable totals during restore", () => {
  const backup = exampleBackup();
  backup.invoices[0].lines = [];
  backup.invoices[0].subtotalMinor = 0;
  backup.invoices[0].vatMinor = null;
  backup.invoices[0].totalMinor = null;
  backup.entries.forEach((entry) => {
    entry.invoiceLineId = null;
  });
  assert.deepEqual(parseWorkspaceBackup(backup), backup);
});
