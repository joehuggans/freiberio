/**
 * @file Home summaries over grouped time entries from the unlocked workspace.
 * Estimated earnings use current rates per currency. Accounting reports use separate
 * ledger events.
 */

import { effectiveRate, type CurrencyCode, type VatFrequency } from "./billing";
import type { ReviewCounts, Status } from "./types";
import type { TaxReminder } from "./tax-reminders";

export type DashboardPeriod = {
  yearStart: string;
  monthStart: string;
  monthEnd: string;
};

/** Match the browser-local entry dates used by the tracker and reports. */
export function dashboardPeriod(now: Date): DashboardPeriod {
  const year = now.getFullYear(),
    month = now.getMonth();
  return {
    yearStart: new Date(year, 0, 1).toISOString(),
    monthStart: new Date(year, month, 1).toISOString(),
    monthEnd: new Date(year, month + 1, 1).toISOString(),
  };
}

export type WorkGroup = {
  projectId: string;
  status: Status;
  _sum: { durationSeconds: number | null };
  _count: number;
};
type ProjectRate = {
  id: string;
  currencyCode: CurrencyCode;
  hourlyRateMinor: number | null;
  client: { billingCurrency: CurrencyCode; hourlyRateMinor: number | null };
};
export type WorkSummary = {
  earnings: { currencyCode: CurrencyCode; amountMinor: number }[];
  trackedSeconds: number;
  billableSeconds: number;
  missingRateSeconds: number;
  entryCount: number;
};

/**
 * Aggregate billable seconds by project before pricing. Count missing-rate time
 * explicitly so an incomplete estimate is distinguishable from zero earnings.
 */
export function summarizeWork(
  groups: WorkGroup[],
  projects: ProjectRate[],
  defaults: {
    currencyCode: CurrencyCode;
    defaultHourlyRateMinor: number | null;
  } | null,
): WorkSummary {
  const summary: WorkSummary = {
    earnings: [],
    trackedSeconds: 0,
    billableSeconds: 0,
    missingRateSeconds: 0,
    entryCount: 0,
  };
  const secondsByProject = new Map<string, number>();
  const projectRates = new Map(
    projects.map((project) => [project.id, project]),
  );
  for (const group of groups) {
    const seconds = group._sum.durationSeconds ?? 0;
    summary.trackedSeconds += seconds;
    summary.entryCount += group._count;
    // Earnings estimate work performed at today's rates. Billed and
    // reserved time still count here. Ready-to-invoice has its own filter.
    if (group.status === "NON_BILLABLE") continue;
    summary.billableSeconds += seconds;
    secondsByProject.set(
      group.projectId,
      (secondsByProject.get(group.projectId) ?? 0) + seconds,
    );
  }
  const amounts = new Map<CurrencyCode, bigint>();
  for (const [projectId, seconds] of secondsByProject) {
    const project = projectRates.get(projectId);
    const rate =
      project &&
      effectiveRate(project.currencyCode, {
        project: project.hourlyRateMinor,
        client: {
          amount: project.client.hourlyRateMinor,
          currency: project.client.billingCurrency,
        },
        business: defaults
          ? {
              amount: defaults.defaultHourlyRateMinor,
              currency: defaults.currencyCode,
            }
          : undefined,
      });
    if (!project || !rate) {
      summary.missingRateSeconds += seconds;
      continue;
    }
    // Estimate each project's work once, rounding half-up in its own currency.
    const amount = (BigInt(seconds) * BigInt(rate.amount) + 1800n) / 3600n;
    amounts.set(
      project.currencyCode,
      (amounts.get(project.currencyCode) ?? 0n) + amount,
    );
  }
  summary.earnings = [...amounts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currencyCode, amount]) => {
      const amountMinor = Number(amount);
      if (!Number.isSafeInteger(amountMinor))
        throw new Error("Earnings exceed the supported range.");
      return { currencyCode, amountMinor };
    });
  return summary;
}

export type DashboardData = ReviewCounts & {
  month: WorkSummary;
  year: WorkSummary;
  readyToInvoice: { seconds: number; count: number };
  draftCount: number;
  draftTotals: { currencyCode: CurrencyCode; subtotalMinor: number }[];
  drafts: {
    id: string;
    clientName: string;
    currencyCode: CurrencyCode;
    subtotalMinor: number;
    totalMinor: number | null;
    updatedAt: string;
  }[];
  taxReminders: (TaxReminder & { daysUntil: number })[];
  vatFrequency: VatFrequency;
};
