/**
 * @file Local dispatcher behind workspaceRequest. URL paths select in-memory views
 * and commands, including bank and invoice handlers. See docs/architecture.md for the
 * separate encrypted save.
 */

import { z } from "zod";
import { profileOn, saveProfileHistory } from "../profile-history";
import {
  parseWorkspaceBackup,
  type WorkspaceBackup,
} from "../workspace-backup";
import { type Locale } from "../i18n";
import {
  businessProfileSchema,
  emptyBusinessProfile,
  profileSectionSchema,
  profileSectionSchemas,
} from "../billing-validation";
import { summarizeWork } from "../dashboard";
import { type CurrencyCode } from "../billing";
import { nextTaxReminders } from "../tax-reminders";
import {
  workspaceRead,
  reviewCounts,
  workspaceWrite,
  entryGroups,
  invalid,
} from "./workspace";
import { bankWrite } from "./bank";
import { invoicesRead, invoicesWrite } from "./invoices";

/**
 * Assemble the Home view from one snapshot so time, invoice and tax indicators
 * describe the same workspace revision.
 */
function dashboard(
  data: WorkspaceBackup,
  params: URLSearchParams,
  locale: Locale,
) {
  const dates = z
    .object({
      yearStart: z.iso.datetime(),
      monthStart: z.iso.datetime(),
      monthEnd: z.iso.datetime(),
    })
    .parse(Object.fromEntries(params));
  const start = Date.parse(dates.yearStart),
    month = Date.parse(dates.monthStart),
    end = Date.parse(dates.monthEnd);
  if (
    start > month ||
    month >= end ||
    end - start > 367 * 86400_000 ||
    end - month > 32 * 86400_000
  )
    invalid("Choose a valid dashboard period.");
  const now = new Date();
  // Reports and draft selection accept an end entered in advance.
  // Home and invoice issuing both wait for the work to finish.
  const complete = data.entries.filter(
    (e) => e.endedAt && Date.parse(e.endedAt) <= now.getTime(),
  );
  const rates = data.projects.map((p) => {
    const c = data.clients.find((c) => c.id === p.clientId)!;
    return {
      ...p,
      currencyCode: p.currencyCode as CurrencyCode,
      client: {
        billingCurrency: c.billingCurrency as CurrencyCode,
        hourlyRateMinor: c.hourlyRateMinor,
      },
    };
  });
  const defaults = data.businessProfile
    ? {
        ...profileOn(data.businessProfile),
        currencyCode: data.businessProfile.currencyCode as CurrencyCode,
      }
    : null;
  const summary = (from: number) =>
    summarizeWork(
      entryGroups(
        complete.filter(
          (e) =>
            Date.parse(e.startedAt) >= from && Date.parse(e.startedAt) < end,
        ),
      ),
      rates,
      defaults,
    );
  const ready = complete.filter(
    (e) => e.status === "UNBILLED" && !e.invoiceLineId,
  );
  const totals = new Map<string, number>();
  const drafts = data.invoices.filter((i) => !i.issued);
  drafts.forEach((i) =>
    totals.set(
      i.currencyCode,
      (totals.get(i.currencyCode) ?? 0) + i.subtotalMinor,
    ),
  );
  return {
    ...reviewCounts(data),
    month: summary(month),
    year: summary(start),
    readyToInvoice: {
      seconds: ready.reduce((a, e) => a + (e.durationSeconds ?? 0), 0),
      count: ready.length,
    },
    draftCount: drafts.length,
    draftTotals: [...totals]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currencyCode, subtotalMinor]) => ({
        currencyCode,
        subtotalMinor,
      })),
    drafts: drafts
      .sort(
        (a, b) =>
          b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
      )
      .slice(0, 5),
    vatFrequency: defaults?.vatFrequency ?? "NOT_SET",
    taxReminders: nextTaxReminders(now, defaults?.vatFrequency, locale),
  };
}

/**
 * Resolve a local read into a Response. The caller owns refresh, access checks and
 * backup export.
 */
export function readData(
  data: WorkspaceBackup,
  url: URL,
  locale: Locale,
): Response {
  switch (url.pathname) {
    case "/api/workspace":
      return workspaceRead(data, url.searchParams, locale);
    case "/api/invoices":
      return Response.json(invoicesRead(data, url.searchParams));
    case "/api/business-profile":
      return Response.json({ profile: data.businessProfile && profileOn(data.businessProfile) });
    case "/api/dashboard":
      return Response.json(dashboard(data, url.searchParams, locale));
    default:
      invalid("Invalid request.", 404);
  }
}

/**
 * Run a command against an isolated copy and validate relationships before returning.
 * @returns The candidate backup and caller result. Persistence belongs to client.ts.
 */
export function writeData(
  snapshot: WorkspaceBackup,
  path: string,
  input: unknown,
) {
  // Bank owns its clone. Its single-use Undo looks up the previous ledger
  // by object identity, which an extra clone here would discard.
  if (path === "/api/bank") return bankWrite(snapshot, input);
  const data = structuredClone(snapshot);
  let result: unknown;
  switch (path) {
    case "/api/workspace":
      result = workspaceWrite(data, input);
      break;
    case "/api/invoices":
      result = invoicesWrite(data, input);
      break;
    case "/api/business-profile": {
      const current = data.businessProfile ?? emptyBusinessProfile;
      const body = z.record(z.string(), z.unknown()).parse(input);
      const section = profileSectionSchema.optional().parse(body.section);
      const effectiveFrom = z.iso.date().optional().parse(body.effectiveFrom);
      const profile = section
        ? profileSectionSchemas[section].parse(body.fields)
        : businessProfileSchema.parse(body);
      data.businessProfile = {
        ...current,
        ...profile,
        vatFrequency:
          "vatFrequency" in profile
            ? (profile.vatFrequency ?? profileOn(current, effectiveFrom).vatFrequency)
            : current.vatFrequency,
        updatedAt: new Date().toISOString(),
      };
      const saved = data.businessProfile;
      saveProfileHistory(current, saved, section, effectiveFrom);
      if (!saved.logo) delete saved.logo;
      if (saved.numbering) {
        if (current.numbering && saved.numbering.next < current.numbering.next)
          invalid("The next invoice number cannot move backwards.");
        if (data.version === 1) data.version = 2;
      }
      result = { profile: profileOn(saved) };
      break;
    }
    default:
      invalid("Invalid request.", 404);
  }
  return { backup: parseWorkspaceBackup(data), result };
}
