/**
 * @file Match annual edge inputs and expected revisions to their base practice.
 * Validate references and permitted case inheritance before executing commands.
 */

import { parseArgs } from "node:util";
import { z } from "zod";
import { annualSchemas, checkCalendar, checkResults, decodeYaml, validatePair, type AnnualCase, type Document } from "../scenario";
import { annualCases, loadTemplates, testYears } from "../suite";
import { resolveTemplates } from "../templates";
import { outcome, stage, type Outcome } from "./stages";

const { amount, cents, identity, reference, at, totals, vatPeriod, period } = annualSchemas;
const id = z.string().regex(/^[a-z][a-z0-9-]*$/);
const month = z.string().regex(/^(0[1-9]|1[0-2])$/);
const checkpoints = z.record(reference, z.union([outcome, z.strictObject({ sameAs: reference })]))
  .transform((values) => {
    const checks: Record<string, Outcome> = {};
    for (const [label, value] of Object.entries(values)) {
      if ("sameAs" in value) {
        if (!Object.hasOwn(checks, value.sameAs)) throw new Error("Unknown earlier checkpoint " + value.sameAs);
        // Repeat the financial state, excluding outcomes of the previous actions.
        checks[label] = { ...structuredClone(checks[value.sameAs]), rejected: undefined, skipped: [] };
      } else checks[label] = value;
    }
    return checks;
  });
const edits = z.strictObject({
  credits: z.record(reference, amount).default({}),
  perVisit: at.optional(),
  entryLines: annualSchemas.entryLines.optional(),
  insert: z.array(annualSchemas.activity).default([]),
  declaredAdvances: cents.optional(),
  deferReceipt: reference.optional(),
  omitImport: at.optional(),
  purchasesOnlyFrom: month.optional(),
  quietFrom: month.optional(),
  stages: z.array(stage).default([]),
});
const differences = z.strictObject({
  payments: z.record(reference, z.strictObject({ net: amount, vat: cents })).default({}),
  instalments: z.record(reference, z.array(annualSchemas.payment).min(2)).default({}),
  annual: annualSchemas.annual.optional(),
  income: z.strictObject({ fields: annualSchemas.fields, totals }).optional(),
  yearToDate: z.record(month, totals).default({}),
  periods: z.record(period, vatPeriod).default({}),
  declaration: z.strictObject({ declared: cents, balance: cents }).optional(),
  lines: z.record(reference, z.array(amount).min(1)).default({}),
  december: outcome.optional(),
  checks: checkpoints.default({}),
  quiet: z.strictObject({ from: month, income: z.strictObject({ fields: annualSchemas.fields, totals }) }).optional(),
  loss: z.strictObject({ from: month, income: z.strictObject({ fields: annualSchemas.fields, totals }) }).optional(),
});
// A correction can start with another variant's closed year. Keep the two
// inheritance paths separate, and allow exactly one level with no prior stages.
const followUp = z.strictObject({ after: id, stages: z.array(stage).min(1) });
const followUpResults = z.strictObject({ after: id, checks: checkpoints });
const facts = z.strictObject({ ...identity, cases: z.record(id, z.union([edits, followUp])) });
const results = z.strictObject({ ...identity, revision: z.string(), cases: z.record(id, z.union([differences, followUpResults])) });

function unique<T>(values: T[], key: string) {
  if (values.length !== 1) throw new Error("Expected one match for " + key);
  return values[0];
}

// Keep calendar changes and journal changes independent, including their selectors.
function variant(base: AnnualCase, changes: z.infer<typeof edits>, journal: z.infer<typeof differences>) {
  const { scenario, expected, reference } = structuredClone(base);
  const receipts = scenario.activities.filter((a) => a.action === "receive-payment");
  for (const [ref, amount] of Object.entries(changes.credits))
    unique(receipts.filter((r) => r.reference === ref), ref).amount = amount;
  if (changes.perVisit) {
    const drafts = scenario.activities.filter((a) => a.action === "draft-invoice");
    const draft = unique(drafts.filter((a) => a.at === changes.perVisit), "draft");
    draft.groupBy = "entry";
    if (changes.entryLines) draft.entryLines = changes.entryLines;
  } else if (changes.entryLines) throw new Error("Select the draft for the invoice lines");
  if (changes.insert.length) {
    scenario.activities.push(...changes.insert);
    scenario.activities.sort((a, b) => a.at - b.at);
  }
  if (changes.declaredAdvances !== undefined) scenario.annualReview!.declaredAdvances = changes.declaredAdvances;
  if (changes.deferReceipt) {
    unique(receipts.filter((r) => r.reference === changes.deferReceipt), changes.deferReceipt);
    scenario.activities = scenario.activities.filter((a) => !("reference" in a && a.reference === changes.deferReceipt));
  }
  if (changes.omitImport) {
    const statement = unique(scenario.activities.filter((a) =>
      a.action === "import-statement" && a.at === changes.omitImport), "import to omit");
    scenario.activities = scenario.activities.filter((a) => a !== statement);
  }
  if (changes.purchasesOnlyFrom || changes.quietFrom) {
    scenario.activities = scenario.activities.filter((a) => {
      if (["open-practice", "restore-backup", "close-month", "review-year"].includes(a.action)) return true;
      const month = new Date(a.at).getUTCMonth() + 1;
      if (changes.quietFrom) return month < Number(changes.quietFrom);
      return month >= Number(changes.purchasesOnlyFrom) &&
        ["purchase", "import-statement", "confirm-expenses"].includes(a.action);
    });
  }
  checkCalendar(scenario);

  const invoices = expected.months.flatMap((m) => m.invoices);
  for (const [number, payments] of Object.entries(journal.instalments))
    unique(invoices.filter((bill) => bill.invoice === number), number).payments = payments;
  const payments = invoices.flatMap((bill) => bill.payments);
  for (const [source, amounts] of Object.entries(journal.payments))
    Object.assign(unique(payments.filter((p) => p.source === source), source), amounts);
  for (const [key, values] of Object.entries(journal.yearToDate)) expected.months[Number(key) - 1].yearToDate = values;
  Object.assign(expected.periods, journal.periods);
  if (journal.annual) expected.annual = journal.annual;
  if (journal.income) {
    Object.assign(expected.income.fields, journal.income.fields);
    expected.income.totals = journal.income.totals;
  }
  if (journal.declaration) Object.assign(expected.annual!, journal.declaration);
  if (journal.loss) {
    expected.income = journal.loss.income;
    for (const month of expected.months) month.invoices = [];
    expected.purchases = expected.purchases.filter((p) => p.date.slice(5, 7) >= journal.loss!.from);
  }
  if (journal.quiet) {
    const { from, income } = journal.quiet;
    expected.income = income;
    for (const month of expected.months.slice(Number(from) - 1)) {
      month.invoices = [];
      month.yearToDate = income.totals;
    }
    expected.purchases = expected.purchases.filter((p) => p.date.slice(5, 7) < from);
  }
  checkResults(expected);
  return validatePair(scenario.profile + "-" + scenario.year + ".yaml", scenario, expected, reference);
}

/**
 * Require a matching calendar and journal for every variant. A dependent case must
 * name the same standalone parent on both sides.
 */
export function parsePair(file: string, calendar: string | Document, journal: string | Document, bases = annualCases) {
  const input = facts.parse(decodeYaml(calendar));
  const output = results.parse(decodeYaml(journal));
  const { profile, year } = input;
  const base = unique(bases.filter((c) => c.scenario.profile === profile && c.scenario.year === year), file);
  if (file !== profile + "-" + year + ".yaml" || profile !== output.profile || year !== output.year ||
      output.revision !== base.reference.revision) throw new Error("Check edge profile, year and revision");
  const names = Object.keys(input.cases);
  if (!names.length || names.length !== Object.keys(output.cases).length || names.some((n) => !output.cases[n]))
    throw new Error("Edge cases and expected results must match");
  return names.map((name) => {
    const edit = input.cases[name], result = output.cases[name];
    const calendar = "after" in edit ? input.cases[edit.after] : edit;
    const original = "after" in result ? output.cases[result.after] : result;
    if (!calendar || "after" in calendar || !original || "after" in original ||
        ("after" in edit ? edit.after : null) !== ("after" in result ? result.after : null) ||
        ("after" in edit && (calendar.stages.length || calendar.deferReceipt)))
      throw new Error(name + " — expected the same standalone parent case");
    const changes = structuredClone({ ...calendar, stages: edit.stages });
    const journal = structuredClone({ ...original, checks: result.checks });
    if (!Object.keys(changes.credits).length && !changes.perVisit && changes.declaredAdvances === undefined &&
        !changes.deferReceipt && !changes.purchasesOnlyFrom && !changes.quietFrom && !changes.insert.length && !changes.stages.length)
      throw new Error(name + " — empty variant");
    if (changes.quietFrom !== journal.quiet?.from || (changes.quietFrom && changes.purchasesOnlyFrom))
      throw new Error(name + " — check the start of the quiet period");
    if (changes.purchasesOnlyFrom !== journal.loss?.from)
      throw new Error(name + " — check the first month of purchases");
    const item = variant(base, changes, journal);
    // A deferred receipt stays out of the closed year's journal at every later check.
    const close = journal.december;
    if (changes.deferReceipt && !close?.absent.includes(changes.deferReceipt))
      throw new Error(name + " — missing deferred receipt in December exclusions");
    if (close) for (const check of Object.values(journal.checks)) {
      check.absent.push(...close.absent);
      check.exclude.push(...close.exclude);
      check.income ??= close.income;
      check.periods = { ...close.periods, ...check.periods };
      check.annual ??= close.annual;
    }
    const labels = changes.stages.map((s) => s.check);
    if (new Set(labels).size !== labels.length || labels.length !== Object.keys(journal.checks).length ||
        labels.some((label) => !journal.checks[label]) || !!changes.deferReceipt !== !!journal.december)
      throw new Error(name + " — missing, duplicate or unmatched checkpoint");
    let last = item.scenario.activities.at(-2)!.at;
    for (const step of changes.stages) {
      if (step.at <= last || step.at >= item.scenario.activities.at(-1)!.at)
        throw new Error(name + " — checkpoints must be in order between December close and January review");
      for (const action of step.actions) {
        if (action.action === "review-sale" && action.vatRate === "monthly") {
          if (!action.vatDate) throw new Error(name + " — monthly quote needs a VAT date");
          const month = action.vatDate.slice(0, 7);
          const quote = item.scenario.vatGbpPerEur[month];
          if (!quote) throw new Error(name + " — missing GBP per EUR VAT quote for " + month);
          action.vatRate = quote;
        }
        if ("rows" in action && action.rows.some((r) => Date.parse(r.date) > step.at))
          throw new Error(name + " — statement includes future transactions");
      }
      last = step.at;
    }
    return { name, item, changes, journal };
  });
}

export type Edge = ReturnType<typeof parsePair>[number];

export function loadEdges(years = testYears, bases = annualCases) {
  const pairs = resolveTemplates("edges", loadTemplates("edges"), years);
  return pairs.flatMap(({ file, calendar, journal }) => {
    try {
      return parsePair(file, calendar, journal, bases);
    } catch (error) {
      throw new Error(file + " — " + (error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message));
    }
  });
}

/** Filter by practice, year and case together. Reject an empty result. */
export function selectEdges(edges: Edge[], args: string[]) {
  const string = { type: "string" } as const;
  const { values } = parseArgs({ args, options: { profile: string, year: string, edge: string } });
  const selected = edges.filter(({ name, item: { scenario } }) =>
    (values.profile === undefined || values.profile === scenario.profile) &&
    (values.year === undefined || values.year === String(scenario.year)) &&
    (values.edge === undefined || values.edge === name));
  if (!selected.length) throw new Error("No matching annual edge cases");
  return selected;
}
