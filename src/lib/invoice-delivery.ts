/**
 * @file Manual sends and reply dates for numbered documents in the unlocked workspace.
 * The invoice writer and backup reader share these checks. Recording a send
 * has no email, billing or payment side effects. See docs/invoicing-roadmap.md.
 */

import { z } from "zod";
import { berlinDay } from "./invoice-number";

const sendFields = z.strictObject({
  invoiceId: z.string().min(1).max(100),
  number: z.string().min(1).max(40),
  previousId: z.uuid().nullable(),
  sentOn: z.iso.date().nullable(),
  acknowledgedOn: z.iso.date().optional(),
  // Delivery can be by hand or post. A recipient need not be an email address.
  recipient: z
    .string()
    .min(1)
    .max(254)
    .refine((value) => value === value.trim() && !/[\r\n]/.test(value))
    .optional(),
});

export const deliveryEditSchema = sendFields.extend({
  action: z.literal("delivery"),
});
export const manualDeliverySchema = sendFields.extend({
  id: z.uuid(),
  recordedAt: z.iso.datetime(),
});

export type DeliveryEdit = z.infer<typeof deliveryEditSchema>;
export type ManualDelivery = z.infer<typeof manualDeliverySchema>;

/**
 * Each document has its own chain. A null date retracts a mistaken mark
 * while retaining the prior values. Replay uses the day of recording so
 * restoring a backup does not depend on today's date.
 */
export function validDeliveryChange(
  next: ManualDelivery,
  previous: ManualDelivery | undefined,
  issuedOn: string,
) {
  const recordedOn = berlinDay(new Date(next.recordedAt));
  if (next.previousId !== (previous?.id ?? null) || recordedOn < issuedOn)
    return false;
  if (next.sentOn === null)
    return !!previous?.sentOn && next.recipient === undefined && !next.acknowledgedOn;
  return (
    next.sentOn >= issuedOn &&
    next.sentOn <= recordedOn &&
    (!next.acknowledgedOn || (next.sentOn <= next.acknowledgedOn && next.acknowledgedOn <= recordedOn)) &&
    (next.sentOn !== previous?.sentOn || next.recipient !== previous?.recipient ||
      next.acknowledgedOn !== previous?.acknowledgedOn)
  );
}
