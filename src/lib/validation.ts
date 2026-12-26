/**
 * @file Input contracts for clients, projects and time entries applied by
 * vault/workspace.ts. Validate form data before it becomes part of a workspace.
 * Backup validation lives in workspace-backup.ts.
 */

import { z } from "zod";
import { billingAddressShape, currencySchema } from "./billing-validation";
import { isProjectColor } from "./project-colors";

export const statusSchema = z.enum(["NON_BILLABLE", "UNBILLED", "BILLED"]);
const id = z.string().min(1).max(100);
const title = z.string().trim().min(1, "Please enter a name.").max(120);
export const clientSchema = z.object({
  id: id.optional(),
  name: title,
  email: z.union([z.email(), z.literal("")]).default(""),
  notes: z.string().trim().max(2000).default(""),
  billingName: z.string().trim().max(200).optional(),
  addressLine1: billingAddressShape.addressLine1.optional(),
  addressLine2: billingAddressShape.addressLine2.optional(),
  postalCode: billingAddressShape.postalCode.optional(),
  city: billingAddressShape.city.optional(),
  countryCode: z
    .union([billingAddressShape.countryCode, z.literal("")])
    .optional(),
  billingCurrency: currencySchema.optional(),
  hourlyRate: z.string().optional(),
  vatId: z.string().trim().max(50).optional(),
});
export const projectSchema = z.object({
  id: id.optional(),
  name: title,
  clientId: id,
  color: z
    .string()
    .toLowerCase()
    .refine(isProjectColor, "Choose a preset or a valid custom hex colour.")
    .optional(),
  billable: z.boolean(),
  hourlyRate: z.string().optional(),
  currencyCode: currencySchema.optional(),
});
export const entrySchema = z.object({
  projectId: id,
  description: z
    .string()
    .trim()
    .min(1, "Add a description of your work.")
    .max(2000),
  status: statusSchema,
});
export const timerStartSchema = z.iso.datetime().refine(
  (value) => Date.parse(value) <= Date.now(),
  "A running timer must start in the past.",
);
export const startSchema = entrySchema.extend({
  startedAt: timerStartSchema.optional(),
});
export const manualSchema = entrySchema.extend({
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
});
export const editSchema = entrySchema.extend({
  id,
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
});
export const idsSchema = z.array(id).min(1).max(500);

/**
 * Reject future starts, reversed or empty intervals and spans over 31 days. Positive
 * durations use whole elapsed seconds with a minimum of one.
 */
export function duration(
  start: string | Date,
  end: string | Date,
  now = new Date(),
): number {
  const a = new Date(start).getTime(),
    b = new Date(end).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a)
    throw new Error("End time must be after start time.");
  if (a > now.getTime())
    throw new Error("Time entries cannot start in the future.");
  if (b - a > 31 * 86400_000)
    throw new Error("An entry can span at most 31 days.");
  return Math.max(1, Math.floor((b - a) / 1000));
}

/**
 * Quote a field for CSV export and prefix common spreadsheet formula markers. Quoting
 * alone does not stop evaluation when a spreadsheet opens the file.
 */
export function csvCell(value: unknown): string {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
