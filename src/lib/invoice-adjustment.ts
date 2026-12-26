/**
 * @file Create dated corrections and cancellations for an issued invoice.
 * vault/invoices.ts stores the adjustment separately so the original document stays
 * reproducible.
 */

import { z } from "zod";
import {
  berlinDay,
  invoiceNumber,
  numberingSchema,
  type Numbering,
} from "./invoice-number";
import { translator } from "./i18n";
import type { Issued } from "./invoice-issue";

export const adjustmentSchema = z.strictObject({
  id: z.uuid(),
  originalId: z.string().min(1).max(100),
  originalNumber: z.string().min(1).max(40),
  version: z.int().positive(),
  date: z.iso.date(),
  numbering: numberingSchema,
  number: z.string().min(1).max(40),
  kind: z.enum(["details", "replace", "cancel"]),
  reason: z.string().trim().min(1).max(500),
  address: z.string().trim().max(200),
  previous: z.string().max(200),
  title: z.string().min(1).max(100),
  reference: z.string().min(1).max(100),
  reasonLabel: z.string().min(1).max(100),
  changeLabel: z.string().min(1).max(100),
  totalLabel: z.string().min(1).max(100),
});

export type Adjustment = z.infer<typeof adjustmentSchema>;

/**
 * Use the original language and the most recent corrected address. The caller
 * supplies an issued invoice and its ordered history.
 * @throws If the chain has ended, the date or sequence is invalid, or the correction
 * lacks a reason or actual change.
 */
export function prepareAdjustment(
  invoice: { id: string; version: number; issued?: Issued },
  numbering: Numbering,
  history: Adjustment[],
  input: Pick<Adjustment, "id" | "kind" | "reason" | "address">,
) {
  const doc = invoice.issued!;
  const t = translator(doc.language);
  const date = berlinDay();
  // Corrections form a chain against the unchanged original. Each street
  // change supersedes the last one. A cancellation or replacement ends it.
  const previous = history.at(-1)?.address ?? doc.buyer.addressLine1;
  if (
    doc.date > date ||
    numbering.next >= 1000000000 ||
    history.some((a) => a.kind !== "details")
  )
    throw new Error("Reload the invoice and check the number and date.");
  if (
    !input.reason.trim() ||
    (input.kind === "details" &&
      (!input.address.trim() || previous === input.address.trim()))
  )
    throw new Error("Enter a reason and check the corrected details.");
  return adjustmentSchema.parse({
    ...input,
    previous,
    address: input.kind === "details" ? input.address : "",
    originalId: invoice.id,
    originalNumber: doc.number,
    version: invoice.version,
    date,
    numbering,
    number: invoiceNumber(numbering, date),
    title: t(
      input.kind === "details" ? "Invoice correction" : "Cancellation invoice",
    ),
    reference: t("Original invoice"),
    reasonLabel: t("Reason"),
    changeLabel: t("Billing address · previous / corrected"),
    totalLabel: t("Reversal total"),
  });
}
