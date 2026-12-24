import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { maxBankAmount } from "../../src/lib/bank";
import { selectableCategoryIds } from "../../src/lib/expense-categories";
import { assetSchema, itemSchema } from "../../src/lib/ledger";

// The YAML boundary lives in Node. Only validated activity data goes into the page.
const text = z.string().trim().min(1);
const reference = z.string().max(200).regex(/^[a-zA-Z0-9_-]+$/);
const date = z.iso.date();
const at = z.string().regex(/^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/)
  .refine((value) => date.safeParse(value.slice(0, 10)).success, "Invalid calendar date")
  .transform((value) => Date.parse(value.replace(" ", "T") + ":00Z"));
const cents = z.number().refine((n) => Number.isSafeInteger(Math.round(n * 100)) &&
  Math.round(n * 100) / 100 === n, "Use euros with at most two decimal places")
  .transform((n) => Math.round(n * 100));
const amount = cents.pipe(z.int().positive().max(maxBankAmount));
const account = text.max(100);
const description = text.max(2000).optional();
const invoiceRate = z.union([z.literal(19), z.literal(7)]);
const identity = { profile: z.literal("architect"), year: z.literal(2026) };
const quarters = z.enum(["Q1", "Q2", "Q3", "Q4"]);
const move = z.strictObject({ reference, moveTo: at });
const purchase = z.strictObject({
  at, action: z.literal("purchase"), reference, supplier: text.max(250), description,
  category: z.enum(selectableCategoryIds), net: amount, vat: cents.pipe(z.int().nonnegative()),
  vatTreatment: z.enum(["standard", "reduced", "exempt", "small", "private"]).default("standard"),
  receipt: z.boolean().default(true),
  asset: assetSchema.omit({ id: true, itemId: true, date: true }).optional(),
  rentPeriod: itemSchema.shape.rentPeriod, rentDueDate: itemSchema.shape.rentDueDate,
});
const payTax = z.strictObject({
  at, action: z.literal("pay-tax"), type: z.enum(["vat", "personal"]),
  reference, period: quarters.optional(), amount, description,
});
const activity = z.discriminatedUnion("action", [
  z.strictObject({ at, action: z.literal("open-practice") }),
  purchase,
  payTax,
  z.strictObject({ at, action: z.literal("work"), project: text, description,
    hours: z.number().positive().lt(24).refine((n) => Number.isInteger(n * 3600), "Use whole seconds") }),
  z.strictObject({
    at, action: z.literal("draft-invoice"), client: text.optional(),
    groupBy: z.enum(["project", "entry"]).default("project"),
    notes: z.string().max(2000).default(""), vatPercent: invoiceRate.optional(),
  }),
  z.strictObject({ at, action: z.literal("issue-invoice") }),
  z.strictObject({ at, action: z.literal("receive-payment"), reference, amount, description, invoice: text.optional() }),
  z.strictObject({ at, action: z.literal("import-statement"), account: account.optional(), includePreviousPayment: z.boolean().default(false) }),
  z.strictObject({ at, action: z.literal("confirm-expenses") }),
  z.strictObject({ at, action: z.literal("classify-taxes") }),
  z.strictObject({ at, action: z.literal("match-payment") }),
  z.strictObject({ at, action: z.literal("confirm-sale"), vatDate: date }),
  z.strictObject({ at, action: z.literal("restore-backup") }),
  z.strictObject({ at, action: z.literal("close-month") }),
  z.strictObject({ at, action: z.literal("review-year") }),
]);
const activities = z.strictObject({
  ...identity, start: at,
  business: z.strictObject({
    name: text, street: text, city: text, postalCode: z.string().regex(/^\d{5}$/),
    taxNumber: text, bankAccount: account, hourlyRate: amount, service: text, vatStatus: z.literal("regular"),
    vatFrequency: z.literal("quarterly"), invoiceVatPercent: invoiceRate,
  }),
  clients: z.array(z.strictObject({ name: text, street: text, project: text })).min(1),
  annualReview: z.strictObject({ declaredAdvances: cents, paymentsOnly: cents }),
  activities: z.array(activity).min(1),
  variants: z.strictObject({
    delayedPurchase: move, earlyPayment: move,
    missingReceipt: z.strictObject({ reference, removeAt: at, reattachAt: at }),
    mixed: z.array(z.discriminatedUnion("action", [purchase, payTax])).min(1),
  }),
});

export type Scenario = z.infer<typeof activities>;
export type ScenarioInput = z.input<typeof activities>;
export type Activity = z.infer<typeof activity>;
export type Move = z.infer<typeof move>;

function checkCalendar(scenario: Scenario) {
  const { clients, activities, year, variants } = scenario;
  const projects = new Map(clients.map((c) => [c.project, c.name]));
  if (projects.size !== clients.length || new Set(clients.map((c) => c.name)).size !== clients.length)
    throw new Error("Client and project names must be unique");
  const references = new Set<string>();
  const purchases = new Map<string, boolean>();
  let previousAccount: string | undefined;
  let through = scenario.start;
  let month = 1;
  let project: string | undefined;
  const done = new Set<Activity["action"]>();
  for (const [i, step] of activities.entries()) {
    const day = new Date(step.at);
    const fail = (why: string): never => {
      throw new Error(day.toISOString().slice(0, 10) + " " + step.action + " — " + why);
    };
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
    if (done.has(step.action) && !["work", "purchase", "pay-tax"].includes(step.action))
      fail("Duplicate monthly action");
    if ("reference" in step) {
      if (references.has(step.reference)) fail("Duplicate bank reference " + step.reference);
      references.add(step.reference);
    }
    function needs(...required: Activity["action"][]) {
      for (const action of required) if (!done.has(action)) fail("Missing earlier " + action);
    }
    switch (step.action) {
      case "work":
        if (!projects.has(step.project)) fail("Unknown project " + step.project);
        if (done.has("draft-invoice") || (project && step.project !== project))
          fail("Record all visits on one project before drafting the monthly invoice");
        project = step.project;
        through += step.hours * 3600000;
        if (new Date(through).getUTCDate() !== day.getUTCDate()) fail("A visit must finish the same day");
        break;
      case "purchase":
        purchases.set(step.reference, step.receipt);
        if (done.has("import-statement")) fail("Record purchases before importing the statement");
        if (step.net + step.vat > maxBankAmount) fail("Purchase exceeds the bank amount limit");
        if (step.category === "homeRent" && step.vatTreatment !== "exempt") fail("Home rent must use exempt VAT");
        if (step.category !== "homeRent" && (step.rentPeriod || step.rentDueDate))
          fail("Rent timing only applies to homeRent");
        break;
      case "pay-tax":
        if (done.has("import-statement")) fail("Pay tax before importing the statement");
        if (step.type === "vat" && !step.period) fail("Specify the VAT period");
        if (step.type === "personal" && step.period) fail("VAT period does not apply to personal tax");
        break;
      case "draft-invoice":
        needs("work");
        if (step.client && step.client !== projects.get(project!)) fail("Invoice client does not own the project");
        break;
      case "issue-invoice": needs("draft-invoice"); break;
      case "receive-payment": needs("issue-invoice"); break;
      case "import-statement": {
        needs("receive-payment");
        const account = step.account ?? scenario.business.bankAccount;
        if (step.includePreviousPayment && previousAccount !== account)
          fail("No previous payment on this account to include");
        previousAccount = account;
        break;
      }
      case "confirm-expenses": needs("import-statement"); break;
      case "classify-taxes": needs("pay-tax", "import-statement"); break;
      case "match-payment": needs("import-statement"); break;
      case "confirm-sale":
        needs("match-payment");
        if (!step.vatDate.startsWith(year + "-")) fail("VAT date outside reporting year");
        break;
      case "close-month":
        needs("confirm-sale");
        if (done.has("purchase")) needs("confirm-expenses");
        if (done.has("pay-tax")) needs("classify-taxes");
        done.clear();
        project = undefined;
        month++;
        continue;
    }
    done.add(step.action);
  }
  if (activities.at(-1)?.action !== "review-year") throw new Error("Missing January review");
  for (const variant of [variants.delayedPurchase, variants.earlyPayment, variants.missingReceipt])
    if (!purchases.has(variant.reference)) throw new Error("Unknown purchase reference " + variant.reference);
  if (!purchases.get(variants.missingReceipt.reference)) throw new Error("Cannot remove a missing receipt");
  const { removeAt, reattachAt } = variants.missingReceipt;
  if (removeAt <= through || reattachAt <= removeAt) throw new Error("Invalid receipt correction dates");
  return scenario;
}

export function movePurchase(scenario: Scenario, move: Move): Scenario {
  const activities = scenario.activities.map((step) =>
    step.action === "purchase" && step.reference === move.reference ? { ...step, at: move.moveTo } : step);
  return checkCalendar({ ...scenario, activities: activities.sort((a, b) => a.at - b.at) });
}

export function withExtraTransactions(scenario: Scenario) {
  const activities = [...scenario.activities, ...scenario.variants.mixed].sort((a, b) => a.at - b.at);
  return checkCalendar({ ...scenario, activities });
}

const totals = z.strictObject({ income: cents, expenses: cents, profit: cents });
const quarterFields = z.strictObject({ "81": cents, "66": cents });
const quarter = z.strictObject({ fields: quarterFields, sales: cents, net: cents });
const annualFields = z.strictObject({ "177": cents, "320": cents });
const annualVat = z.strictObject({
  fields: annualFields, totals: z.strictObject({ sales: cents, reverse: cents, input: cents, net: cents }),
});
const incomeFields = z.record(z.string().regex(/^[1-9]\d{2}$/), cents);
const field = z.int().min(100).max(999);
const purchases = z.array(z.strictObject({ source: reference, date, field, deduction: cents, inputVat: cents }));
const taxPayments = z.array(z.strictObject({ source: reference, date, field, amount: cents }));
const income = z.strictObject({ fields: incomeFields, totals });
const results = z.strictObject({
  ...identity, revision: text,
  months: z.array(z.strictObject({
    invoice: text, visits: z.int().positive(), serviceFrom: date, serviceTo: date, issued: date,
    sale: z.strictObject({ source: reference, paid: date, net: cents, vat: cents }), yearToDate: totals,
  })).length(12),
  purchases, taxPayments,
  quarters: z.record(quarters, quarter),
  annual: annualVat.extend({
    declared: cents, balance: cents, usingPaymentsOnly: z.strictObject({ declared: cents, balance: cents }),
  }),
  income,
  januaryLines: z.array(z.strictObject({ net: cents, vat: cents })).min(1),
  mixed: z.strictObject({ purchases, taxPayments, q1: quarter, annual: annualVat, income }),
  delayedPurchase: z.strictObject({ source: reference, date, march: totals, Q1: quarter, Q2: quarter }),
  earlyPayment: z.strictObject({ reason: text }),
  missingReceipt: z.strictObject({ reason: text, q4: quarterFields, annual: annualFields, income: incomeFields }),
});

export function parseActivities(yaml: string) {
  const value = checkCalendar(activities.parse(parse(yaml, { maxAliasCount: 0 })));
  movePurchase(value, value.variants.delayedPurchase);
  movePurchase(value, value.variants.earlyPayment);
  withExtraTransactions(value);
  return value;
}
export function parseResults(yaml: string) {
  return results.parse(parse(yaml, { maxAliasCount: 0 }));
}

function read<T>(filename: string, decode: (yaml: string) => T) {
  try {
    return decode(readFileSync(new URL(filename, import.meta.url), "utf8"));
  } catch (error) {
    throw new Error(filename + " — " + (error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message));
  }
}

export const scenario = read("architect-2026.yaml", parseActivities);
export const expected = read("architect-2026-expected.yaml", parseResults);
