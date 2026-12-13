import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { db } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { summarizeWork } from "@/lib/dashboard";
import { getLocale } from "@/lib/locale-server";
import { nextTaxReminders } from "@/lib/tax-reminders";
import type { CurrencyCode } from "@/lib/billing";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });

export async function GET(req: NextRequest) {
  try {
    const ctx = await getWorkspace(req.headers);
    if (!ctx) return json({ error: "Please sign in." }, 401);
    const dates = z
      .object({
        yearStart: z.iso.datetime(),
        monthStart: z.iso.datetime(),
        monthEnd: z.iso.datetime(),
      })
      .parse(Object.fromEntries(req.nextUrl.searchParams));
    const yearStart = new Date(dates.yearStart),
      monthStart = new Date(dates.monthStart),
      monthEnd = new Date(dates.monthEnd);
    if (
      yearStart > monthStart ||
      monthStart >= monthEnd ||
      monthEnd.getTime() - yearStart.getTime() > 367 * 86_400_000 ||
      monthEnd.getTime() - monthStart.getTime() > 32 * 86_400_000
    ) {
      return json({ error: "Choose a valid dashboard period." }, 400);
    }
    const now = new Date();
    const scope = { workspaceId: ctx.workspaceId };
    const completed = { ...scope, endedAt: { not: null, lte: now } };
    const [
      monthGroups,
      yearGroups,
      projects,
      defaults,
      ready,
      drafts,
      draftTotals,
    ] = await db.$transaction(async (tx) =>
      Promise.all([
        tx.timeEntry.groupBy({
          by: ["projectId", "status"],
          where: { ...completed, startedAt: { gte: monthStart, lt: monthEnd } },
          _sum: { durationSeconds: true },
          _count: true,
        }),
        tx.timeEntry.groupBy({
          by: ["projectId", "status"],
          where: { ...completed, startedAt: { gte: yearStart, lt: monthEnd } },
          _sum: { durationSeconds: true },
          _count: true,
        }),
        tx.project.findMany({
          where: scope,
          select: {
            id: true,
            currencyCode: true,
            hourlyRateMinor: true,
            client: {
              select: { billingCurrency: true, hourlyRateMinor: true },
            },
          },
        }),
        tx.businessProfile.findUnique({
          where: scope,
          select: {
            currencyCode: true,
            defaultHourlyRateMinor: true,
            vatFrequency: true,
          },
        }),
        tx.timeEntry.aggregate({
          where: { ...completed, status: "UNBILLED", invoiceLineId: null },
          _sum: { durationSeconds: true },
          _count: true,
        }),
        tx.draftInvoice.findMany({
          where: scope,
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          take: 5,
          select: {
            id: true,
            clientName: true,
            currencyCode: true,
            subtotalMinor: true,
            totalMinor: true,
            updatedAt: true,
          },
        }),
        tx.draftInvoice.groupBy({
          by: ["currencyCode"],
          where: scope,
          _sum: { subtotalMinor: true },
          _count: true,
          orderBy: { currencyCode: "asc" },
        }),
      ]),
    );
    const rates = projects.map((project) => ({
      ...project,
      currencyCode: project.currencyCode as CurrencyCode,
      client: {
        ...project.client,
        billingCurrency: project.client.billingCurrency as CurrencyCode,
      },
    }));
    const billing = defaults && {
      ...defaults,
      currencyCode: defaults.currencyCode as CurrencyCode,
    };
    return json({
      month: summarizeWork(monthGroups, rates, billing),
      year: summarizeWork(yearGroups, rates, billing),
      readyToInvoice: {
        seconds: ready._sum.durationSeconds ?? 0,
        count: ready._count,
      },
      draftCount: draftTotals.reduce((sum, group) => sum + group._count, 0),
      draftTotals: draftTotals.map((group) => ({
        currencyCode: group.currencyCode,
        subtotalMinor: group._sum.subtotalMinor ?? 0,
      })),
      drafts,
      vatFrequency: defaults?.vatFrequency ?? "NOT_SET",
      taxReminders: nextTaxReminders(
        now,
        defaults?.vatFrequency,
        await getLocale(),
      ),
    });
  } catch (error) {
    if (error instanceof ZodError)
      return json({ error: "Choose a valid dashboard period." }, 400);
    console.error("Dashboard request failed.");
    return json(
      { error: "Could not load your home overview. Please try again." },
      500,
    );
  }
}
