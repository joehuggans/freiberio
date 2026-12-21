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
export type Valuation = z.infer<typeof valuationSchema>;
export function ratio(amount: number, n: number | bigint, d: number | bigint) {
  const a = BigInt(amount) * BigInt(n),
    b = BigInt(d);
  const rounded = Number((a + b / 2n) / b);
  if (a < 0n || b <= 0n || !Number.isSafeInteger(rounded))
    throw new Error("Check the amount and rate.");
  return rounded;
}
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
  return ratio(
    amount,
    (inverse ? b : a) * 10n ** BigInt(currencyDigits(to)),
    (inverse ? a : b) * 10n ** BigInt(currencyDigits(from)),
  );
}
export function euros(amount: number, v: Valuation) {
  return convert(
    amount,
    v.currency,
    "EUR",
    v.rate,
    v.direction === "unitsPerEur",
  );
}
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
  const net =
    feeCurrency === source
      ? convert(gross - fee, source, target, rate)
      : before - fee;
  if (net <= 0) throw new Error("Check the amount and rate.");
  return { before, net, fee: before - net };
}
export const bmfSource =
  "https://www.bundesfinanzministerium.de/Datenportal/Daten/offene-daten/steuern-zoelle/umsatzsteuer-umrechnungskurse/datensaetze/uu-kurse-2026-csv.csv?__blob=publicationFile";
export type Rates = Record<string, string>;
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
