/**
 * @file Effective dates for business details and tax settings. Invoice issue and
 * reporting must resolve the date they are describing, since the latest flat fields
 * can include a scheduled change.
 */

import { z } from "zod";
import { berlinDay } from "./invoice-number";
import type { Finance } from "./ledger";

// A null start is the original, undated profile. No history is invented when
// opening a backup. Each section changes independently of the other sections.
export const detailsFields = {
  legalName: z.string().max(200),
  tradingName: z.string().max(200),
  email: z.string().max(254),
  phone: z.string().max(50),
  addressLine1: z.string().max(200),
  addressLine2: z.string().max(200),
  postalCode: z.string().max(20),
  city: z.string().max(100),
  countryCode: z.string().max(2),
};
export const taxFields = {
  taxNumber: z.string().max(50),
  vatId: z.string().max(50),
  vatStatus: z.enum(["NOT_SET", "REGULAR", "SMALL_BUSINESS", "OTHER_EXEMPT"]),
  vatFrequency: z.enum(["NOT_SET", "MONTHLY", "QUARTERLY", "YEARLY"]),
};
const details = z.object(detailsFields);
const tax = z.object(taxFields);

type Dated<T> = { from: string | null; values: T };

/**
 * Require an undated baseline followed by strictly increasing ISO dates. This
 * guarantees a unique answer for any as-of lookup.
 */
function timeline<T extends z.ZodType>(schema: T) {
  return z.array(z.strictObject({ from: z.iso.date().nullable(), values: schema }))
    .min(2).max(1000).refine((versions) =>
      versions.every(({ from }, i) => i === 0 ? from === null :
        from !== null && from > (versions[i - 1].from ?? "")));
}

export const profileHistorySchema = z.strictObject({
  details: timeline(details.strict()).optional(),
  tax: timeline(tax.strict()).optional(),
});

export type ProfileHistory = z.infer<typeof profileHistorySchema>;
export type DatedSection = keyof ProfileHistory;
type Profile = z.infer<typeof details> & z.infer<typeof tax> & { history?: ProfileHistory };

function asOf<T>(entries: Dated<T>[] | undefined, date: string) {
  return entries?.findLast((entry) => !entry.from || entry.from <= date)?.values;
}

/**
 * Return a copy with the two independently dated sections resolved for the requested
 * day. Older profiles without history use the flat fields.
 */
export function profileOn<T extends Profile>(profile: T, date = berlinDay()): T {
  return {
    ...profile,
    ...asOf(profile.history?.details, date),
    ...asOf(profile.history?.tax, date),
  };
}

/**
 * Identify sections with existing settings that require an effective date on edit.
 * The initial undated values form the baseline.
 */
export function hasSettings(profile: Profile, section: DatedSection) {
  if (profile.history?.[section]) return true;
  return section === "details"
    ? !!profile.legalName
    : profile.vatStatus !== "NOT_SET" || profile.vatFrequency !== "NOT_SET" ||
        !!profile.vatId || !!profile.taxNumber;
}

/**
 * Preserve the original settings as the baseline on the first change. Replacing an
 * effective date leaves later scheduled versions in place.
 */
function record<T extends object>(
  prior: Dated<T>[] | undefined, original: T, values: T, date: string,
) {
  const versions = prior ?? [{ from: null, values: original }];
  const active = asOf(versions, date)!;
  if (Object.keys(values).every((key) => values[key as keyof T] === active[key as keyof T]))
    return prior;
  return [...versions.filter((v) => v.from !== date), { from: date, values }]
    .sort((a, b) => (a.from ?? "").localeCompare(b.from ?? ""));
}

/**
 * Store the latest version in the flat fields for format compatibility. Every
 * date-aware reader resolves the timeline, including future changes.
 * @param next - Mutable candidate profile. Receives the updated history and latest
 *   field values.
 */
export function saveProfileHistory(
  current: Profile, next: Profile, section: string | undefined, effectiveFrom?: string,
) {
  const history = { ...current.history };
  const date = effectiveFrom ?? berlinDay();
  if ((!section || section === "details") && (effectiveFrom || hasSettings(current, "details"))) {
    history.details = record(history.details, details.parse(current), details.parse(next), date);
    Object.assign(next, history.details?.at(-1)?.values);
  }
  if ((!section || section === "tax") && (effectiveFrom || hasSettings(current, "tax"))) {
    history.tax = record(history.tax, tax.parse(current), tax.parse(next), date);
    Object.assign(next, history.tax?.at(-1)?.values);
  }
  if (history.tax || history.details) next.history = history;
}

/**
 * Check the duplicate flat values against the end of both timelines during workspace
 * validation.
 */
export function matchesLatest(profile: Profile) {
  const latest = profileOn(profile, "9999-12-31");
  return [...Object.keys(detailsFields), ...Object.keys(taxFields)].every((key) =>
    profile[key as keyof Profile] === latest[key as keyof Profile]);
}

export type TaxDefaults = Pick<Profile, "vatStatus" | "vatFrequency">;
export type TaxTimeline = Dated<TaxDefaults>[];

/**
 * Resolve the reporting defaults in effect on the event date, falling back to the
 * undated settings on older workspaces.
 */
export function taxSettingsOn(data: Pick<Finance, "status" | "vatFrequency" | "taxHistory">, date: string) {
  return (date && asOf(data.taxHistory, date)) ||
    { vatStatus: data.status, vatFrequency: data.vatFrequency };
}

/**
 * Include settings carried into January as well as changes during the year. Callers
 * must allow the same setting to appear more than once.
 */
export function settingsInYear(data: Finance, year: number) {
  return [
    taxSettingsOn(data, year + "-01-01"),
    ...(data.taxHistory ?? []).filter((v) => v.from?.startsWith(year + "-")).map((v) => v.values),
  ];
}
