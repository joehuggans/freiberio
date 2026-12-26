/**
 * @file Separate schemas for the actions consumed by actions.ts and the expected
 * adjustments consumed by verify.ts. A stage can change previous reporting periods.
 */

import { z } from "zod";
import { rateSchema } from "../../../src/lib/exchange";
import { selectableCategoryIds } from "../../../src/lib/expense-categories";
import { annualSchemas } from "../scenario";

const { amount, at, cents, fields, period, reference, totals, vatPeriod, annualVat } = annualSchemas;
const date = z.iso.date();
const text = z.string().trim().min(1);
const status = z.enum(["SMALL_BUSINESS", "REGULAR"]);
const frequency = z.enum(["YEARLY", "QUARTERLY", "MONTHLY"]);
const row = z.strictObject({ reference, date, amount: cents, description: text.optional() });
const anonymousRow = z.strictObject({ date, amount: cents, description: text });
const kind = z.enum(["standard", "reduced", "small"]);
const action = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("restore-v5") }),
  z.strictObject({ action: z.literal("statement"), account: text.optional(), rows: z.array(row).min(1) }),
  z.strictObject({ action: z.literal("statement-without-ids"), account: text, rows: z.array(anonymousRow).min(1) }),
  z.strictObject({ action: z.literal("review-import"), account: text, rows: z.array(anonymousRow.extend({
    decision: z.strictObject({ against: reference, choice: z.enum(["skip", "import"]) }).optional(),
  })).min(1) }),
  z.strictObject({ action: z.literal("exchange"), reference, invoice: text, bankRate: rateSchema,
    feeGbp: cents.pipe(z.int().nonnegative()) }),
  z.strictObject({ action: z.literal("allocate"), reference, invoice: text, amount }),
  z.strictObject({ action: z.literal("reverse"), reference }),
  z.strictObject({ action: z.literal("review-sale"), reference, vatDate: date.nullable(), confirm: z.boolean(),
    incomeRate: rateSchema.optional(), vatRate: z.union([rateSchema, z.literal("monthly")]).optional(), paid: date.optional() }),
  z.strictObject({ action: z.literal("classify"), reference, kind: z.enum([...kind.options, "refund", "tax", "other"]),
    vatDate: date.optional(), vat: cents.optional(), confirm: z.boolean() }),
  z.strictObject({ action: z.literal("external"), reference, number: text, client: text, issued: date,
    service: date, kind, vat: cents, total: amount }),
  z.strictObject({ action: z.literal("adjust"), invoice: text, kind: z.enum(["cancel", "replace"]), reason: text }),
  z.strictObject({ action: z.literal("expense"), reference, businessPercent: z.int().min(1).max(100).optional(),
    create: z.strictObject({ date, total: amount, supplier: text, category: z.enum(selectableCategoryIds),
      vat: z.enum(["standard", "reduced"]) }).optional(),
    addDebits: z.array(reference).min(1).optional(), attach: z.literal(true).optional(),
    deductionPercent: z.int().min(1).max(100).optional(), acquired: date.optional(),
    life: z.strictObject({ years: z.int().positive().max(100), basis: text }).optional(),
    received: date.optional(), confirm: z.enum(["confirm", "keep", "review"]) }),
  z.strictObject({ action: z.literal("confirm-expense"), reference }),
  z.strictObject({ action: z.literal("unlink-debit"), reference }),
  z.strictObject({ action: z.literal("rent"), reference, date, supplier: text, total: amount,
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), due: date, businessPercent: z.int().min(1).max(100),
    debits: z.array(reference).min(1) }),
  z.strictObject({ action: z.literal("settings"), from: date, status, frequency }),
]);
export const stage = z.strictObject({ at, check: reference, actions: z.array(action).min(1) });

export type Action = z.infer<typeof action>;

// Each checkpoint describes the complete difference from the independent calendar journal.
// Remove a source from every form before adding any revised dated amounts.
export const outcome = z.strictObject({
  exclude: z.array(reference).default([]),
  revisedPayments: z.array(annualSchemas.payment).default([]),
  postings: z.array(z.strictObject({ source: reference, date, income: fields.optional(),
    advance: fields.optional(), annual: fields.optional() })).default([]),
  income: totals.optional(),
  periods: z.record(period, vatPeriod).default({}),
  annual: annualVat.optional(),
  pending: z.record(reference, text).default({}),
  pendingNextOnly: z.record(reference, text).default({}),
  unallocated: z.record(reference, amount).default({}),
  bills: z.record(reference, z.strictObject({ remaining: cents, debits: z.array(reference),
    businessPercent: z.int().min(1).max(100), received: date, attached: z.boolean() })).default({}),
  outstanding: z.record(text, amount).default({}),
  credits: z.record(text, amount).default({}),
  settlements: z.array(z.strictObject({ source: reference, invoice: text, amount, paid: date,
    vatDate: date.nullable(), bankRate: rateSchema.optional(), external: z.boolean().default(false) })).default([]),
  rows: z.array(row.omit({ description: true })).default([]),
  unidentified: z.array(anonymousRow.extend({ account: text })).default([]),
  absent: z.array(reference).default([]),
  rejected: text.optional(),
  skipped: z.array(z.int().nonnegative()).default([]),
  settings: z.array(z.strictObject({ date, status, frequency })).default([]),
  addresses: z.array(z.strictObject({ date, street: text })).default([]),
  newFrequency: z.enum(["monthly", "quarterly"]).optional(),
  asset: z.strictObject({ reference, date, cost: amount, schedule: z.array(
    z.strictObject({ year: z.int(), amount, remaining: cents })).min(1) }).optional(),
});

export type Outcome = z.infer<typeof outcome>;
