/**
 * @file Generate general calendar reminders for Home using the profile frequency. The
 * linked sources accompany each suggestion. Individual notices and local exceptions
 * need human review.
 */

import { intlLocale, translator, type Locale } from "./i18n";
import type { VatFrequency } from "./billing";

export type TaxReminder = {
  id: string;
  date: string;
  title: string;
  detail: string;
  source: string;
};

const day = 86_400_000;

const iso = (date: Date) => date.toISOString().slice(0, 10);

// Gregorian Easter; used only for nationwide movable public holidays.
function easter(year: number) {
  const a = year % 19,
    b = Math.floor(year / 100),
    c = year % 100;
  const d = Math.floor(b / 4),
    e = b % 4;
  const f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4),
    k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1));
}

/**
 * Advance a copy of the UTC date past weekends and the listed nationwide holidays.
 * Regional holidays are outside this calculation.
 */
export function nextGermanWorkingDay(date: Date): Date {
  const result = new Date(date);
  const holidays = (year: number) =>
    new Set([
      `${year}-01-01`,
      `${year}-05-01`,
      `${year}-10-03`,
      `${year}-12-25`,
      `${year}-12-26`,
      ...[-2, 1, 39, 50].map((offset) =>
        iso(new Date(easter(year).getTime() + offset * day)),
      ),
    ]);
  while (
    [0, 6].includes(result.getUTCDay()) ||
    holidays(result.getUTCFullYear()).has(iso(result))
  ) {
    result.setUTCDate(result.getUTCDate() + 1);
  }
  return result;
}

/**
 * Select general reminders using the Berlin calendar date and VAT frequency. Rules
 * last checked on 13 December 2026. Individual notices, regional holidays, adviser
 * deadlines and permanent extensions require separate checks.
 */
export function nextTaxReminders(
  now: Date,
  vatFrequency: VatFrequency = "NOT_SET",
  locale: Locale = "en",
) {
  const t = translator(locale);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
  }).format(now);
  const year = Number(today.slice(0, 4));
  const candidates: TaxReminder[] = [];
  for (let y = year; y <= year + 1; y++) {
    for (let month = 0; month < 12; month++) {
      const date = iso(nextGermanWorkingDay(new Date(Date.UTC(y, month, 10))));
      const period = new Date(Date.UTC(y, month - 1, 1));
      const monthly = new Intl.DateTimeFormat(intlLocale(locale), {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(period);
      if (vatFrequency === "MONTHLY")
        candidates.push({
          id: "vat-monthly",
          date,
          title: t("Monthly VAT return & payment"),
          detail: t("{period}. No permanent extension included.", {
            period: monthly,
          }),
          source: "https://www.gesetze-im-internet.de/ustg_1980/__18.html",
        });
      if (vatFrequency === "QUARTERLY" && month % 3 === 0)
        candidates.push({
          id: "vat-quarterly",
          date,
          title: t("Quarterly VAT return & payment"),
          detail: t("{period}. No permanent extension included.", {
            period: `Q${Math.floor(period.getUTCMonth() / 3) + 1} ${period.getUTCFullYear()}`,
          }),
          source: "https://www.gesetze-im-internet.de/ustg_1980/__18.html",
        });
      if (month % 3 === 2)
        candidates.push({
          id: "income-tax",
          date,
          title: t("Quarterly income-tax advance payment"),
          detail: t(
            "Only if your Finanzamt has assessed advance payments. Check your notice for the amount.",
          ),
          source: "https://www.gesetze-im-internet.de/estg/__37.html",
        });
    }
    if (vatFrequency !== "NOT_SET")
      candidates.push({
        id: "vat-annual",
        date: iso(nextGermanWorkingDay(new Date(Date.UTC(y, 6, 31)))),
        title: t("{year} annual VAT return (UStE)", { year: y - 1 }),
        detail: t(
          "Standard deadline for a required return filed without a tax adviser or individual extension.",
        ),
        source: "https://www.gesetze-im-internet.de/ao_1977/__149.html",
      });
    candidates.push({
      id: "annual-return",
      date: iso(nextGermanWorkingDay(new Date(Date.UTC(y, 6, 31)))),
      title: t("{year} income-tax return", { year: y - 1 }),
      detail: t(
        "Standard deadline for a required return filed without a tax adviser or individual extension.",
      ),
      source: "https://www.gesetze-im-internet.de/ao_1977/__149.html",
    });
  }
  // Keep the nearest obligation for each tax, including when both share a date.
  const next = new Map<"vat" | "income-tax", TaxReminder>();
  for (const reminder of candidates
    .filter((item) => item.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))) {
    const tax = reminder.id.startsWith("vat-") ? "vat" : "income-tax";
    if (!next.has(tax)) next.set(tax, reminder);
  }
  return [...next.values()].map((reminder) => ({
    ...reminder,
    daysUntil: (Date.parse(reminder.date) - Date.parse(today)) / day,
  }));
}
