/**
 * @file Local client, project and time-entry operations. Reads also assemble filtered
 * report data. Writes run on the private copy supplied by data.ts. Server-side
 * account resolution lives in lib/workspace.ts.
 */

import { finance } from "../ledger-validation";
import { summary as taxSummary } from "../accounting";
import { z } from "zod";
import { type WorkspaceBackup } from "../workspace-backup";
import {
  clientSchema,
  projectSchema,
  startSchema,
  timerStartSchema,
  manualSchema,
  editSchema,
  idsSchema,
  statusSchema,
  duration,
  csvCell,
} from "../validation";
import { monetaryRateSchema } from "../billing-validation";
import { nextProjectColor } from "../project-colors";
import { statusLabels, type ReviewCounts } from "../types";
import { translator, type Locale } from "../i18n";

/**
 * A domain failure with an HTTP-style status. workspaceRequest translates it into a
 * local error response for callers.
 */
export class DataError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/**
 * Abort the current operation with a client-facing error and optional status. No
 * partial candidate should be published.
 */
export function invalid(message: string, status = 400): never {
  throw new DataError(message, status);
}

export const idSchema = z.string().min(1).max(100);

export const nowISO = () => new Date().toISOString();

const sameName = (a: string, b: string) =>
  a.localeCompare(b, "en", { sensitivity: "base" }) === 0;

const duplicate = () =>
  invalid(
    "That name already exists, or you already have a timer running.",
    409,
  );

type Snapshot = WorkspaceBackup;
type Entry = Snapshot["entries"][number];

/**
 * Expand a validated time entry with its project, client and optional invoice
 * reference for the UI.
 */
export function withRelations(data: Snapshot, entry: Entry) {
  const project = data.projects.find((p) => p.id === entry.projectId)!;
  const invoice = data.invoices.find((i) =>
    i.lines.some((l) => l.id === entry.invoiceLineId),
  );
  return {
    ...entry,
    project: {
      ...project,
      client: data.clients.find((c) => c.id === project.clientId)!,
    },
    invoiceLine: invoice ? { invoiceId: invoice.id } : null,
  };
}

/**
 * Aggregate entry count and stored seconds by project and status. A running entry
 * with no duration contributes zero seconds.
 */
export function entryGroups(entries: Entry[]) {
  const groups = new Map<
    string,
    {
      projectId: string;
      status: Entry["status"];
      _sum: { durationSeconds: number };
      _count: number;
    }
  >();
  for (const e of entries) {
    const key = `${e.projectId}:${e.status}`;
    const group = groups.get(key) ?? {
      projectId: e.projectId,
      status: e.status,
      _sum: { durationSeconds: 0 },
      _count: 0,
    };
    group._sum.durationSeconds += e.durationSeconds ?? 0;
    group._count++;
    groups.set(key, group);
  }
  return [...groups.values()];
}

// Reads share an immutable unlocked snapshot. A save, restore or remote
// revision replaces it. Retain only the counts between reads of that snapshot.
const countsBySnapshot = new WeakMap<Snapshot, ReviewCounts>();

/**
 * Cache workspace-wide counts by snapshot identity. Replacing the snapshot
 * invalidates this lookup. Mutating a previously counted object in place would leave
 * stale counts.
 */
export function reviewCounts(data: Snapshot): ReviewCounts {
  const cached = countsBySnapshot.get(data);
  if (cached) return cached;
  const { toClassify, pending } = taxSummary(finance(data), "");
  const counts = { bankToClassify: toClassify.length, taxToReview: pending.length };
  countsBySnapshot.set(data, counts);
  return counts;
}

/**
 * Build the requested workspace view. Time totals and CSV use the complete filtered
 * selection before pagination.
 */
export function workspaceRead(
  data: Snapshot,
  s: URLSearchParams,
  locale: Locale,
): Response {
  const date = (key: string) =>
    s.get(key) ? z.iso.datetime().parse(s.get(key)) : undefined;
  const from = date("from"),
    to = date("to"),
    today = date("today"),
    week = date("week");
  if (from && to && Date.parse(from) >= Date.parse(to))
    invalid("Choose a valid date range.");
  const page = z.coerce
    .number()
    .int()
    .min(1)
    .max(100000)
    .parse(s.get("page") || 1);
  const status = s.get("status")
    ? statusSchema.parse(s.get("status"))
    : undefined;
  // Assign the whole duration to the start instant in [from, to). Filter
  // once so totals and CSV cover the full selection before pagination.
  const entries = data.entries
    .filter((e) => {
      const project = data.projects.find((p) => p.id === e.projectId)!;
      return (
        !(s.get("completed") === "true" && !e.endedAt) &&
        (!s.get("project") || e.projectId === s.get("project")) &&
        (!s.get("client") || project.clientId === s.get("client")) &&
        (!s.get("q") ||
          e.description
            .toLocaleLowerCase()
            .includes(s.get("q")!.slice(0, 200).toLocaleLowerCase())) &&
        (!status || e.status === status) &&
        (!from || Date.parse(e.startedAt) >= Date.parse(from)) &&
        (!to || Date.parse(e.startedAt) < Date.parse(to))
      );
    })
    .sort(
      (a, b) =>
        b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id),
    );
  if (s.get("export") === "csv") {
    const t = translator(locale);
    const rows = [
      [
        t("Description"),
        t("Client"),
        t("Project"),
        t("Billing status"),
        t("Start (UTC)"),
        t("End (UTC)"),
        t("Duration (seconds)"),
      ],
      ...entries.map((entry) => {
        const e = withRelations(data, entry);
        return [
          e.description,
          e.project.client.name,
          e.project.name,
          t(statusLabels[e.status]),
          e.startedAt,
          e.endedAt ?? "",
          e.durationSeconds ?? "",
        ];
      }),
    ];
    return new Response(
      "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n"),
      { headers: { "Content-Type": "text/csv; charset=utf-8" } },
    );
  }
  const complete = entries.filter((e) => e.endedAt);
  const groups = statusSchema.options
    .map((status) => {
      const rows = complete.filter((e) => e.status === status);
      return {
        status,
        _sum: {
          durationSeconds: rows.reduce(
            (a, e) => a + (e.durationSeconds ?? 0),
            0,
          ),
        },
        _count: rows.length,
      };
    })
    .filter((g) => g._count);
  const totals = new Map<string, number>();
  complete.forEach((e) =>
    totals.set(
      e.projectId,
      (totals.get(e.projectId) ?? 0) + (e.durationSeconds ?? 0),
    ),
  );
  const sumSince = (start: string) =>
    data.entries
      .filter((e) => e.endedAt && Date.parse(e.startedAt) >= Date.parse(start))
      .reduce((a, e) => a + (e.durationSeconds ?? 0), 0);
  return Response.json({
    entries: entries
      .slice((page - 1) * 50, page * 50)
      .map((e) => withRelations(data, e)),
    count: entries.length,
    clients: [...data.clients]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => ({
        ...c,
        _count: {
          projects: data.projects.filter((p) => p.clientId === c.id).length,
        },
      })),
    projects: [...data.projects]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({
        ...p,
        client: data.clients.find((c) => c.id === p.clientId),
        _count: {
          entries: data.entries.filter((e) => e.projectId === p.id).length,
        },
      })),
    running: data.entries.find((e) => !e.endedAt)
      ? withRelations(
          data,
          data.entries.find((e) => !e.endedAt)!,
        )
      : null,
    groups,
    draftSeconds: complete.reduce(
      (sum, e) =>
        sum +
        (e.status === "UNBILLED" && e.invoiceLineId
          ? (e.durationSeconds ?? 0)
          : 0),
      0,
    ),
    projectTotals: [...totals]
      .sort((a, b) => b[1] - a[1])
      .map(([projectId, seconds]) => ({
        projectId,
        _sum: { durationSeconds: seconds },
      })),
    ...reviewCounts(data),
    finance: s.has("bank") ? finance(data) : undefined,
    transactions: s.has("bank") ? (data.transactions ?? []) : undefined,
    todaySeconds: sumSince(
      today ?? new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString(),
    ),
    weekSeconds: sumSince(
      week ?? new Date(Date.now() - 7 * 86400_000).toISOString(),
    ),
    defaultHourlyRateMinor:
      data.businessProfile?.defaultHourlyRateMinor ?? null,
    defaultCurrencyCode: data.businessProfile?.currencyCode ?? "GBP",
  });
}

/**
 * Mutate the caller’s private copy. A linked invoice line protects its source time
 * from editing or deletion. Saving client and project fields relies on the enclosing
 * save for revision checks.
 * @throws DataError for an invalid transition or missing target.
 */
export function workspaceWrite(data: Snapshot, input: unknown) {
  const body = z.record(z.string(), z.unknown()).parse(input);
  const id = () => idSchema.parse(body.id);
  const timestamp = nowISO();
  function project(projectId: string, allowArchived = false) {
    const p = data.projects.find((p) => p.id === projectId);
    if (!p) invalid("Choose a project from your workspace.");
    if (
      !allowArchived &&
      (p.archived || data.clients.find((c) => c.id === p.clientId)!.archived)
    )
      invalid("Choose an active project and client.");
    return p;
  }
  switch (body.action) {
    case "save-client": {
      const { id: clientId, hourlyRate, ...fields } = clientSchema.parse(body);
      if (fields.billingCurrency !== undefined && hourlyRate === undefined)
        invalid("Confirm the hourly rate when changing currency.");
      const rate =
        hourlyRate !== undefined
          ? monetaryRateSchema.parse({
              hourlyRate,
              currencyCode: fields.billingCurrency,
            }).hourlyRateMinor
          : undefined;
      if (
        data.clients.some(
          (c) => c.id !== clientId && sameName(c.name, fields.name),
        )
      )
        duplicate();
      const existing = data.clients.find((c) => c.id === clientId);
      if (clientId && !existing) invalid("This item no longer exists.", 404);
      // This checks existence only. A stale form can overwrite newer client fields if
      // the tab refreshed its snapshot while the form stayed open. See
      // docs/codebase-review.md#confirmed-lost-edit-in-two-tabs.
      if (existing)
        Object.assign(
          existing,
          fields,
          rate === undefined ? {} : { hourlyRateMinor: rate },
        );
      else
        data.clients.push({
          id: crypto.randomUUID(),
          createdAt: timestamp,
          billingName: "",
          addressLine1: "",
          addressLine2: "",
          postalCode: "",
          city: "",
          countryCode: "",
          vatId: "",
          archived: false,
          hourlyRateMinor: rate ?? null,
          ...fields,
          billingCurrency:
            fields.billingCurrency ??
            data.businessProfile?.currencyCode ??
            "GBP",
        });
      break;
    }
    case "save-project": {
      const {
        id: projectId,
        hourlyRate,
        currencyCode,
        color,
        ...fields
      } = projectSchema.parse(body);
      if (currencyCode !== undefined && hourlyRate === undefined)
        invalid("Confirm the hourly rate when changing currency.");
      const rate =
        hourlyRate !== undefined
          ? monetaryRateSchema.parse({ hourlyRate, currencyCode })
          : {};
      const client = data.clients.find((c) => c.id === fields.clientId);
      if (!client) invalid("Choose a client from your workspace.");
      const existing = data.projects.find((p) => p.id === projectId);
      if (projectId && !existing) invalid("Project not found.");
      if (
        data.projects.some(
          (p) =>
            p.id !== projectId &&
            p.clientId === client.id &&
            sameName(p.name, fields.name),
        )
      )
        duplicate();
      if (existing) {
        if (
          existing.clientId !== client.id &&
          data.entries.some((e) => e.projectId === existing.id)
        )
          invalid(
            "A project with time entries cannot be moved to another client.",
          );
        Object.assign(
          existing,
          fields,
          rate,
          color === undefined ? {} : { color },
        );
      } else {
        if (client.archived) invalid("Choose an active client.");
        data.projects.push({
          id: crypto.randomUUID(),
          createdAt: timestamp,
          archived: false,
          currencyCode: client.billingCurrency,
          hourlyRateMinor: null,
          ...fields,
          ...rate,
          color: nextProjectColor(data.projects.map((p) => p.color)),
        });
      }
      break;
    }
    case "archive-client":
    case "archive-project": {
      const itemId = id(),
        archived = z.boolean().parse(body.archived);
      const client = body.action === "archive-client";
      if (
        archived &&
        data.entries.some(
          (e) =>
            !e.endedAt &&
            (client
              ? project(e.projectId, true).clientId === itemId
              : e.projectId === itemId),
        )
      )
        invalid("Stop the running timer before archiving.");
      const item = client
        ? data.clients.find((c) => c.id === itemId)
        : data.projects.find((p) => p.id === itemId);
      if (!item) invalid("This item no longer exists.", 404);
      item.archived = archived;
      break;
    }
    case "start":
    case "manual": {
      if (body.action === "start" && data.entries.some((e) => !e.endedAt))
        duplicate();
      const fields =
        body.action === "start"
          ? startSchema.parse(body)
          : manualSchema.parse(body);
      project(fields.projectId);
      const startedAt = fields.startedAt ?? timestamp;
      const endedAt =
        "endedAt" in fields ? z.iso.datetime().parse(fields.endedAt) : null;
      data.entries.push({
        ...fields,
        id: crypto.randomUUID(),
        createdAt: timestamp,
        updatedAt: timestamp,
        startedAt,
        endedAt,
        durationSeconds: endedAt ? duration(startedAt, endedAt) : null,
        invoiceLineId: null,
      });
      break;
    }
    case "set-start": {
      const itemId = id();
      const entry = data.entries.find((e) => e.id === itemId && !e.endedAt);
      if (!entry) invalid("This timer has already been stopped.");
      if (entry.invoiceLineId)
        invalid("Remove this time from its invoice draft before editing it.");
      entry.startedAt = timerStartSchema.parse(body.startedAt);
      entry.updatedAt = timestamp;
      break;
    }
    case "stop": {
      const itemId = id(),
        entry = data.entries.find((e) => e.id === itemId && !e.endedAt);
      if (!entry) invalid("This timer has already been stopped.");
      // The persisted start survives a locked tab. Use elapsed wall time
      // and ensure even an immediate stop reopens as a one-second entry.
      // The 31-day limit on manual edits does not apply when stopping.
      entry.endedAt = new Date(
        Math.max(Date.now(), Date.parse(entry.startedAt) + 1000),
      ).toISOString();
      entry.durationSeconds = Math.max(
        1,
        Math.floor(
          (Date.parse(entry.endedAt) - Date.parse(entry.startedAt)) / 1000,
        ),
      );
      entry.updatedAt = timestamp;
      break;
    }
    case "edit-entry": {
      const { id: entryId, ...fields } = editSchema.parse(body);
      const entry = data.entries.find((e) => e.id === entryId);
      if (!entry) invalid("Time entry not found.");
      if (entry.invoiceLineId)
        invalid("Remove this time from its invoice draft before editing it.");
      project(fields.projectId, fields.projectId === entry.projectId);
      if (!fields.endedAt && entry.endedAt)
        invalid("Use the play button to start a new timer.");
      if (!fields.endedAt && Date.parse(fields.startedAt) > Date.now())
        invalid("A running timer must start in the past.");
      Object.assign(entry, fields, {
        durationSeconds: fields.endedAt
          ? duration(fields.startedAt, fields.endedAt)
          : null,
        updatedAt: timestamp,
      });
      break;
    }
    case "delete-entry": {
      const itemId = id(),
        entry = data.entries.find((e) => e.id === itemId);
      if (!entry) invalid("Time entry not found.", 404);
      if (entry.invoiceLineId)
        invalid("Remove this time from its invoice draft before deleting it.");
      data.entries = data.entries.filter((e) => e.id !== itemId);
      break;
    }
    case "set-status": {
      const ids = idsSchema.parse(body.ids),
        status = statusSchema.parse(body.status);
      const selected = data.entries.filter((e) => ids.includes(e.id));
      if (selected.length !== new Set(ids).size)
        invalid("Select entries from your workspace.");
      if (selected.some((e) => e.invoiceLineId))
        invalid(
          "Remove linked invoice draft lines before changing the billing status of those entries.",
        );
      selected.forEach((e) => {
        e.status = status;
        e.updatedAt = timestamp;
      });
      break;
    }
    default:
      invalid("Unknown action.");
  }
  return { ok: true };
}
