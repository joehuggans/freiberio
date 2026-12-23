import { z } from "zod";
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
import { finance } from "../ledger-validation";
import { bankBalances } from "../ledger";
import { summary as taxSummary } from "../accounting";
import { summarizeWork } from "../dashboard";
import { type CurrencyCode } from "../billing";
import { nextTaxReminders } from "../tax-reminders";
import {
  workspaceRead,
  workspaceWrite,
  entryGroups,
  invalid,
} from "./workspace";
import { bankWrite } from "./bank";
import { invoicesRead, invoicesWrite } from "./invoices";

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
        ...data.businessProfile,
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
  const books = finance(data);
  const allocated = bankBalances(books.ledger);
  return {
    bankToClassify: books.rows.filter((row) =>
      (allocated.get(row.id) ?? 0) < Math.abs(row.amountMinor),
    ).length,
    taxToReview: taxSummary(books, "").pending.length,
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
      return Response.json({ profile: data.businessProfile });
    case "/api/dashboard":
      return Response.json(dashboard(data, url.searchParams, locale));
    default:
      invalid("Invalid request.", 404);
  }
}
export function writeData(
  snapshot: WorkspaceBackup,
  path: string,
  input: unknown,
) {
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
      const profile = section
        ? profileSectionSchemas[section].parse(body.fields)
        : businessProfileSchema.parse(body);
      data.businessProfile = {
        ...current,
        ...profile,
        vatFrequency:
          "vatFrequency" in profile
            ? (profile.vatFrequency ?? current.vatFrequency)
            : current.vatFrequency,
        updatedAt: new Date().toISOString(),
      };
      const saved = data.businessProfile;
      if (!saved.logo) delete saved.logo;
      if (saved.numbering) {
        if (current.numbering && saved.numbering.next < current.numbering.next)
          invalid("The next invoice number cannot move backwards.");
        if (data.version === 1) data.version = 2;
      }
      result = { profile: data.businessProfile };
      break;
    }
    default:
      invalid("Invalid request.", 404);
  }
  return { backup: parseWorkspaceBackup(data), result };
}
