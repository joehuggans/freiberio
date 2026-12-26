/**
 * @file Validate the command objects sent by the finance dialogs before dispatch in
 * bank.ts. These schemas check input shape. The handlers and ledger-validation.ts
 * check relationships against the current workspace.
 */

import { z } from "zod";
import { statementRowSchema } from "../bank";
import { currencyCodes } from "../billing";
import { bankRateMethod, rateSchema, valuationSchema } from "../exchange";
import { externalInvoiceSchema } from "../external-invoice";
import { importReceiptSchema } from "../import-history";
import { profileChange } from "../import-profiles";
import {
  assetSchema,
  classificationSchema,
  documentSchema,
  expenseSchema,
  matchSchema,
  paymentSchema,
} from "../ledger";

const revision = z.int().nonnegative(),
  id = z.uuid();

/**
 * The action selects a strict payload. Legacy imports may omit the revision, but a
 * named statement also needs an explicit account decision at save time.
 */
export const bankCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("profile"),
    revision,
    accountId: id,
    profile: profileChange,
  }),
  z.strictObject({ action: z.literal("deleteProfile"), revision, id }),
  z.strictObject({
    action: z.literal("undoImport"),
    id,
    revision,
  }),
  z.strictObject({
    action: z.literal("import"),
    filename: importReceiptSchema.shape.filename.optional(),
    excluded: importReceiptSchema.shape.excluded.default(0),
    profile: profileChange.optional(),
    revision: revision.optional(),
    addAccount: z.boolean().optional(),
    rows: z.array(statementRowSchema).min(1).max(10000),
    expectedIndices: z.array(z.int().nonnegative()).min(1).max(10000),
    decisions: z
      .array(
        z.strictObject({
          index: z.int().nonnegative(),
          bankId: id,
          choice: z.enum(["skip", "import"]),
        }),
      )
      .max(10000)
      .default([]),
  }),
  z.strictObject({
    action: z.literal("bills"),
    revision,
    bankId: id,
    parts: z
      .array(
        z.strictObject({
          expenseId: id,
          paymentId: id.nullable(),
          amount: z.int().positive(),
        }),
      )
      .length(2),
  }),
  z.strictObject({ action: z.literal("deleteExpense"), id, revision }),
  z.strictObject({ action: z.literal("remove"), id, revision }),
  z.strictObject({ action: z.literal("undo"), token: id, revision }),
  z.strictObject({
    action: z.literal("reopen"),
    kind: z.enum(["bank", "expense", "sale"]),
    id,
    revision,
  }),
  z.strictObject({
    action: z.literal("unlink"),
    bankId: id,
    matchId: id,
    payment: z.enum(["keep", "remove", "undoMatch", "deleteExpense"]),
    revision,
  }),
  z.strictObject({
    action: z.literal("classify"),
    bankId: id,
    entry: classificationSchema.nullable(),
    revision,
  }),
  z.strictObject({
    action: z.literal("expense"),
    bankId: id.optional(),
    replacePersonal: id.optional(),
    expense: expenseSchema,
    assets: z.array(assetSchema),
    payments: z.array(paymentSchema.extend({ links: z.array(matchSchema) })),
    confirm: z.enum(["review", "confirm", "keep"]),
    documents: z.array(documentSchema),
    revision,
  }),
  z.strictObject({
    action: z.literal("confirm"),
    ids: z.array(id).min(1),
    revision,
  }),
  z.strictObject({
    action: z.literal("allocate"),
    revision,
    bankId: id,
    replacePersonal: id.optional(),
    date: z.iso.date(),
    parts: z
      .array(
        z.strictObject({ invoiceId: z.string(), amount: z.int().positive() }),
      )
      .min(1)
      .max(500),
  }),
  z.strictObject({
    action: z.literal("receipt"),
    bankId: id,
    replacePersonal: id.optional(),
    invoiceId: z.string().optional(),
    external: externalInvoiceSchema.optional(),
    documents: z.array(documentSchema).max(1).default([]),
    date: z.iso.date(),
    conversionDate: z.iso.date(),
    source: z.string().trim().min(1).max(250),
    rate: rateSchema,
    rateMethod: bankRateMethod.optional(),
    fee: z.int().nonnegative().nullable(),
    feeCurrency: z.enum(currencyCodes),
    valuations: z.array(valuationSchema),
    revision,
  }),
  z.strictObject({
    action: z.literal("reviewSale"),
    oneOff: z.literal(true).optional(),
    correction: z.strictObject({
      fee: z.int().nonnegative().nullable(),
      feeCurrency: z.enum(currencyCodes),
      rate: rateSchema,
      rateMethod: bankRateMethod,
      source: z.string().trim().min(1).max(250),
    }).optional(),
    payment: z
      .strictObject({
        date: z.iso.date(),
        conversionDate: z.iso.date(),
        source: z.string().trim().min(1).max(250),
      })
      .optional(),
    fxReviewed: z.boolean().optional(),
    id,
    vatDate: z.iso.date().nullable(),
    confirmed: z.boolean(),
    valuations: z.array(valuationSchema).max(2),
    revision,
  }),
  z.strictObject({
    action: z.literal("reverse"),
    bankId: id,
    paymentId: id.optional(),
    revision,
  }),
]);

/** Draft sent by a drawer before the schema fills defaults such as import decisions. */
export type BankRequest = z.input<typeof bankCommandSchema>;

/** Validated command received by a bank handler. */
export type BankCommand = z.infer<typeof bankCommandSchema>;
