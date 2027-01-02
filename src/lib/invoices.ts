/**
 * @file Pure draft calculations shared by the editor, vault/invoices.ts and
 * issued-document validation. Keep source seconds, displayed hours and money in minor
 * units distinct. See docs/business-rules.md.
 */

import { z } from "zod";
import { calculateVat, type VatInput } from "./vat";
import { currencySchema } from "./billing-validation";
import { parseHourlyRate, rateInput, type CurrencyCode } from "./billing";

export const MAX_INVOICE_MINOR = 2_000_000_000;
export const MAX_INVOICE_ENTRIES = 500;
export const INVOICES_PER_PAGE = 25;
const SCALE = 1_000_000n;
const id = z.string().min(1).max(100);
export const lineSchema = z.object({
  id: id.optional(),
  description: z
    .string()
    .trim()
    .min(1, "Add a description for every line.")
    .max(2000),
  quantity: z.string().trim().max(20),
  unit: z.enum(["HOUR", "ITEM"]),
  unitRate: z.string().trim().max(20),
  vatRate: z.string().trim().max(6).optional(),
  vatReason: z.string().trim().max(40).optional(),
  vatReasonText: z.string().trim().max(500).optional(),
  entries: z
    .array(z.object({ id, updatedAt: z.iso.datetime() }))
    .max(MAX_INVOICE_ENTRIES),
});
export const draftSchema = z
  .object({
    id: id.optional(),
    version: z.number().int().positive().optional(),
    clientId: id,
    currencyCode: currencySchema,
    notes: z.string().trim().max(2000).default(""),
    periodFrom: z.iso.date().nullish(),
    periodTo: z.iso.date().nullish(),
    lines: z
      .array(lineSchema)
      .min(1, "Add at least one invoice line.")
      .max(500),
  })
  .refine(
    (value) =>
      (value.periodFrom == null && value.periodTo == null) ||
      (value.periodFrom != null &&
        value.periodTo != null &&
        value.periodFrom <= value.periodTo),
    "The end date must be on or after the start date.",
  );

export type DraftInput = z.infer<typeof draftSchema>;

/**
 * Snapshot of billed work. updatedAt identifies the entry version the user selected,
 * while durationSeconds lets the invoice reproduce its price independently of the
 * tracker.
 */
export type SourceEntry = {
  id: string;
  updatedAt: string;
  description: string;
  projectId: string;
  projectName: string;
  startedAt: string;
  durationSeconds: number;
};
export type Candidate = SourceEntry & {
  currencyCode: CurrencyCode;
  hourlyRateMinor: number | null;
  rateSource: "project" | "client" | "business" | null;
  invoiceId: string | null;
};
export type DraftLine = {
  id: string;
  description: string;
  quantity: string;
  unit: "HOUR" | "ITEM";
  unitRateMinor: number;
  amountMinor: number;
  vatRateBasisPoints: number | null;
  vatReasonCode: string | null;
  vatReasonText: string;
  vatAmountMinor: number | null;
  trackedSeconds: number | null;
  sourceEntries: SourceEntry[];
};
export type DraftSummary = {
  replacementOf?: string;
  replacementId?: string;
  cancelled?: boolean;
  credit?: number;
  adjustments?: import("./invoice-adjustment").Adjustment[];
  // Lists include only the original's latest mark. Detail reads include
  // the complete history for this invoice and its numbered adjustments.
  deliveries?: import("./invoice-delivery").ManualDelivery[];
  emails?: import("./invoice-send").EmailAttempt[];
  // The list needs the invoice PDF only. Details also include its adjustments.
  pdfs?: { number: string; file: import("./ledger").Receipt }[];
  outstanding?: number;
  received?: number;
  issued?: import("./invoice-issue").Issued;
  id: string;
  title: string;
  clientId: string;
  clientName: string;
  currencyCode: CurrencyCode;
  subtotalMinor: number;
  vatMinor: number | null;
  totalMinor: number | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  periodFrom: string | null;
  periodTo: string | null;
};
export type DraftInvoice = DraftSummary & { notes: string; lines: DraftLine[] };

/**
 * Editable strings before pricing. Entry references identify the selected work and
 * sourceEntries provide the values used to calculate the line.
 */
export type EditorLine = z.infer<typeof lineSchema> &
  VatInput & {
    key: string;
    sourceEntries: SourceEntry[];
  };

/**
 * Parse a positive decimal quantity as millionths. Reject more than six fractional
 * digits so pricing never rounds the input before multiplying by the rate.
 */
export function quantityUnits(value: string): bigint {
  const text = value.trim().replace(",", ".");
  if (!/^\d{1,6}(\.\d{1,6})?$/.test(text))
    throw new Error("Use a positive quantity with up to 6 decimal places.");
  const [whole, fraction = ""] = text.split(".");
  const quantity = BigInt(whole) * SCALE + BigInt(fraction.padEnd(6, "0"));
  if (quantity <= 0n) throw new Error("Quantity must be greater than zero.");
  return quantity;
}

function halfUp(numerator: bigint, denominator: bigint) {
  return (numerator + denominator / 2n) / denominator;
}

/**
 * Round seconds to an editable decimal hour string. Retain the source entries because
 * this representation alone cannot reproduce every price.
 */
export function trackedQuantity(seconds: number): string {
  if (!Number.isSafeInteger(seconds) || seconds <= 0)
    throw new Error("Invalid tracked duration.");
  const micros = halfUp(BigInt(seconds) * SCALE, 3600n);
  return `${micros / SCALE}.${String(micros % SCALE).padStart(6, "0")}`.replace(
    /\.?0+$/,
    "",
  );
}

/**
 * Return source seconds when the displayed quantity still matches the tracked work.
 * Manual lines and quantity overrides use decimal pricing instead.
 */
export function exactTrackedSeconds(
  quantity: string,
  entries: SourceEntry[],
): number | null {
  if (!entries.length) return null;
  const seconds = entries.reduce(
    (sum, entry) => sum + entry.durationSeconds,
    0,
  );
  // The six-decimal hour display can lose a fraction of a second. Price
  // from source seconds whenever the entered quantity still represents it.
  return quantityUnits(quantity) === quantityUnits(trackedQuantity(seconds))
    ? seconds
    : null;
}

/**
 * Round a non-negative line once, half up, then enforce the invoice limit.
 * @param trackedSeconds - Exact duration from exactTrackedSeconds, or null to price
 *   the entered quantity.
 * @returns Integer minor units in the invoice currency.
 */
export function lineAmount(
  quantity: string,
  unitRateMinor: number,
  trackedSeconds: number | null = null,
): number {
  const units = quantityUnits(quantity);
  if (!Number.isSafeInteger(unitRateMinor) || unitRateMinor < 0)
    throw new Error("Enter a valid rate.");
  const amount =
    trackedSeconds == null
      ? halfUp(units * BigInt(unitRateMinor), SCALE)
      : halfUp(BigInt(trackedSeconds) * BigInt(unitRateMinor), 3600n);
  if (amount > BigInt(MAX_INVOICE_MINOR))
    throw new Error(
      "The line amount is too large. Split this work across drafts.",
    );
  return Number(amount);
}

/** Require an explicit rate and preserve the distinction between blank and zero. */
export function calculateLine(
  line: Pick<EditorLine, "quantity" | "unitRate" | "sourceEntries">,
  currency: CurrencyCode,
) {
  const unitRateMinor = parseHourlyRate(line.unitRate, currency);
  if (unitRateMinor == null)
    throw new Error("Enter a rate for every line. Use 0 for a zero rate.");
  const trackedSeconds = exactTrackedSeconds(line.quantity, line.sourceEntries);
  return {
    unitRateMinor,
    trackedSeconds,
    amountMinor: lineAmount(line.quantity, unitRateMinor, trackedSeconds),
  };
}

/**
 * Sum already rounded amounts, rejecting totals that exceed the supported invoice
 * range.
 */
export function invoiceSubtotal(amounts: number[]): number {
  const total = amounts.reduce((sum, value) => sum + value, 0);
  if (!Number.isSafeInteger(total) || total < 0 || total > MAX_INVOICE_MINOR)
    throw new Error(
      "The draft total is too large. Split this work across drafts.",
    );
  return total;
}

/**
 * Build editable lines with VAT left undecided. Project grouping combines entries
 * only when they can share one currency and rate.
 */
export function linesFromEntries(
  entries: Candidate[],
  grouping: "PROJECT" | "ENTRY",
): EditorLine[] {
  const groups = new Map<string, Candidate[]>();
  for (const entry of entries) {
    // Each group becomes one priced and rounded line. Combining work at
    // different rates would price every second at the first entry's rate.
    const key =
      grouping === "ENTRY"
        ? entry.id
        : `${entry.projectId}:${entry.currencyCode}:${entry.hourlyRateMinor}`;
    groups.set(key, [...(groups.get(key) || []), entry]);
  }
  return [...groups.values()].map((group) => {
    const first = group[0];
    const sourceEntries: SourceEntry[] = group.map(
      ({
        id,
        updatedAt,
        description,
        projectId,
        projectName,
        startedAt,
        durationSeconds,
      }) => ({
        id,
        updatedAt,
        description,
        projectId,
        projectName,
        startedAt,
        durationSeconds,
      }),
    );
    return {
      key: `time-${first.id}`,
      description: grouping === "ENTRY" ? first.description : first.projectName,
      quantity: trackedQuantity(
        group.reduce((sum, entry) => sum + entry.durationSeconds, 0),
      ),
      unit: "HOUR",
      unitRate: rateInput(first.hourlyRateMinor, first.currencyCode),
      vatRate: "",
      vatReason: "",
      vatReasonText: "",
      entries: group.map(({ id, updatedAt }) => ({ id, updatedAt })),
      sourceEntries,
    };
  });
}

/**
 * Price the net line first so the VAT calculation uses the amount shown to the
 * customer.
 */
export function calculateInvoiceLine(line: EditorLine, currency: CurrencyCode) {
  const net = calculateLine(line, currency);
  return { ...net, ...calculateVat(net.amountMinor, line) };
}

/**
 * Sum per-line amounts in one currency. The subtotal remains available while any VAT
 * decision is still outstanding.
 */
export function invoiceTotals(
  lines: { amountMinor: number; vatAmountMinor: number | null }[],
) {
  const subtotalMinor = invoiceSubtotal(lines.map((line) => line.amountMinor));
  // Null records an undecided VAT treatment. A zero amount is a decision
  // and can participate in a final total once every line has one.
  if (lines.some((line) => line.vatAmountMinor == null))
    return { subtotalMinor, vatMinor: null, totalMinor: null };
  const vatMinor = invoiceSubtotal(lines.map((line) => line.vatAmountMinor!));
  const totalMinor = invoiceSubtotal([subtotalMinor, vatMinor]);
  return { subtotalMinor, vatMinor, totalMinor };
}
