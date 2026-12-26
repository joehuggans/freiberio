/**
 * @file Shared ledger record shapes and read models for Bank, Expenses and Taxes.
 * Allocations assign payments to bills or invoices. Matches connect payments to
 * statement rows. See docs/architecture.md and ledger-validation.ts.
 */

import { importReceiptSchema } from "./import-history";
import { importProfileSchema } from "./import-profiles";
import { adjustmentSchema } from "./invoice-adjustment";
import { z } from "zod";
import { externalInvoiceSchema, type ExternalInvoice } from "./external-invoice";
import { maxBankAmount, type BankTransaction } from "./bank";
import {
  currencyCodes,
  vatStatusOptions,
  type CurrencyCode,
  type VatFrequency,
} from "./billing";
import { categoryIds } from "./expense-categories";
import { outsideEuExport } from "./vat";
import { bankRateMethod, convert, rateSchema, valuationSchema } from "./exchange";
import type { Message } from "./i18n";

const id = z.uuid(),
  date = z.iso.date(),
  currency = z.enum(currencyCodes);
const text = z.string().trim().max(250);
const money = z.int().nonnegative().max(maxBankAmount),
  positive = money.positive();
const percent = z.int().min(0).max(10000);
export const purchaseVat = {
  pending: "Check VAT treatment",
  standard: "19% German VAT",
  reduced: "7% German VAT",
  exempt: "Exempt or non-taxable purchase",
  small: "Small business supplier",
  private: "Private supplier",
  eu: "EU service · reverse charge",
  outside: "Non-EU service · reverse charge",
  domestic: "Domestic reverse charge · § 13b",
  import: "Import of goods or other special case",
  foreign: "Foreign VAT",
} as const satisfies Record<string, Message>;
export const directTypes = {
  personal: "Personal",
  transfer: "Transfer between business accounts",
  tax: "VAT advance payment or refund",
  personalTax: "Personal tax paid from the business account",
  refund: "Refund",
  other: "Other",
  standard: "Domestic sales · 19%",
  reduced: "Domestic sales · 7%",
  eu: "EU B2B services · § 18b",
  domestic: "German sales · customer owes VAT",
  export: outsideEuExport.label,
  small: "Domestic small business sale",
} as const satisfies Record<string, Message>;

export const values = <T extends object>(o: T) =>
  Object.keys(o) as (keyof T & string)[];

export const itemSchema = z.strictObject({
  id,
  category: z.enum(categoryIds),
  rentPeriod: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  rentDueDate: date.optional(),
  amount: positive,
  inclusive: z.boolean(),
  vat: z.enum(values(purchaseVat)),
  foreignRate: percent,
  business: percent,
  deduction: percent,
  input: percent,
}).refine((item) => item.category !== "homeRent" || item.vat === "exempt", {
  path: ["vat"],
  message: "No VAT charged",
});

/**
 * One purchase line. inclusive determines whether amount includes VAT. Business use
 * and input entitlement are separate shares in basis points.
 */
export type Item = z.infer<typeof itemSchema>;

export const assetSchema = z.strictObject({
  id,
  itemId: id,
  name: text,
  date,
  method: z.enum(["review", "gwg", "linear", "it"]),
  years: z.int().min(1).max(100),
  basis: text.optional(),
  standalone: z.boolean(),
});

/**
 * Acquisition details for one expense item. The applicable calculator derives the
 * schedule from these values and the item's cost.
 */
export type Asset = z.infer<typeof assetSchema>;

export const expenseSchema = z.strictObject({
  id,
  supplier: text.min(1),
  date,
  currency,
  total: positive,
  status: z.enum(vatStatusOptions.map((v) => v.value)),
  reference: text,
  external: z.boolean(),
  feeStatementKept: z.literal(true).optional(),
  oneOffConversionFee: z.literal(true).optional(),
  documents: z.array(id).max(100),
  notes: z.string().max(5000),
  items: z.array(itemSchema).min(1).max(500),
  vatDate: date.nullable(),
  serviceDate: date.nullable(),
  received: date.nullable(),
  invoiceChecked: z.boolean(),
  valuations: z.array(valuationSchema).max(4),
  confirmed: z.boolean(),
  rule: z.string().max(50).nullable(),
});

/**
 * Supplier bill and evidence references. Payments and assets live in separate ledger
 * collections and are joined by indexLedger.
 */
export type Expense = z.infer<typeof expenseSchema>;

export const methods = {
  bank: "Bank",
  cash: "Cash",
  other: "Other",
  conversion: "Settled through conversion",
} as const;
export const paymentSchema = z.strictObject({
  id,
  date,
  amount: positive,
  currency,
  method: z.enum(values(methods)),
});

/**
 * Cash event in the target’s currency. Its date may differ from both the statement
 * booking and the VAT period.
 */
export type Payment = z.infer<typeof paymentSchema>;

const allocationSchema = z.strictObject({
  id,
  paymentId: id,
  kind: z.enum(["expense", "invoice"]),
  target: z.string().min(1).max(100),
  amount: positive,
});
export const matchSchema = z.strictObject({
  id,
  created: z.enum(["expense", "payment"]).optional(),
  paymentId: id,
  bankId: id,
  amount: positive,
  bankAmount: positive,
  rate: rateSchema,
});

/**
 * The payment-side amount and bank-side consumption can use different currencies.
 * Optional origin metadata limits what Undo match may remove.
 */
export type BankMatch = z.infer<typeof matchSchema>;

export const conversionSchema = z.strictObject({
  external: externalInvoiceSchema.optional(),
  id,
  paymentId: id,
  feeExpense: id.nullable(),
  fxReviewed: z.boolean().optional(),
  vatDate: date.nullable().default(null),
  confirmed: z.boolean().default(false),
  rule: expenseSchema.shape.rule.optional(),
  // null means the fee still needs checking. Zero confirms no separate charge.
  fee: money.nullable(),
  oneOff: z.literal(true).optional(),
  feeCurrency: currency,
  date,
  rate: rateSchema,
  rateMethod: bankRateMethod.optional(),
  source: text.min(1),
  valuations: z.array(valuationSchema).max(2),
});

/**
 * One invoice payment’s settlement and review record, including plain EUR shares. A
 * null fee means unresolved. Zero explicitly records no fee.
 */
export type Conversion = z.infer<typeof conversionSchema>;

export const classificationSchema = z.strictObject({
  id,
  bankId: id,
  conversionId: id.optional(),
  status: expenseSchema.shape.status,
  amount: positive,
  kind: z.enum(values(directTypes)),
  reference: text,
  vatDate: date.nullable(),
  vatMinor: money.nullable(),
  confirmed: z.boolean(),
  rule: expenseSchema.shape.rule.optional(),
});

/**
 * Direct treatment of money on a statement row. A personal share can coexist with
 * matches against the rest of the row.
 */
export type Classification = z.infer<typeof classificationSchema>;

/**
 * Confirmation belongs to these facts. Presentation and the confirmation flag itself
 * do not turn an unchanged classification into a new one.
 */
export function sameClassification(a: Classification, b: Classification) {
  return (
    a.bankId === b.bankId &&
    a.amount === b.amount &&
    a.kind === b.kind &&
    a.status === b.status &&
    a.reference === b.reference &&
    a.vatDate === b.vatDate &&
    a.vatMinor === b.vatMinor &&
    a.conversionId === b.conversionId
  );
}

/**
 * Use bank-side amounts even when the bill is denominated in another currency. The
 * existing personal allocation is being replaced, so only matches count.
 */
export function personalLimit(row: BankTransaction, matches: BankMatch[]) {
  return matches.reduce(
    (left, match) => (match.bankId === row.id ? left - match.bankAmount : left),
    Math.abs(row.amountMinor),
  );
}

export const undoConflict =
  "Undo is unavailable because the workspace changed. Your newer changes are safe." satisfies Message;

/**
 * A reference to a single in-memory inverse. Restoring an identical ledger from JSON
 * cannot recreate the association.
 */
export type BankUndo = {
  action: "undo";
  token: string;
  revision: number;
};

/**
 * UI effects of one successful command. continueBank selects work to resume and
 * releasedBank identifies newly available money. The writer attaches the revision.
 */
export type BankSaveResult = {
  continueBank?: string;
  releasedBank?: string;
  undone?: boolean;
  revision?: number;
  undo?: BankUndo;
  notice?: Message;
  ok?: boolean;
  imported?: number;
  skipped?: number;
  disputed?: number;
};

export const documentSchema = z.strictObject({
  id,
  objectId: id,
  filename: text.min(1),
  type: z.enum(["pdf", "png", "jpg", "xml"]),
  size: z
    .int()
    .positive()
    .max(10 * 1024 * 1024),
  digest: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  salt: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  iv: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
});

/**
 * Private metadata for one original. Bills reference id, while objectId locates
 * ciphertext and may change on restore.
 */
export type Receipt = z.infer<typeof documentSchema>;

const historySchema = z.strictObject({
  revision: z.int().nonnegative().optional(),
  at: z.iso.datetime(),
  action: z.string().max(50),
  record: z.string().max(100),
  before: z.string().max(2000000),
});

const list = <T extends z.ZodType>(schema: T) => z.array(schema).max(100000);

export const ledgerSchema = z.strictObject({
  adjustments: list(adjustmentSchema).optional(),
  imports: list(importReceiptSchema).optional(),
  profiles: list(importProfileSchema).optional(),
  revision: z.int().nonnegative(),
  expenses: list(expenseSchema),
  assets: list(assetSchema),
  payments: list(paymentSchema),
  allocations: list(allocationSchema),
  matches: list(matchSchema),
  conversions: list(conversionSchema),
  classifications: list(classificationSchema),
  documents: list(documentSchema),
  history: list(historySchema),
});

/**
 * Normalized financial records inside a workspace backup. This revision counts ledger
 * changes independently of encrypted envelope saves.
 */
export type Ledger = z.infer<typeof ledgerSchema>;

/** Return fresh collections for a workspace that has never saved a bank command. */
export const emptyLedger = (): Ledger => ({
  revision: 0,
  expenses: [],
  assets: [],
  payments: [],
  allocations: [],
  matches: [],
  conversions: [],
  classifications: [],
  documents: [],
  history: [],
});

/**
 * Cumulative rounding follows receipt dates. Preserve same-day order and the slots of
 * unrelated allocations. Only an edit or a match opts into reordering, so reading an
 * existing workspace never changes its confirmed postings.
 * @param edit - Optional proposed date to preview without changing the saved payment.
 */
export function orderInstalments(ledger: Ledger, targets: Set<string>, edit?: Pick<Payment, "id" | "date">) {
  const slots = new Map<string, number[]>();
  ledger.allocations.forEach((a, index) => {
    if (a.kind !== "invoice" || !targets.has(a.target)) return;
    const group = slots.get(a.target) ?? [];
    group.push(index);
    slots.set(a.target, group);
  });
  if (![...slots.values()].some((group) => group.length > 1)) return ledger;
  const dates = new Map(ledger.payments.map((p) => [p.id, p.date]));
  if (edit) dates.set(edit.id, edit.date);
  const allocations = ledger.allocations.slice();
  for (const group of slots.values()) {
    const ordered = group.map((i) => allocations[i]).sort((a, b) =>
      dates.get(a.paymentId)!.localeCompare(dates.get(b.paymentId)!));
    group.forEach((index, i) => { allocations[index] = ordered[i]; });
  }
  return { ...ledger, allocations };
}

/**
 * One payment per allocation keeps dates, tax review and unlinking independent. A
 * statement credit may fund several of these payments.
 * Build one balance lookup for the current allocation order. before returns
 * cumulative minor units preceding a payment, which fixes the rounding basis. A
 * cancelled receivable can still hold a customer credit.
 */
export function invoiceBalances(ledger: Ledger | undefined) {
  const reversals = new Set(
    ledger?.adjustments
      ?.filter((a) => a.kind !== "details")
      .map((a) => a.originalId),
  );
  const totals = new Map<string, number>(),
    offsets = new Map<string, number>();
  // invoicePreview needs the amount already paid immediately before each
  // instalment to reproduce its share of the frozen line totals and VAT.
  for (const a of ledger?.allocations ?? []) {
    if (a.kind !== "invoice") continue;
    const before = totals.get(a.target) ?? 0;
    offsets.set(a.paymentId, before);
    totals.set(a.target, before + a.amount);
  }
  return {
    before: (payment: string) => offsets.get(payment) ?? 0,
    balance: (id: string, total: number) => {
      const received = totals.get(id) ?? 0;
      const cancelled = reversals.has(id);
      // Cancellation ends the receivable. Cash already received is still
      // a credit until separately resolved. No refund is implied here.
      const outstanding = cancelled ? 0 : total - received;
      return {
        received,
        outstanding,
        cancelled,
        credit: cancelled ? received : 0,
        paid: !cancelled && outstanding === 0,
      };
    },
  };
}

/**
 * Common read model reconstructed from an issued snapshot or the external invoice
 * facts on a conversion. See finance in ledger-validation.ts.
 */
export type SalesInvoice = {
  external?: ExternalInvoice;
  due?: string;
  id: string;
  number: string;
  client: string;
  country: string;
  currency: CurrencyCode;
  total: number;
  date: string;
  status: Expense["status"];
  serviceDate: string;
  lines: { net: number; vat: number; reason: string | null; rate: number }[];
};

/**
 * Statement rows, invoices and tax settings projected over a ledger. Treat references
 * as belonging to the source snapshot.
 */
export type Finance = {
  taxHistory?: import("./profile-history").TaxTimeline;
  clients?: Pick<import("./types").Client, "id" | "name" | "billingName" | "archived">[];
  accounts?: import("./bank").BankAccount[];
  ledger: Ledger;
  vatFrequency: VatFrequency;
  rows: BankTransaction[];
  invoices: SalesInvoice[];
  status: Expense["status"];
};

/**
 * Editor view of a payment with all its bank links attached, including partial
 * matches.
 */
export type ExpensePayment = Payment & { links: BankMatch[] };

/**
 * A complete expense edit assembled from several ledger collections. Clone before
 * editing because some records may still be shared.
 */
export type Draft = {
  expense: Expense;
  assets: Asset[];
  payments: ExpensePayment[];
};

/**
 * Compare the facts that determine amounts and timing in both the editor and writer.
 * Evidence and bank links can change independently, so callers still have to check
 * eligibility before preserving a confirmed review. JSON omits undefined
 * optional fields. The order of the remaining keys, items, assets and
 * payments matters here. See docs/architecture.md#comparing-saved-records.
 */
export function taxFacts(d: Draft) {
  const { notes, documents, external, feeStatementKept, confirmed, rule, ...facts } = d.expense;
  return JSON.stringify({
    ...facts,
    assets: d.assets,
    payments: d.payments.map(({ links, ...p }) => p),
  });
}

/**
 * Index a single ledger snapshot by payment and item IDs. Reuse for batches of
 * drafts. Rebuild after a mutation unless the operation explicitly needs the prior
 * links.
 */
export function indexLedger(b: Ledger) {
  const links = new Map<string, BankMatch[]>();
  for (const m of b.matches) {
    const list = links.get(m.paymentId) ?? [];
    list.push(m);
    links.set(m.paymentId, list);
  }
  const targets = new Map(b.allocations.map((a) => [a.paymentId, a]));
  const payments = new Map<string, ExpensePayment[]>();
  for (const p of b.payments) {
    const a = targets.get(p.id);
    if (a?.kind !== "expense") continue;
    const list = payments.get(a.target) ?? [];
    list.push({ ...p, links: links.get(p.id) ?? [] });
    payments.set(a.target, list);
  }
  const assets = new Map(b.assets.map((a) => [a.itemId, a]));
  function draft(e: Expense): Draft {
    return {
      expense: e,
      assets: e.items.flatMap((i) => assets.get(i.id) ?? []),
      payments: payments.get(e.id) ?? [],
    };
  }
  return { draft, links, targets };
}

/**
 * Assemble one bill with its assets and linked payments. Use indexLedger once for a
 * list of bills.
 */
export function draftOf(b: Ledger, e: Expense) {
  return indexLedger(b).draft(e);
}

/**
 * Determine what an individual match may undo from its recorded origin, coverage and
 * surviving dependencies. Old matches without an origin keep the payment.
 */
export function expenseMatchUndo(d: Draft, payment: ExpensePayment, match: BankMatch) {
  const removePayment = !!match.created && payment.links.length === 1 && match.amount === payment.amount;
  const deleteExpense = removePayment && match.created === "expense" && d.payments.length === 1;
  return { removePayment, deleteExpense };
}

export function feeCategory(category: Item["category"]) {
  return category === "bank" || category === "conversion";
}

/**
 * Require every line to be a fee recorded without VAT before accepting the special
 * statement evidence route.
 */
export function exemptFee(e: Expense) {
  return e.items.length > 0 && e.items.every((i) => feeCategory(i.category) && i.vat === "exempt");
}

/**
 * Rebuild proof from the current statement links. A payment with its fee deducted
 * only proves the net credit unless the statement identifies the fee.
 * @returns A lookup that can check proposed links on a draft against this snapshot.
 */
export function feeStatementIndex({ ledger, rows }: Finance) {
  const bank = new Map(rows.map((r) => [r.id, r]));
  const credits = new Map(ledger.matches.map((m) => [m.paymentId, bank.get(m.bankId)]));
  const conversions = new Map(ledger.conversions.map((c) => [c.id, c]));
  const charges = new Map<string, BankTransaction>();
  for (const c of ledger.conversions) {
    if (!c.feeExpense || !c.fee) continue;
    const credit = credits.get(c.paymentId);
    if (credit?.fee?.amount === c.fee && credit.fee.currency === c.feeCurrency)
      charges.set(c.feeExpense, credit);
  }
  // An explicitly linked fee debit on the source account is also evidence.
  const payments = new Map(ledger.payments.map((p) => [p.id, p]));
  for (const entry of ledger.classifications) {
    if (!entry.conversionId) continue;
    const c = conversions.get(entry.conversionId);
    if (!c?.feeExpense) continue;
    const payment = payments.get(c.paymentId);
    const credit = credits.get(c.paymentId);
    const row = bank.get(entry.bankId);
    if (row && credit && payment && conversionLeg(c, payment, row, credit.currencyCode) === "fee")
      charges.set(c.feeExpense, row);
  }
  return ({ expense: e, payments }: Draft): BankTransaction | undefined => {
    if (!exemptFee(e) || payments.length !== 1) return;
    const [payment] = payments;
    if (payment.amount !== e.total || payment.currency !== e.currency) return;
    if (payment.method === "conversion") return charges.get(e.id);
    // A standalone fee must account for the entire debit, not just a
    // manually allocated share of a larger purchase.
    if (payment.method !== "bank" || payment.links.length !== 1) return;
    const [link] = payment.links;
    const row = bank.get(link.bankId);
    if (row && row.currencyCode === e.currency && row.amountMinor === -e.total &&
        link.amount === e.total && link.bankAmount === e.total) return row;
  };
}

/**
 * Apply the app’s rent and fee exceptions to the evidence check. Legal sufficiency of
 * the records remains a separate review.
 */
export function receiptOptional(e: Expense, statement?: BankTransaction) {
  return (e.items.length > 0 && e.items.every((item) => item.category === "homeRent")) ||
    (exemptFee(e) && (!!statement || !!e.feeStatementKept));
}

/**
 * Choose the evidence label and missing-proof status used by the editor and tax
 * preview. Supply the verified statement when one qualifies.
 */
export function evidence(e: Expense, statement?: BankTransaction) {
  if (e.documents.length) return "Receipt uploaded" as const;
  if (e.external && e.reference.trim()) return "Evidence stored externally" as const;
  if (exemptFee(e)) {
    if (statement) return "Linked bank statement" as const;
    if (e.feeStatementKept) return "Fee statement kept separately" as const;
  }
  return receiptOptional(e) ? "Receipt optional" as const : "Missing evidence" as const;
}

/**
 * Compute bill settlement and bank matching independently in bill minor units. A paid
 * bill can still have an open bank match.
 */
export function progress(payments: ExpensePayment[], total: number) {
  const paid = payments.reduce((sum, p) => sum + p.amount, 0);
  // "open" is the paid amount still awaiting a statement match, in bill
  // currency. "remaining" below is the amount still owed to the supplier.
  const open = payments.reduce(
    (sum, p) =>
      p.method === "bank"
        ? sum + p.amount - p.links.reduce((s, m) => s + m.amount, 0)
        : sum,
    0,
  );
  const status =
    paid === 0 ? "Unpaid" : paid === total ? "Paid" : "Partially paid";
  const matching =
    !paid || open === paid
      ? "Unmatched"
      : open
        ? "Partially matched"
        : "Fully matched";
  return { paid, open, remaining: total - paid, status, matching } as const;
}

/**
 * Return the positive amount already consumed on each statement row. A foreign
 * payment's amount is in the wrong currency for this limit.
 */
export function bankBalances(b: Ledger) {
  const used = new Map<string, number>();
  for (const m of b.matches)
    used.set(m.bankId, (used.get(m.bankId) ?? 0) + m.bankAmount);
  for (const c of b.classifications)
    used.set(c.bankId, (used.get(c.bankId) ?? 0) + c.amount);
  return used;
}

export type AllocationIssue =
  | { kind: "limit"; maximum: number; excess: number; currency: CurrencyCode }
  | { kind: "positive" | "link" | "rate" }
  | { kind: "conversion"; expected: number; currency: CurrencyCode };

/**
 * Replace only this expense's saved links with its draft. A row's maximum leaves room
 * for every other allocation, including a personal remainder.
 * @returns Per-payment and per-link issues and available amounts for the editor.
 * Final persistence checks run independently in validateLedger.
 */
export function expenseAllocations(
  data: Finance,
  { expense, payments }: Draft,
) {
  const used = bankBalances(data.ledger);
  const savedPayments = draftOf(data.ledger, expense).payments;
  const sharedPayments = new Set(
    savedPayments.filter((p) => p.links.length > 1).map((p) => p.id),
  );
  for (const p of savedPayments)
    for (const l of p.links)
      used.set(l.bankId, (used.get(l.bankId) ?? 0) - l.bankAmount);
  const allocated = new Map<string, number>();
  for (const p of payments)
    for (const l of p.links) {
      used.set(l.bankId, (used.get(l.bankId) ?? 0) + l.bankAmount);
      allocated.set(l.bankId, (allocated.get(l.bankId) ?? 0) + l.bankAmount);
    }
  const balance = (row: BankTransaction) =>
    -row.amountMinor - (used.get(row.id) ?? 0);
  const rows = new Map(data.rows.map((row) => [row.id, row]));
  const paymentIssues = new Map<string, AllocationIssue>();
  const linkIssues = new Map<string, AllocationIssue>();
  const state = progress(payments, expense.total);
  function limit(
    amount: number,
    remaining: number,
    currency: CurrencyCode,
  ): AllocationIssue | undefined {
    if (amount <= 0) return { kind: "positive" };
    if (remaining >= 0) return;
    const maximum = Math.max(0, amount + remaining);
    return { kind: "limit", maximum, excess: amount - maximum, currency };
  }
  for (const p of payments) {
    const paymentIssue = limit(p.amount, state.remaining, p.currency);
    if (paymentIssue) paymentIssues.set(p.id, paymentIssue);
    const available = p.amount - p.links.reduce((s, l) => s + l.amount, 0);
    const seen = new Set<string>();
    for (const l of p.links) {
      const row = rows.get(l.bankId);
      if (
        !row ||
        row.amountMinor >= 0 ||
        p.method !== "bank" ||
        seen.has(l.bankId)
      ) {
        linkIssues.set(l.id, { kind: "link" });
        continue;
      }
      seen.add(l.bankId);
      const same = p.currency === row.currencyCode;
      const issue =
        limit(
          l.amount,
          same ? Math.min(available, balance(row)) : available,
          p.currency,
        ) ?? limit(l.bankAmount, balance(row), row.currencyCode);
      if (issue) linkIssues.set(l.id, issue);
      else if (same) {
        if (l.amount !== l.bankAmount || l.rate !== "1")
          linkIssues.set(l.id, { kind: "link" });
      } else {
        try {
          const expected = convert(
            l.amount,
            p.currency,
            row.currencyCode,
            l.rate,
          );
          if (!expected) linkIssues.set(l.id, { kind: "rate" });
          else if (expected !== l.bankAmount)
            linkIssues.set(l.id, {
              kind: "conversion",
              expected,
              currency: row.currencyCode,
            });
        } catch {
          linkIssues.set(l.id, { kind: "rate" });
        }
      }
    }
  }
  return {
    state,
    rows,
    allocated,
    balance,
    paymentIssues,
    linkIssues,
    sharedPayments,
    invalid: !!(paymentIssues.size || linkIssues.size),
  };
}

/**
 * Some providers export the original gross, others the amount exchanged after
 * deducting a source-currency fee. Neither permits a conflicting fee.
 */
export function matchesStatement(
  row: BankTransaction,
  invoice: Pick<SalesInvoice, "total" | "currency">,
  fee: number,
  feeCurrency: CurrencyCode,
) {
  if (
    row.fee?.amount &&
    (fee !== row.fee.amount || feeCurrency !== row.fee.currency)
  )
    return false;
  if (!row.original) return true;
  const principal =
    invoice.total - (invoice.currency === feeCurrency ? fee : 0);
  return (
    row.original.currency === invoice.currency &&
    (row.original.amount === invoice.total || row.original.amount === principal)
  );
}

/**
 * A later statement for the source account can document the same conversion. These
 * are reconciliation links only. They never create a second payment.
 */
export function conversionLeg(
  c: Conversion,
  p: Payment,
  r: BankTransaction,
  bankCurrency: CurrencyCode,
) {
  if (c.fee === null || p.currency !== r.currencyCode || p.currency === bankCurrency) return null;
  const fee = c.feeCurrency === p.currency ? c.fee : 0;
  if (r.amountMinor === p.amount) return "receipt";
  if (r.amountMinor === fee - p.amount) return "exchange";
  if (fee && r.amountMinor === -fee) return "fee";
  return null;
}

/**
 * Return the weighted clues shown for a candidate bill. They rank suggestions only
 * and never establish a payment.
 */
export function matchReasons(
  e: Expense,
  ps: ExpensePayment[],
  row: BankTransaction,
) {
  const tx = (
    row.description +
    " " +
    (row.counterparty ?? "") +
    " " +
    (row.reference ?? "")
  ).toLowerCase();
  const amount = Math.abs(row.amountMinor);
  const { remaining } = progress(ps, e.total);
  const pending = ps.filter(
    (p) =>
      p.method === "bank" &&
      p.links.reduce((s, l) => s + l.amount, 0) < p.amount,
  );
  const reasons: [Message, number][] = [];
  if (
    row.currencyCode === e.currency &&
    (remaining === amount ||
      pending.some(
        (p) => p.amount - p.links.reduce((s, l) => s + l.amount, 0) === amount,
      ))
  )
    reasons.push(["Amount matches", 4]);
  if (pending.some((p) => p.date === row.date) || row.date === e.date)
    reasons.push(["Date matches", 2]);
  if (e.supplier && tx.includes(e.supplier.toLowerCase()))
    reasons.push(["Supplier matches", 2]);
  if (e.reference && tx.includes(e.reference.toLowerCase()))
    reasons.push(["Reference matches", 5]);
  return reasons;
}

/**
 * Sum the visible clues from matchReasons so ranking and the user’s explanation stay
 * aligned.
 */
export function matchScore(
  e: Expense,
  ps: ExpensePayment[],
  row: BankTransaction,
) {
  return matchReasons(e, ps, row).reduce((s, [, weight]) => s + weight, 0);
}

/** Create a line with a fresh ID for a gross amount in bill minor units. */
export function newItem(amount: number): Item {
  return {
    id: crypto.randomUUID(),
    amount,
    category: "other",
    business: 10000,
    deduction: 10000,
    input: 10000,
    foreignRate: 0,
    inclusive: true,
    vat: "pending",
  };
}

/**
 * Seed an unsaved bill and its initial line. This creates no payment, match or tax
 * confirmation.
 */
export function newExpense(
  status: Expense["status"],
  day: string,
  amount = 0,
  currency: CurrencyCode = "EUR",
): Expense {
  return {
    id: crypto.randomUUID(),
    supplier: "",
    date: day,
    currency,
    total: amount,
    status,
    reference: "",
    external: false,
    documents: [],
    notes: "",
    items: [newItem(amount)],
    vatDate: null,
    serviceDate: null,
    received: null,
    invoiceChecked: false,
    valuations: [],
    confirmed: false,
    rule: null,
  };
}

/**
 * List credits with unused funds for an outstanding invoice. Prefer an exact amount
 * and currency, client name and complete invoice reference consistent with the
 * statement. Keep weaker candidates available for manual review.
 */
export function invoiceCredits(data: Finance, id: string) {
  const invoice = data.invoices.find((i) => i.id === id);
  if (!invoice) return [];
  const { outstanding } = invoiceBalances(data.ledger).balance(
    id,
    invoice.total,
  );
  if (outstanding <= 0) return [];
  const used = bankBalances(data.ledger);
  const normal = (s: string) => s.toLowerCase().trim().replace(/\s+/gu, " ");
  // Issued numbers consist of alphanumeric segments and hyphens.
  const reference = new RegExp(
    "(?<![a-z0-9-])" + normal(invoice.number) + "(?![a-z0-9-])",
  );
  return data.rows
    .flatMap((row) => {
      const available = row.amountMinor - (used.get(row.id) ?? 0);
      if (available <= 0) return [];
      const text = normal(
        [row.description, row.reference, row.counterparty].join(" "),
      );
      const suggested =
        available === outstanding &&
        row.currencyCode === invoice.currency &&
        text.includes(normal(invoice.client)) &&
        reference.test(text) &&
        matchesStatement(row, invoice, 0, row.currencyCode);
      return [{ row, available, suggested }];
    })
    .sort(
      (a, b) =>
        Number(b.suggested) - Number(a.suggested) ||
        b.row.date.localeCompare(a.row.date),
    );
}
