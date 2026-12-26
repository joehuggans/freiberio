/**
 * @file Parse and cross-check annual activity and result documents before running
 * either driver. Keep expected amounts independent of production calculations. See
 * docs/tax-year-testing.md.
 */

import { parse } from "yaml";
import { z } from "zod";
import { rateSchema } from "../../src/lib/exchange";
import { maxBankAmount } from "../../src/lib/bank";
import { selectableCategoryIds } from "../../src/lib/expense-categories";
import { assetSchema, itemSchema } from "../../src/lib/ledger";
import { periodsFor, transferLegs } from "./calendar";

// The YAML boundary lives in Node. Only validated activity data goes into the page.
const text = z.string().trim().min(1);
const reference = z.string().max(200).regex(/^[a-zA-Z0-9_-]+$/);
const date = z.iso.date();
const at = z.string().regex(/^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/)
  .refine((value) => date.safeParse(value.slice(0, 10)).success, "Invalid calendar date")
  .transform((value) => Date.parse(value.replace(" ", "T") + ":00Z"));
const cents = z.number().refine((n) => Number.isSafeInteger(Math.round(n * 100)) &&
  Math.round(n * 100) / 100 === n, "Use at most two decimal places")
  .transform((n) => Math.round(n * 100));
const amount = cents.pipe(z.int().positive().max(maxBankAmount));
const account = text.max(100);

type TransactionKind = "purchase" | "tax" | "transfer" | "sale";

const description = text.max(2000).optional();
const invoiceRate = z.int().positive().max(100);
const billingCurrency = z.enum(["EUR", "GBP"]).default("EUR");
const country = z.enum(["DE", "AT", "GB"]).default("DE");
const saleReason = z.enum(["REVERSE_CHARGE_EU", "OUTSIDE_GERMANY", "SMALL_BUSINESS"]);
// The calendar spans the preceding December to the following January.
const taxYear = z.int().min(1001).max(9998);
const identity = { profile: z.string().regex(/^[a-z][a-z0-9-]*$/), year: taxYear };
const period = z.string().regex(/^(Q[1-4]|0[1-9]|1[0-2])$/);
const move = z.strictObject({ reference, moveTo: at });
const purchase = z.strictObject({
  at, action: z.literal("purchase"), reference, account: account.optional(), supplier: text.max(250), description,
  category: z.enum(selectableCategoryIds), net: amount, vat: cents.pipe(z.int().nonnegative()),
  vatTreatment: z.enum(["standard", "reduced", "exempt", "small", "private"]).default("standard"),
  receipt: z.boolean().default(true),
  businessPercent: z.number().positive().max(100).multipleOf(0.01).default(100),
  asset: assetSchema.omit({ id: true, itemId: true, date: true }).optional(),
  rentPeriod: itemSchema.shape.rentPeriod, rentDueDate: itemSchema.shape.rentDueDate,
});
const payTax = z.strictObject({
  at, action: z.literal("pay-tax"), type: z.enum(["vat", "vat-refund", "personal"]),
  reference, account: account.optional(), period: period.optional(), amount, description,
});
const entryLines = z.array(z.strictObject({ description: text, vatPercent: invoiceRate })).min(2);
const activity = z.discriminatedUnion("action", [
  z.strictObject({ at, action: z.literal("open-practice") }),
  z.strictObject({ at, action: z.literal("change-address"), street: text, effectiveFrom: date }),
  purchase,
  payTax,
  z.strictObject({ at, action: z.literal("transfer"), from: account, to: account, reference, amount, description }),
  z.strictObject({ at, action: z.literal("work"), project: text, description,
    hours: z.number().positive().lt(24).refine((n) => Number.isInteger(n * 3600), "Use whole seconds") }),
  z.strictObject({
    at, action: z.literal("draft-invoice"), client: text.optional(),
    groupBy: z.enum(["project", "entry"]).default("project"),
    notes: z.string().max(2000).default(""), vatPercent: invoiceRate.optional(), vatReason: saleReason.optional(),
    entryLines: entryLines.optional(),
  }),
  z.strictObject({ at, action: z.literal("issue-invoice") }),
  z.strictObject({
    at, action: z.literal("receive-payment"), reference, amount, description, account: account.optional(),
    invoice: text.optional(), parts: z.array(z.strictObject({ invoice: text, amount })).min(2).optional(),
  }),
  z.strictObject({ at, action: z.literal("import-statement"), account: account.optional(), includePreviousPayment: z.boolean().default(false) }),
  z.strictObject({ at, action: z.literal("confirm-expenses") }),
  z.strictObject({ at, action: z.literal("classify-taxes") }),
  z.strictObject({ at, action: z.literal("classify-transfers") }),
  z.strictObject({ at, action: z.literal("match-payment"), reference: reference.optional(), feeGbp: amount.optional() }),
  z.strictObject({ at, action: z.literal("confirm-sale"), reference: reference.optional(), vatDate: date.nullable() }),
  z.strictObject({ at, action: z.literal("confirm-fee"), reference, statementKept: z.literal(true) }),
  z.strictObject({ at, action: z.literal("restore-backup") }),
  z.strictObject({ at, action: z.literal("close-month") }),
  z.strictObject({ at, action: z.literal("review-year") }),
]);
const activities = z.strictObject({
  ...identity, start: at, title: z.strictObject({ en: text, de: text }),
  business: z.strictObject({
    name: text, street: text, city: text, postalCode: z.string().regex(/^\d{5}$/),
    taxNumber: text, vatId: z.string().regex(/^DE\d{9}$/).optional(), bankAccount: account, hourlyRate: amount, service: text, vatStatus: z.enum(["regular", "small_business"]),
    vatFrequency: z.enum(["monthly", "quarterly", "yearly"]), billingCurrency,
    invoiceVatPercent: z.union([invoiceRate, z.literal(0)]),
    invoiceVatReason: saleReason.optional(),
  }),
  clients: z.array(z.strictObject({
    name: text, street: text, project: text, countryCode: country, vatId: text.optional(), city: text.optional(), postalCode: text.optional(),
  })).min(1),
  vatGbpPerEur: z.record(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), rateSchema).default({}),
  annualReview: z.strictObject({ declaredAdvances: cents, paymentsOnly: cents }).nullable(),
  activities: z.array(activity).min(1),
  reviewPurchases: z.array(purchase).default([]),
  variants: z.strictObject({
    delayedPurchase: move, earlyPayment: move,
    missingReceipt: z.strictObject({ reference, removeAt: at, reattachAt: at }),
    mixed: z.array(z.discriminatedUnion("action", [purchase, payTax])).min(1),
  }).optional(),
});

export type Scenario = z.infer<typeof activities>;
export type ScenarioInput = z.input<typeof activities>;
export type Activity = z.infer<typeof activity>;
export type Move = z.infer<typeof move>;

function checkCalendar(scenario: Scenario) {
  const { clients, activities, year, variants } = scenario;
  if (scenario.start < Date.UTC(year - 1, 11, 1) || scenario.start >= Date.UTC(year, 1, 1))
    throw new Error("Start in the previous December or the reporting January");
  const projects = new Map(clients.map((c) => [c.project, c.name]));
  if (projects.size !== clients.length || new Set(clients.map((c) => c.name)).size !== clients.length)
    throw new Error("Client and project names must be unique");
  const { business } = scenario;
  const sterling = business.billingCurrency === "GBP";
  const small = business.vatStatus === "small_business";
  if (small !== (business.vatFrequency === "yearly") || small !== (scenario.annualReview === null) ||
      small !== (business.invoiceVatReason === "SMALL_BUSINESS"))
    throw new Error("The domestic small business scenario requires yearly settings and no VAT worksheet");
  if (!!business.invoiceVatReason !== (business.invoiceVatPercent === 0) ||
      (sterling && business.invoiceVatReason !== "OUTSIDE_GERMANY"))
    throw new Error("Check the default rate and VAT reason");
  for (const client of clients) {
    if (client.countryCode !== "DE" && (!client.city || !client.postalCode))
      throw new Error("Missing international client address");
    if (client.countryCode === "AT" && (!business.vatId || !/^ATU\d{8}$/.test(client.vatId ?? "")))
      throw new Error("Supply both VAT IDs for Austrian reverse charge");
    if ((sterling && client.countryCode !== "GB") || (small && client.countryCode !== "DE"))
      throw new Error("Check client country against the selected invoice treatment");
  }
  for (const month of Object.keys(scenario.vatGbpPerEur)) {
    if (!sterling || !month.startsWith(year + "-")) throw new Error("Unexpected GBP per EUR VAT quote for " + month);
  }
  const pendingFees = new Set<string>();
  const references = new Set<string>();
  const purchases = new Map<string, boolean>();
  const accountsWithCredits = new Set<string>();
  const periods = periodsFor(scenario.business.vatFrequency);
  const pending = new Map<string, { account: string; kind: TransactionKind }>();
  const sales = new Map<string, "received" | "imported" | "matched" | "confirmed">();
  const batches = new Set<TransactionKind>();
  let through = scenario.start;
  let month = 1;
  let project: string | undefined;
  let draft = false;
  let issued = 0;
  let issuedThisMonth = 0;
  for (const [i, step] of activities.entries()) {
    const day = new Date(step.at);
    function fail(why: string): never {
      throw new Error(day.toISOString().slice(0, 10) + " " + step.action + " — " + why);
    }
    function queue(ref: string, kind: TransactionKind, account = scenario.business.bankAccount) {
      if (account === "private") fail("The private account has no business statement");
      if (references.has(ref)) fail("Duplicate bank reference " + ref);
      references.add(ref);
      pending.set(ref, { kind, account });
    }
    if (step.at <= through) fail("Activities must be in order and cannot overlap");
    through = step.at;
    if (step.action === "review-year") {
      if (month !== 13 || day.getUTCFullYear() !== year + 1 || day.getUTCMonth() !== 0 ||
          i !== activities.length - 1) fail("Review the year last, in the following January");
      continue;
    }
    if (day.getUTCFullYear() !== year || day.getUTCMonth() + 1 !== month)
      fail("Expected activity in month " + month + " of " + year);
    if ((step.action === "open-practice") !== (i === 0)) fail("Open the practice once at the start");
    switch (step.action) {
      case "change-address":
        if (!step.effectiveFrom.startsWith(year + "-")) fail("Address change outside reporting year");
        break;
      case "work":
        if (!projects.has(step.project)) fail("Unknown project " + step.project);
        if (draft || (project && step.project !== project))
          fail("Finish the current project's invoice before starting another project");
        project = step.project;
        through += step.hours * 3600000;
        if (new Date(through).getUTCDate() !== day.getUTCDate()) fail("A visit must finish the same day");
        break;
      case "draft-invoice": {
        if (!project || draft) fail("Missing earlier work for this draft");
        const client = clients.find((c) => c.project === project)!;
        if (step.client && step.client !== client.name) fail("Invoice client does not own the project");
        const reason = step.vatReason ?? business.invoiceVatReason;
        if (step.entryLines && (reason || step.vatPercent || step.groupBy !== "entry"))
          fail("Specify rates only on the individual domestic invoice lines");
        if ((reason && step.vatPercent !== undefined) ||
            (reason === "SMALL_BUSINESS") !== small ||
            (reason === "REVERSE_CHARGE_EU") !== (client.countryCode === "AT") ||
            (reason === "OUTSIDE_GERMANY") !== (client.countryCode === "GB"))
          fail("Specify the correct VAT treatment for this service and client");
        draft = true;
        break;
      }
      case "issue-invoice":
        if (!draft) fail("Missing earlier draft-invoice");
        draft = false;
        project = undefined;
        issued++;
        issuedThisMonth++;
        break;
      case "purchase":
        purchases.set(step.reference, step.receipt);
        if (step.net + step.vat > maxBankAmount) fail("Purchase exceeds the bank amount limit");
        if (step.category === "homeRent" && step.vatTreatment !== "exempt") fail("Home rent must use exempt VAT");
        if (step.category !== "homeRent" && (step.rentPeriod || step.rentDueDate))
          fail("Rent timing only applies to homeRent");
        queue(step.reference, "purchase", step.account);
        break;
      case "pay-tax":
        if (step.type !== "personal" && !periods.some((p) => p.id === step.period))
          fail("Specify the VAT period for this filing frequency");
        if (step.type === "personal" && step.period) fail("VAT period does not apply to personal tax");
        queue(step.reference, "tax", step.account);
        break;
      case "transfer":
        if (step.from === step.to) fail("Transfer accounts must be different");
        for (const leg of transferLegs(step)) queue(leg.reference, "transfer", leg.account);
        break;
      case "receive-payment":
        if (!issued || (!step.invoice && draft)) fail("Missing earlier issue-invoice");
        if (step.parts) {
          if (step.invoice || sterling || new Set(step.parts.map((p) => p.invoice)).size !== step.parts.length ||
              step.parts.reduce((sum, p) => sum + p.amount, 0) !== step.amount)
            fail("Split the EUR credit exactly across distinct invoices");
        } else if (!step.invoice && issuedThisMonth !== 1) fail("Specify the invoice number for this payment");
        queue(step.reference, "sale", step.account);
        sales.set(step.reference, "received");
        break;
      case "import-statement": {
        const account = step.account ?? scenario.business.bankAccount;
        if (step.includePreviousPayment && !accountsWithCredits.has(account))
          fail("No previous payment on this account to include");
        const rows = [...pending].filter(([, row]) => row.account === account);
        if (!rows.length) fail("No transactions to import for " + account);
        for (const [ref, row] of rows) {
          pending.delete(ref);
          if (row.kind === "sale") {
            sales.set(ref, "imported");
            accountsWithCredits.add(account);
          } else batches.add(row.kind);
        }
        break;
      }
      case "confirm-expenses":
      case "classify-taxes":
      case "classify-transfers": {
        const kind = step.action === "confirm-expenses" ? "purchase" :
          step.action === "classify-taxes" ? "tax" : "transfer";
        if (!batches.delete(kind)) fail("Missing earlier import-statement for " + kind);
        break;
      }
      case "match-payment":
      case "confirm-sale": {
        const ref = step.reference ?? (sales.size === 1 ? [...sales.keys()][0] : undefined);
        if (!ref) fail("Specify the payment reference");
        if (step.action === "match-payment") {
          if (sales.get(ref) !== "imported") fail("Expected an unmatched imported credit " + ref);
          if (sterling !== !!step.feeGbp) fail("Enter a GBP fee only for a GBP settlement");
          if (step.feeGbp) pendingFees.add(ref);
          sales.set(ref, "matched");
        } else {
          if (sales.get(ref) !== "matched") fail("Missing earlier match-payment for " + ref);
          if (small !== (step.vatDate === null)) fail("Check whether a VAT date applies");
          if (step.vatDate && !step.vatDate.startsWith(year + "-")) fail("VAT date outside reporting year");
          const month = step.vatDate?.slice(0, 7) ?? "";
          if (sterling && !scenario.vatGbpPerEur[month]) fail("Missing GBP per EUR VAT quote for " + month);
          sales.set(ref, "confirmed");
        }
        break;
      }
      case "confirm-fee":
        if (!pendingFees.delete(step.reference)) fail("No unconfirmed fee for " + step.reference);
        break;
      case "close-month":
        if (pendingFees.size) fail("Confirm the conversion fee separately");
        if (draft || project) fail("Missing earlier issue-invoice");
        if (pending.size || batches.size || [...sales.values()].some((state) => state !== "confirmed"))
          fail("Finish importing, matching and confirming the month's transactions");
        sales.clear();
        issuedThisMonth = 0;
        month++;
        break;
    }
  }
  if (activities.at(-1)?.action !== "review-year") throw new Error("Missing January review");
  if (!variants) return scenario;
  for (const variant of [variants.delayedPurchase, variants.earlyPayment, variants.missingReceipt])
    if (!purchases.has(variant.reference)) throw new Error("Unknown purchase reference " + variant.reference);
  if (!purchases.get(variants.missingReceipt.reference)) throw new Error("Cannot remove a missing receipt");
  const { removeAt, reattachAt } = variants.missingReceipt;
  if (removeAt <= through || reattachAt <= removeAt || reattachAt >= Date.UTC(year + 1, 1, 1))
    throw new Error("Invalid receipt correction dates");
  return scenario;
}

export function movePurchase(scenario: Scenario, move: Move): Scenario {
  const activities = scenario.activities.map((step) =>
    step.action === "purchase" && step.reference === move.reference ? { ...step, at: move.moveTo } : step);
  // A move can leave the original month without any expenses to confirm.
  const months = new Set(activities.filter((a) => a.action === "purchase").map((a) => new Date(a.at).getUTCMonth()));
  return checkCalendar({ ...scenario, activities: activities
    .filter((a) => a.action !== "confirm-expenses" || months.has(new Date(a.at).getUTCMonth()))
    .sort((a, b) => a.at - b.at) });
}

export function withExtraTransactions(scenario: Scenario) {
  if (!scenario.variants) throw new Error("Missing extra transactions");
  const activities = [...scenario.activities, ...scenario.variants.mixed].sort((a, b) => a.at - b.at);
  return checkCalendar({ ...scenario, activities });
}

export function withReviewPurchases(scenario: Scenario) {
  const activities = [...scenario.activities, ...scenario.reviewPurchases].sort((a, b) => a.at - b.at);
  return checkCalendar({ ...scenario, activities });
}

const totals = z.strictObject({ income: cents, expenses: cents, profit: cents });
const fields = z.record(z.string().regex(/^[1-9]\d{0,3}$/), cents);
const field = z.int().min(1).max(9999);
const vatFields = z.strictObject({ standard: field, reduced: field, eu: field, outside: field, input: field });
export const yearReference = z.strictObject({
  year: taxYear, revision: text,
  rates: z.strictObject({ standard: invoiceRate, reduced: invoiceRate }),
  advance: vatFields, annual: vatFields,
  income: z.strictObject({ fees: field, collected: field, small: field, outside: field, otherExpenses: field, input: field }).catchall(field),
});

export type YearReference = z.infer<typeof yearReference>;

export type Document = Record<string, unknown>;

export function decodeYaml(input: string | Document): unknown {
  return typeof input === "string" ? parse(input, { maxAliasCount: 0 }) : input;
}

export function parseYearReference(yaml: string | Document) {
  const ref = yearReference.parse(decodeYaml(yaml));
  for (const group of [ref.rates, ref.advance, ref.annual, ref.income]) {
    const values = Object.values(group);
    if (new Set(values).size !== values.length) throw new Error("Duplicate rate or field in " + ref.revision);
  }
  return ref;
}

const vatPeriod = z.strictObject({ fields, sales: cents, net: cents });
const annualVat = z.strictObject({
  fields, totals: z.strictObject({ sales: cents, reverse: cents, input: cents, net: cents }),
});
const purchases = z.array(z.strictObject({ source: reference, date, field, deduction: cents, inputVat: cents }));
const taxPayments = z.array(z.strictObject({ source: reference, date, field, amount: cents, refund: z.literal(true).optional() }));
const income = z.strictObject({ fields, totals });
const payment = z.strictObject({
  source: reference, grouped: z.literal(true).optional(), paid: date, vatDate: date.nullable(), net: amount, vat: cents, account: account.optional(),
  rate: z.union([invoiceRate, z.literal(0)]).optional(),
  shares: z.array(z.strictObject({ rate: invoiceRate, net: amount, vat: cents.pipe(z.int().nonnegative()) })).min(2).optional(),
  conversion: z.strictObject({
    creditEur: amount, feeGbp: amount, feeEur: amount, incomeEur: amount, vatBaseEur: amount,
  }).optional(),
});

export type ExpectedPayment = z.infer<typeof payment>;

const invoice = z.strictObject({
  invoice: text, client: text.optional(), currency: billingCurrency, countryCode: country, vatReason: saleReason.optional(), visits: z.int().positive(),
  sellerStreet: text.optional(), serviceFrom: date, serviceTo: date, issued: date, payments: z.array(payment).min(1),
});
const results = z.strictObject({
  ...identity, revision: text,
  months: z.array(z.strictObject({ invoices: z.array(invoice), yearToDate: totals })).length(12),
  purchases, taxPayments,
  reviews: z.array(z.strictObject({ source: reference, category: z.enum(selectableCategoryIds), reason: text })).default([]),
  transfers: z.array(z.strictObject({
    source: reference, date, account, amount: cents, field: field.optional(),
  })).default([]),
  periods: z.record(period, vatPeriod),
  annual: annualVat.extend({
    declared: cents, balance: cents, usingPaymentsOnly: z.strictObject({ declared: cents, balance: cents }),
  }).nullable(),
  income,
  variants: z.strictObject({
    januaryLines: z.array(z.strictObject({ net: cents, vat: cents })).min(1),
    mixed: z.strictObject({ purchases, taxPayments, q1: vatPeriod, annual: annualVat, income }),
    delayedPurchase: z.strictObject({ source: reference, date, march: totals, Q1: vatPeriod, Q2: vatPeriod }),
    earlyPayment: z.strictObject({ reason: text }),
    missingReceipt: z.strictObject({ reason: text, q4: fields, annual: fields, income: fields }),
  }).optional(),
});

export type Expected = z.infer<typeof results>;
export type JournalInput = z.input<typeof results>;
export type AnnualCase = { scenario: Scenario; expected: Expected; reference: YearReference };

/**
 * Validate the base calendar and exercise any declared variants before starting the
 * replay.
 */
export function parseActivities(yaml: string | Document) {
  const value = checkCalendar(activities.parse(decodeYaml(yaml)));
  if (value.reviewPurchases.length) withReviewPurchases(value);
  if (value.variants) {
    movePurchase(value, value.variants.delayedPurchase);
    movePurchase(value, value.variants.earlyPayment);
    withExtraTransactions(value);
  }
  return value;
}

export function parseResults(yaml: string | Document) {
  return checkResults(results.parse(decodeYaml(yaml)));
}

/**
 * Check internal consistency of the expected journal, including payment groups and
 * source references, independently of the rendered report.
 */
export function checkResults(value: Expected) {
  const numbers = new Set<string>();
  const groups = new Map<string, { paid: string; invoices: Set<string> }>();
  const entries = [...value.purchases, ...value.taxPayments, ...value.transfers];
  const sources = entries.map((row) => row.source);
  const variants = value.variants;
  const extra = variants ? [variants.delayedPurchase, ...variants.mixed.purchases, ...variants.mixed.taxPayments] : [];
  for (const row of [...entries, ...extra]) {
    if (!row.date.startsWith(value.year + "-")) throw new Error("Journal date outside reporting year for " + row.source);
  }
  for (const [i, month] of value.months.entries()) {
    for (const bill of month.invoices) {
      if (numbers.has(bill.invoice) || bill.issued.slice(0, 7) !== value.year + "-" + String(i + 1).padStart(2, "0"))
        throw new Error("Duplicate or misplaced invoice " + bill.invoice);
      if (!bill.serviceFrom.startsWith(value.year + "-") || bill.serviceTo < bill.serviceFrom || bill.issued < bill.serviceTo)
        throw new Error("Invalid service dates for " + bill.invoice);
      const sterling = bill.currency === "GBP";
      const reason = bill.vatReason;
      if ((reason === "OUTSIDE_GERMANY") !== (bill.countryCode === "GB") ||
          (reason === "REVERSE_CHARGE_EU") !== (bill.countryCode === "AT") ||
          (reason === "SMALL_BUSINESS") !== (value.annual === null) ||
          (sterling && (bill.countryCode !== "GB" || bill.payments.length !== 1)) ||
          bill.payments.some((p) => !!p.conversion !== sterling || (p.rate === 0) !== !!reason ||
            (!!reason && p.vat !== 0) || (p.vatDate === null) !== (reason === "SMALL_BUSINESS")))
        throw new Error("Check expected currency, VAT and settlement for " + bill.invoice);
      const lines = bill.payments[0].shares;
      for (const payment of bill.payments) {
        const { shares } = payment;
        if (shares?.length !== lines?.length || (shares && (payment.rate !== undefined || bill.vatReason ||
            payment.grouped || shares.some((line, i) => line.rate !== lines![i].rate) ||
            shares.reduce((sum, line) => sum + line.net, 0) !== payment.net ||
            shares.reduce((sum, line) => sum + line.vat, 0) !== payment.vat)))
          throw new Error("Check line shares for " + payment.source);
      }
      numbers.add(bill.invoice);
      for (const p of bill.payments) {
        if (!p.grouped) {
          sources.push(p.source);
          continue;
        }
        const group = groups.get(p.source) ?? { paid: p.paid, invoices: new Set<string>() };
        if (sterling || group.paid !== p.paid || group.invoices.has(bill.invoice))
          throw new Error("Invalid grouped EUR payment " + p.source);
        group.invoices.add(bill.invoice);
        groups.set(p.source, group);
      }
      if (bill.payments.some((p) => p.paid < bill.issued || !p.paid.startsWith(value.year + "-") ||
          (p.vatDate && !p.vatDate.startsWith(value.year + "-")))) throw new Error("Invalid payment date for " + bill.invoice);
    }
  }
  for (const [source, group] of groups) {
    if (group.invoices.size < 2) throw new Error("Missing grouped invoice for " + source);
    sources.push(source);
  }
  sources.push(...value.reviews.map((r) => r.source));
  if (new Set(sources).size !== sources.length) throw new Error("Duplicate journal source");
  return value;
}

/**
 * Require matching practice, year and rule revision. Check the expected periods
 * against the profile's VAT frequency and verify variant references.
 */
export function validatePair(
  filename: string, scenario: Scenario, expected: Expected, reference: YearReference,
): AnnualCase {
  if ([scenario, expected].some((v) => filename !== v.profile + "-" + v.year + ".yaml"))
    throw new Error(filename + " — filename, profile and tax year must agree");
  if (reference.year !== expected.year || reference.revision !== expected.revision)
    throw new Error(filename + " — journal does not match the year reference " + reference.revision);
  if ((expected.annual === null) !== (scenario.annualReview === null))
    throw new Error(filename + " — VAT worksheet availability differs");
  const periods = periodsFor(scenario.business.vatFrequency);
  for (const { id } of periods) {
    if (!expected.periods[id]) throw new Error(filename + " — missing VAT period " + id);
  }
  if (Object.keys(expected.periods).length !== periods.length) throw new Error(filename + " — unexpected VAT periods");
  if (!!scenario.variants !== !!expected.variants) throw new Error(filename + " — missing variant data");

  if (scenario.reviewPurchases.length !== expected.reviews.length ||
      scenario.reviewPurchases.some((p) => !expected.reviews.some((r) => r.source === p.reference && r.category === p.category)))
    throw new Error(filename + " — check review purchase references and categories");

  const rates = [0, ...Object.values(reference.rates)];
  const checkRate = (rate: number | undefined) => {
    if (rate !== undefined && !rates.includes(rate)) throw new Error(filename + " — unexpected VAT rate " + rate);
  };
  checkRate(scenario.business.invoiceVatPercent);
  for (const step of scenario.activities) if (step.action === "draft-invoice") {
    checkRate(step.vatPercent);
    for (const line of step.entryLines ?? []) checkRate(line.vatPercent);
  }
  for (const bill of expected.months.flatMap((m) => m.invoices)) for (const p of bill.payments) {
    checkRate(p.rate);
    for (const share of p.shares ?? []) checkRate(share.rate);
  }

  const checkFields = (form: "advance" | "annual", values: Record<string, number>) => {
    const allowed = Object.values(reference[form]);
    for (const key of Object.keys(values)) {
      if (!allowed.includes(Number(key))) throw new Error(filename + " — unexpected " + form + " VAT field " + key);
    }
  };
  for (const period of Object.values(expected.periods)) checkFields("advance", period.fields);
  if (expected.annual) checkFields("annual", expected.annual.fields);
  if (expected.variants) {
    const { mixed, delayedPurchase, missingReceipt } = expected.variants;
    for (const period of [mixed.q1, delayedPurchase.Q1, delayedPurchase.Q2]) checkFields("advance", period.fields);
    checkFields("advance", missingReceipt.q4);
    checkFields("annual", mixed.annual.fields);
    checkFields("annual", missingReceipt.annual);
  }
  return { scenario, expected, reference };
}

// Edge variants use the same validated units and calendar invariants as the base year.
export const annualSchemas = { at, amount, cents, reference, identity, period, totals, fields, vatPeriod,
  annualVat, annual: results.shape.annual.unwrap(), activity, entryLines, payment };
export { checkCalendar };
