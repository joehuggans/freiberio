import type { VatFrequency } from "./billing";

// Select values are period identifiers. The ledger continues to store ISO days.
export function vatPeriod(day: string, frequency: VatFrequency) {
  if (frequency === "YEARLY") return day.slice(0, 4);
  if (frequency === "QUARTERLY")
    return day.slice(0, 4) + "-Q" + Math.ceil(Number(day.slice(5, 7)) / 3);
  return day.slice(0, 7);
}

export function formatVatPeriod(day: string, frequency: VatFrequency, locale: string) {
  const period = vatPeriod(day, frequency);
  if (frequency === "YEARLY") return period;
  if (frequency === "QUARTERLY") return period.slice(5) + " " + period.slice(0, 4);
  return new Date(day + "T00:00:00Z").toLocaleDateString(locale, {
    month: "long", year: "numeric", timeZone: "UTC",
  });
}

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
