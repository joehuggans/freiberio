import { z } from "zod";
export const statusSchema = z.enum(["NON_BILLABLE", "UNBILLED", "BILLED"]);
const id = z.string().min(1).max(100);
const title = z.string().trim().min(1, "Please enter a name.").max(120);
export const clientSchema = z.object({
  id: id.optional(),
  name: title,
  email: z.union([z.email(), z.literal("")]).default(""),
  notes: z.string().trim().max(2000).default(""),
});
export const projectSchema = z.object({
  id: id.optional(),
  name: title,
  clientId: id,
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  billable: z.boolean(),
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
export function duration(
  start: string | Date,
  end: string | Date,
  now = new Date(),
): number {
  const a = new Date(start).getTime(),
    b = new Date(end).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a)
    throw new Error("End time must be after start time.");
  if (b > now.getTime() + 60_000)
    throw new Error("Time entries cannot end in the future.");
  if (b - a > 31 * 86400_000)
    throw new Error("An entry can span at most 31 days.");
  return Math.max(1, Math.floor((b - a) / 1000));
}
export function csvCell(value: unknown): string {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
