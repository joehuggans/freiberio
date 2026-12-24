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
export function localInput(value: string | Date) {
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}
export function localDate(value: Date) {
  return localInput(value).slice(0, 10);
}

export function inputTimestamp(value: string, original?: string | null) {
  return original && value === localInput(original)
    ? original
    : new Date(value).toISOString();
}
