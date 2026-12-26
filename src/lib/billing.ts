/**
 * @file Shared currency precision, rate inheritance and profile options for project
 * and invoice editors. Monetary rates are integer minor units. Locale affects
 * presentation only.
 */

import { intlLocale, type Locale } from "./i18n";

// Store integer minor units with an ISO currency code; never convert or round silently.
export const MAX_HOURLY_RATE_MINOR = 999_999_999;
export const currencyCodes = [
  "GBP",
  "EUR",
  "USD",
  "CHF",
  "CAD",
  "AUD",
  "NZD",
  "DKK",
  "SEK",
  "NOK",
  "PLN",
  "CZK",
  "JPY",
  "KWD",
  "BHD",
  "OMR",
  "TND",
] as const;

export type CurrencyCode = (typeof currencyCodes)[number];

export function getCurrencyOptions(locale: Locale) {
  const names = new Intl.DisplayNames([locale], { type: "currency" });
  return currencyCodes.map((value) => ({
    value,
    label: `${value} · ${names.of(value)}`,
  }));
}

/**
 * Use the currency's default precision for parsing as well as display. Some supported
 * currencies have no fractional unit.
 */
export function currencyDigits(currency: CurrencyCode) {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
  }).resolvedOptions().maximumFractionDigits!;
}

/**
 * Read a non-negative hourly amount with either decimal mark. Blank means no
 * override. A literal zero is an override.
 * @throws For invalid precision, syntax or rates above the supported maximum.
 */
export function parseHourlyRate(
  value: string,
  currency: CurrencyCode,
): number | null {
  const text = value.trim();
  if (!text) return null;
  const digits = currencyDigits(currency);
  const pattern = new RegExp(
    digits ? `^\\d{1,9}([.,]\\d{1,${digits}})?$` : "^\\d{1,9}$",
  );
  if (!pattern.test(text))
    throw new Error(
      `Enter a non-negative ${currency} rate with up to ${digits} decimal places.`,
    );
  const [whole, fraction = ""] = text.replace(",", ".").split(".");
  const cents =
    Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0"));
  if (cents > MAX_HOURLY_RATE_MINOR)
    throw new Error("The hourly rate is too large.");
  return cents;
}

/**
 * Produce an editable decimal string from minor units. Keep a missing rate blank and
 * preserve a zero rate at the currency's precision.
 */
export function rateInput(
  minor: number | null | undefined,
  currency: CurrencyCode,
): string {
  const digits = currencyDigits(currency);
  return minor == null ? "" : (minor / 10 ** digits).toFixed(digits);
}

/**
 * Format minor units for display only. Rate inputs use rateInput so a local grouping
 * separator cannot change the amount on resubmission.
 */
export function formatRate(
  minor: number,
  currency: CurrencyCode,
  locale: Locale = "en",
  currencyDisplay: "code" | "symbol" = "code",
): string {
  return new Intl.NumberFormat(intlLocale(locale), {
    style: "currency",
    currency,
    currencyDisplay,
  }).format(minor / 10 ** currencyDigits(currency));
}

type Rate = { amount: number | null; currency: CurrencyCode };
type RateSource = "project" | "client" | "business";

/**
 * Use an explicit project rate first. Inherit from the client then the business only
 * in the project currency. Return null when no compatible rate exists.
 */
export function effectiveRate(
  currency: CurrencyCode,
  rates: { project?: number | null; client?: Rate; business?: Rate },
): { amount: number; source: RateSource } | null {
  if (rates.project != null)
    return { amount: rates.project, source: "project" };
  for (const source of ["client", "business"] as const) {
    const rate = rates[source];
    if (rate?.amount != null && rate.currency === currency)
      return { amount: rate.amount, source };
  }
  return null;
}

// ISO 3166-1 alpha-2 codes; names and sorting follow the selected language.
export const countryCodes =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(
    " ",
  );

export function getCountryOptions(locale: Locale) {
  const names = new Intl.DisplayNames([locale], { type: "region" });
  return countryCodes
    .map((value) => ({ value, label: names.of(value) || value }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));
}

export const vatStatusOptions = [
  { value: "NOT_SET", label: "Not set yet" },
  { value: "REGULAR", label: "Regular VAT" },
  { value: "SMALL_BUSINESS", label: "Small business (Kleinunternehmer)" },
  { value: "OTHER_EXEMPT", label: "Other / tax-exempt" },
] as const;

export const vatFrequencies = [
  "NOT_SET",
  "MONTHLY",
  "QUARTERLY",
  "YEARLY",
] as const;

export type VatFrequency = (typeof vatFrequencies)[number];

export const vatFrequencyOptions = [
  { value: "NOT_SET", label: "Not set yet" },
  {
    value: "MONTHLY",
    label: "Monthly",
    description: "A VAT return every month, plus an annual VAT return (UStE).",
  },
  {
    value: "QUARTERLY",
    label: "Quarterly",
    description:
      "A VAT return every quarter, plus an annual VAT return (UStE).",
  },
  {
    value: "YEARLY",
    label: "Yearly",
    description: "Only an annual VAT return (UStE).",
  },
] as const;

/**
 * Check the entered identifier locally. A checksum cannot confirm ownership or that
 * the account is open.
 */
export function validIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const digits = /[A-Z]/.test(char) ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of digits)
      remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}
