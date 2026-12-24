import { z } from "zod";
import { maxBankAmount } from "./bank";
import { currencyCodes } from "./billing";
import { ratio } from "./exchange";
import type { SalesInvoice } from "./ledger";
import { reportingRules } from "./tax-rules";
import { outsideEuExport } from "./vat";

export const incomeTypes = ["standard", "reduced", "eu", "domestic", "export", "small"] as const;
export type IncomeType = (typeof incomeTypes)[number];

export function includedVat(gross: number, kind: string) {
  if (kind !== "standard" && kind !== "reduced") return null;
  const rate = reportingRules[kind];
  return ratio(gross, rate, 10000 + rate);
}

// This is evidence for one full payment. It never enters the issuance sequence.
export const externalInvoiceSchema = z.strictObject({
  number: z.string().trim().min(1).max(250),
  client: z.string().trim().min(1).max(250),
  date: z.iso.date(),
  serviceDate: z.iso.date(),
  currency: z.enum(currencyCodes),
  total: z.int().positive().max(maxBankAmount),
  kind: z.enum(incomeTypes),
  status: z.enum(["REGULAR", "SMALL_BUSINESS"]),
  vatMinor: z.int().nonnegative().nullable(),
  documentId: z.uuid().optional(),
}).refine((i) => {
  if ((i.kind === "small") !== (i.status === "SMALL_BUSINESS")) return false;
  const tax = includedVat(i.total, i.kind);
  return tax === null
    ? i.vatMinor === null
    : i.vatMinor !== null && i.vatMinor > 0 && i.vatMinor < i.total &&
      Math.abs(i.vatMinor - tax) <= 1;
});
export type ExternalInvoice = z.infer<typeof externalInvoiceSchema>;

export function externalSale(id: string, original: ExternalInvoice): SalesInvoice {
  const { number, client, date, serviceDate, currency, total, status, kind, vatMinor } = original;
  const vat = vatMinor ?? 0;
  const reasons = {
    standard: null, reduced: null, eu: "REVERSE_CHARGE_EU",
    domestic: "REVERSE_CHARGE_DOMESTIC", export: outsideEuExport.value,
    small: "SMALL_BUSINESS",
  };
  return {
    id: "external:" + id, external: original,
    number, client, date, serviceDate, currency, total, status,
    country: kind === "small" ? "DE" : "",
    lines: [{
      net: total - vat, vat, reason: reasons[kind],
      rate: kind === "standard" || kind === "reduced" ? reportingRules[kind] : 0,
    }],
  };
}
