/**
 * @file View data shared by the unlocked workspace and React components. See
 * workspace-backup.ts for the persisted shape and profile-history.ts for
 * date-specific settings.
 */

import type { CurrencyCode, VatFrequency } from "./billing";

export type Status = "NON_BILLABLE" | "UNBILLED" | "BILLED";
export type Client = {
  id: string;
  name: string;
  email: string | null;
  notes: string;
  billingName: string;
  billingCurrency: CurrencyCode;
  hourlyRateMinor: number | null;
  addressLine1: string;
  addressLine2: string;
  postalCode: string;
  city: string;
  countryCode: string;
  vatId: string;
  archived: boolean;
  _count: { projects: number };
};
export type Project = {
  id: string;
  name: string;
  clientId: string;
  color: string;
  billable: boolean;
  hourlyRateMinor: number | null;
  currencyCode: CurrencyCode;
  archived: boolean;
  client: Client;
  _count: { entries: number };
};
export type Entry = {
  id: string;
  description: string;
  status: Status;
  projectId: string;
  project: Project;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  invoiceLine: { invoiceId: string } | null;
};
export type ReviewCounts = {
  bankToClassify: number;
  taxToReview: number;
};

/**
 * A selected view of tracker results, related entities and review counts. Finance and
 * bank rows are optional, so absence need not mean an empty ledger.
 */
export type Data = ReviewCounts & {
  finance?: import("./ledger").Finance;
  transactions?: import("./bank").BankTransaction[];
  defaultHourlyRateMinor: number | null;
  defaultCurrencyCode: CurrencyCode;
  entries: Entry[];
  count: number;
  clients: Client[];
  projects: Project[];
  running: Entry | null;
  groups: {
    status: Status;
    _sum: { durationSeconds: number | null };
    _count: number;
  }[];
  draftSeconds: number;
  projectTotals: {
    projectId: string;
    _sum: { durationSeconds: number | null };
  }[];
  todaySeconds: number;
  weekSeconds: number;
};
export type BusinessProfile = {
  history?: import("./profile-history").ProfileHistory;
  numbering?: import("./invoice-number").Numbering;
  logo?: string;
  legalName: string;
  tradingName: string;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2: string;
  postalCode: string;
  city: string;
  countryCode: string;
  taxNumber: string;
  vatId: string;
  vatStatus: "NOT_SET" | "REGULAR" | "SMALL_BUSINESS" | "OTHER_EXEMPT";
  vatFrequency: VatFrequency;
  currencyCode: CurrencyCode;
  accountHolder: string;
  iban: string;
  bic: string;
  defaultHourlyRateMinor: number | null;
  paymentTermsDays: number;
};

export const statusLabels = {
  NON_BILLABLE: "Non-billable",
  UNBILLED: "Billable",
  BILLED: "Billed",
} as const;

export function formatDuration(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function hours(seconds: number, locale: "en" | "de" = "en") {
  const h = Math.floor(seconds / 3600),
    m = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
  return locale === "de" ? `${h} Std. ${m} Min.` : `${h}h ${m}m`;
}

/**
 * Build a local datetime input value using the offset at the event, which may differ
 * from today's offset.
 */
export function localInput(value: string | Date) {
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}

export function localDate(value: Date) {
  return localInput(value).slice(0, 10);
}

/**
 * Reuse the original instant on an unchanged field. Re-parsing a displayed time can
 * discard milliseconds or select the other offset in a repeated hour.
 */
export function inputTimestamp(value: string, original?: string | null) {
  return original && value === localInput(original)
    ? original
    : new Date(value).toISOString();
}
