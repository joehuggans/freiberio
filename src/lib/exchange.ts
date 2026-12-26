/**
 * @file Integer currency conversion and separate evidence for VAT and income
 * valuations. The bank settlement and reporting values can differ. See
 * docs/accounting.md#confirming-a-gbp-receipt-in-2026.
 */

import { z } from "zod";
import { currencyCodes, currencyDigits, type CurrencyCode } from "./billing";

export const rateSchema = z
  .string()
  .regex(/^\d{1,8}(?:\.\d{1,12})?$/)
  .refine((x) => Number(x) > 0);
export const valuationSchema = z.strictObject({
  purpose: z.enum(["vat", "income", "asset", "bank"]),
  date: z.iso.date(),
  source: z.string().trim().min(1).max(240),
  currency: z.enum(currencyCodes),
  rate: rateSchema,
  direction: z.enum(["eurPerUnit", "unitsPerEur"]),
});

/**
 * A dated, sourced quotation for one purpose. Its direction is part of the stored
 * evidence, even when the editor displays the reciprocal.
 */
export type Valuation = z.infer<typeof valuationSchema>;

/**
 * Work on magnitudes. Adding half the divisor gives half-up rounding for nonnegative
 * values and BigInt keeps the intermediate product exact.
 * @throws Error for a negative product, nonpositive divisor or unsafe result.
 */
export function ratio(amount: number, n: number | bigint, d: number | bigint) {
  const a = BigInt(amount) * BigInt(n),
    b = BigInt(d);
  const rounded = Number((a + b / 2n) / b);
  if (a < 0n || b <= 0n || !Number.isSafeInteger(rounded))
    throw new Error("Check the amount and rate.");
  return rounded;
}

/**
 * Convert a nonnegative amount in source minor units to target minor units.
 * @param rate - Decimal quotation per major unit, preserved as text.
 * @param inverse - Divide by a source-per-target quote instead of multiplying by a
 *   target-per-source quote.
 */
export function convert(
  amount: number,
  from: CurrencyCode,
  to: CurrencyCode,
  rate: string,
  inverse = false,
) {
  if (!rateSchema.safeParse(rate).success)
    throw new Error("Check the amount and rate.");
  const [whole, fraction = ""] = rate.split(".");
  const a = BigInt(whole + fraction),
    b = 10n ** BigInt(fraction.length);
  // The quote is per major unit, while both amounts use minor units.
  // Apply both currency scales before rounding once in the target currency.
  return ratio(
    amount,
    (inverse ? b : a) * 10n ** BigInt(currencyDigits(to)),
    (inverse ? a : b) * 10n ** BigInt(currencyDigits(from)),
  );
}

/**
 * Value an amount in the quotation’s currency as euro cents using the stored
 * direction.
 */
export function euros(amount: number, v: Valuation) {
  return convert(
    amount,
    v.currency,
    "EUR",
    v.rate,
    v.direction === "unitsPerEur",
  );
}

/**
 * Comparison only. Never feed a rounded reciprocal back into euros() or persist it in
 * place of the documented quotation.
 */
export function unitsForOneEuro(v: Valuation, locale: string) {
  const quote = Number(v.rate);
  const units = v.direction === "unitsPerEur" ? quote : 1 / quote;
  return new Intl.NumberFormat(locale, { maximumSignificantDigits: 7 }).format(units);
}

/**
 * Switching the displayed currencies is a view preference. Preserve every digit of a
 * quoted rate, including trailing zeros. Only an edit replaces it.
 */
export function valuationRateInput(
  value: Valuation | undefined, direction: Valuation["direction"], locale: string,
) {
  if (!value?.rate) return "";
  if (value.direction === direction)
    return locale.startsWith("de") ? value.rate.replace(".", ",") : value.rate;
  if (!rateSchema.safeParse(value.rate).success) return "";
  return new Intl.NumberFormat(locale, {
    maximumSignificantDigits: 7, useGrouping: false,
  }).format(1 / Number(value.rate));
}

/**
 * Reconcile a gross payment with a net credit. Subtract the fee on the side where it
 * was charged.
 * @returns Gross value, net proceeds and their difference, all in target minor units.
 */
export function settlement(
  gross: number,
  source: CurrencyCode,
  target: CurrencyCode,
  rate: string,
  fee: number,
  feeCurrency: CurrencyCode,
) {
  if (
    (feeCurrency !== target && feeCurrency !== source) ||
    fee < 0 ||
    (source === target && rate !== "1")
  )
    throw new Error("Check the amount and rate.");
  const before = convert(gross, source, target, rate);
  // A source fee reduces the principal before rounding. Derive its value
  // in the bank currency by subtraction so the three amounts reconcile
  // even when a separate conversion of the fee would differ by a cent.
  const net =
    feeCurrency === source
      ? convert(gross - fee, source, target, rate)
      : before - fee;
  if (net <= 0) throw new Error("Check the amount and rate.");
  return { before, net, fee: before - net };
}

export const bankRateMethod = z.enum(["statement", "calculated", "manual", "net"]);

/**
 * The credited amount is net. A fee in the original currency reduces the principal,
 * while a fee in the receiving currency reduces the proceeds. Keep all 12 available
 * decimals and check that settlement rounds back exactly.
 * @returns A reproducible decimal quote, or null when these amounts cannot establish
 * one.
 */
export function rateFromAmounts(
  gross: number,
  source: CurrencyCode,
  received: number,
  target: CurrencyCode,
  fee: number,
  feeCurrency: CurrencyCode,
): string | null {
  if (
    source === target || ![gross, received, fee].every(Number.isSafeInteger) ||
    gross <= 0 || received <= 0 || fee < 0 ||
    (feeCurrency !== source && feeCurrency !== target)
  ) return null;
  const principal = BigInt(gross) - (feeCurrency === source ? BigInt(fee) : 0n);
  if (principal <= 0n) return null;
  const proceeds = BigInt(received) + (feeCurrency === target ? BigInt(fee) : 0n);
  const numerator = proceeds * 10n ** BigInt(currencyDigits(source) + 12);
  const denominator = principal * 10n ** BigInt(currencyDigits(target));
  const digits = ((numerator + denominator / 2n) / denominator).toString().padStart(13, "0");
  const rate = (digits.slice(0, -12) + "." + digits.slice(-12)).replace(/\.?0+$/, "");
  if (!rateSchema.safeParse(rate).success) return null;
  try {
    return settlement(gross, source, target, rate, fee, feeCurrency).net === received
      ? rate : null;
  } catch {
    return null;
  }
}

export const bmfSource =
  "https://www.bundesfinanzministerium.de/Datenportal/Daten/offene-daten/steuern-zoelle/umsatzsteuer-umrechnungskurse/datensaetze/uu-kurse-2026-csv.csv?__blob=publicationFile";

/**
 * Monthly units per euro keyed by year, month and currency, for example 2026-03-GBP.
 */
export type Rates = Record<string, string>;

/**
 * These are review suggestions only. A saved valuation takes precedence. The
 * settlement rate values the full GBP receipt *before* any fee. It is not evidence of
 * the receipt-day value if funds were converted later.
 */
export function suggestedSaleRates(
  rates: Rates, vatDay: string, paid: string, converted: string,
  rate: string, source: string,
): Valuation[] {
  const values: Valuation[] = [];
  const month = vatDay.slice(0, 7);
  const official = rates[month + "-GBP"];
  if (vatDay && rateSchema.safeParse(official).success)
    values.push({
      purpose: "vat", currency: "GBP", date: vatDay, rate: official,
      direction: "unitsPerEur", source: "BMF " + month,
    });
  if (paid && paid === converted && source.trim() && source.length <= 240 &&
      rateSchema.safeParse(rate).success)
    values.push({
      purpose: "income", currency: "GBP", date: paid, rate,
      direction: "eurPerUnit", source,
    });
  return values;
}

/**
 * Parse the expected 2026 BMF semicolon table and normalize German decimal notation.
 * Reject a changed heading, duplicate month and currency, or an empty result.
 */
export function readBmf(text: string): Rates {
  const [title, header, ...rows] = text.trim().split(/\r?\n/);
  const months =
    "Januar Februar März April Mai Juni Juli August September Oktober November Dezember".split(
      " ",
    );
  const columns = header?.split(";");
  if (
    !title.includes("Umsatzsteuer-Umrechnungskurse 2026") ||
    !columns ||
    months.some((m, i) => !columns[i + 2]?.startsWith(m))
  )
    throw new Error("Check the rate source.");
  const result: Rates = {};
  for (const row of rows) {
    const cells = row.split(";");
    if (cells[1]?.trim() !== "1 Euro") continue;
    for (const [i, cell] of cells.slice(2, 14).entries()) {
      if (!cell.trim()) continue;
      const m = /^([\d.]+(?:,\d+)?)\s+([A-Z]{3})$/.exec(cell.trim());
      if (!m || !currencyCodes.some((c) => c === m[2])) continue;
      const key = "2026-" + String(i + 1).padStart(2, "0") + "-" + m[2];
      if (result[key]) throw new Error("Check the rate source.");
      result[key] = rateSchema.parse(
        m[1].replaceAll(".", "").replace(",", "."),
      );
    }
  }
  if (!Object.keys(result).length) throw new Error("Check the rate source.");
  return result;
}
