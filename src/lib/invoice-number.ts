import { z } from "zod";
export const numberingSchema = z.strictObject({
  prefix: z
    .string()
    .regex(
      /^[A-Z0-9]{0,16}$/,
      "Use up to 16 letters or digits for the prefix.",
    ),
  year: z.boolean(),
  next: z.number().int().min(1).max(1_000_000_000),
  digits: z.number().int().min(1).max(9),
});
export type Numbering = z.infer<typeof numberingSchema>;
export const defaultNumbering: Numbering = {
  prefix: "INV",
  year: true,
  next: 1,
  digits: 4,
};
export const logoSchema = z
  .string()
  .max(120000)
  .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/);
export function invoiceNumber(n: Numbering, date: string) {
  return [
    n.prefix,
    n.year ? date.slice(0, 4) : "",
    String(n.next).padStart(n.digits, "0"),
  ]
    .filter(Boolean)
    .join("-");
}
export function berlinDay(date = new Date()) {
  return date.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
}
export function addDays(day: string, days: number) {
  return new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10);
}
