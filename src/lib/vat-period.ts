/**
 * @file Bridge the period selector and the exact ISO days stored with review
 * decisions. Use profile-history.ts to resolve the frequency applicable on each day.
 */

import { taxSettingsOn } from "./profile-history";
import type { Finance } from "./ledger";
import type { VatFrequency } from "./billing";

/**
 * Map a ledger day to its year, quarter or month identifier. An unset frequency
 * follows the monthly display path.
 */
export function vatPeriod(day: string, frequency: VatFrequency) {
  if (frequency === "YEARLY") return day.slice(0, 4);
  if (frequency === "QUARTERLY")
    return day.slice(0, 4) + "-Q" + Math.ceil(Number(day.slice(5, 7)) / 3);
  return day.slice(0, 7);
}

/**
 * Format the selected period for display while preserving the original calendar month
 * across time zones.
 */
export function formatVatPeriod(day: string, frequency: VatFrequency, locale: string) {
  const period = vatPeriod(day, frequency);
  if (frequency === "YEARLY") return period;
  if (frequency === "QUARTERLY") return period.slice(5) + " " + period.slice(0, 4);
  return new Date(day + "T00:00:00Z").toLocaleDateString(locale, {
    month: "long", year: "numeric", timeZone: "UTC",
  });
}

/**
 * Prefer a known day within the selected period. Fall back to the first day as a
 * marker only when no source date matches.
 */
export function periodDate(
  period: string,
  frequency: VatFrequency,
  candidates: (string | null | undefined)[],
) {
  const exact = candidates.find((day) => day && vatPeriod(day, frequency) === period);
  if (exact) return exact;
  // Only a manually chosen period with no corresponding source needs a marker.
  if (frequency === "YEARLY") return period + "-01-01";
  if (frequency === "QUARTERLY") {
    const month = (Number(period.slice(-1)) - 1) * 3 + 1;
    return period.slice(0, 4) + "-" + String(month).padStart(2, "0") + "-01";
  }
  return period + "-01";
}

/**
 * A menu may span several filing frequencies. Keep changes within a month addressable
 * and preserve exact dates when returning to an original period.
 */
export function vatPeriodOptions(
  settings: Pick<Finance, "status" | "vatFrequency" | "taxHistory">,
  reference: string,
  value: string | null,
  candidates: (string | null | undefined)[],
) {
  const years = new Set<number>();
  for (const day of [reference, value, ...candidates]) {
    if (!day) continue;
    const year = Number(day.slice(0, 4));
    for (const y of [year - 1, year, year + 1]) if (y > 0 && y <= 9999) years.add(y);
  }
  const days = [...years].flatMap((year) => Array.from({ length: 12 }, (_, i) =>
    String(year).padStart(4, "0") + "-" + String(1 + i).padStart(2, "0") + "-01"));
  for (const { from } of settings.taxHistory ?? [])
    if (from && years.has(Number(from.slice(0, 4)))) days.push(from);

  const options = new Map<string, string>();
  const key = (day: string) => vatPeriod(day, taxSettingsOn(settings, day).vatFrequency);
  for (const day of days.sort()) {
    const period = key(day);
    if (options.has(period)) continue;
    const matches = candidates.filter((candidate) => candidate && key(candidate) === period);
    const frequency = taxSettingsOn(settings, day).vatFrequency;
    options.set(period, periodDate(period, frequency, [...matches, day]));
  }
  return options;
}
