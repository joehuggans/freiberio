/**
 * @file Bind annual templates to a particular test year. Facts and expected results
 * have separate overrides so a fixture change need not rewrite the journal.
 */

import { z } from "zod";
import { decodeYaml, parseYearReference, yearReference, type Document, type YearReference } from "./scenario";

const profile = z.string().regex(/^[a-z][a-z0-9-]*$/);
const selector = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
  .refine((value) => Object.keys(value).length > 0);
const change = z.strictObject({
  path: z.array(z.union([z.string().min(1), z.int().nonnegative(), selector])).min(1),
  value: z.json(),
  reason: z.string().trim().min(1),
});
const changes = z.record(profile, z.array(change).min(1)).default({});
const overrides = { professions: changes, edges: changes };
const inputs = yearReference.pick({ year: true, revision: true, rates: true }).extend({
  vatGbpPerEur: z.record(profile, z.record(z.string().regex(/^(0[1-9]|1[0-2])$/), z.string())).default({}),
  ...overrides,
});
const expected = yearReference.extend(overrides);

export type Release = Pick<YearReference, "year" | "revision">;

export function parseTestYear(release: Release, facts: string, results: string) {
  const input = inputs.parse(decodeYaml(facts));
  const { professions, edges, ...fields } = expected.parse(decodeYaml(results));
  const reference = parseYearReference(fields);
  for (const header of [input, reference]) {
    if (header.year !== release.year || header.revision !== release.revision)
      throw new Error("Expected year and revision " + release.year + " " + release.revision);
  }
  if (input.rates.standard !== reference.rates.standard || input.rates.reduced !== reference.rates.reduced)
    throw new Error("Calendar and journal VAT rates disagree");
  return { input, reference, professions, edges };
}

export type TestYear = ReturnType<typeof parseTestYear>;
export type Templates = "professions" | "edges";
export type Template = { profile: string; calendar: Document; journal: Document };

function object(value: unknown): value is Document {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Resolve selectors against the untouched template, before changing any values. */
function applyChanges(document: Document, edits: z.infer<typeof change>[] = []) {
  const targets = edits.map(({ path, value }) => {
    let node: unknown = document;
    const keys: string[] = [];
    for (const part of path) {
      let key = part;
      if (Array.isArray(node) && typeof part === "object") {
        const matches = node.flatMap((row, index) => object(row) && Object.entries(part)
          .every(([k, v]) => Object.hasOwn(row, k) && row[k] === v) ? [index] : []);
        if (matches.length !== 1) throw new Error("Expected one match for " + JSON.stringify(part));
        key = matches[0];
      }
      if (typeof key === "number" && Array.isArray(node) && key < node.length) node = node[key];
      else if (typeof key === "string" && object(node) && Object.hasOwn(node, key)) node = node[key];
      else throw new Error("Unknown override path " + JSON.stringify(path));
      keys.push(String(key));
    }
    if (keys[0] === "profile") throw new Error("Cannot override a profile");
    return { keys, value };
  });
  for (const { keys, value } of targets) {
    if (targets.some((other) => other.keys !== keys && keys.every((key, i) => other.keys[i] === key)))
      throw new Error("Overlapping overrides " + JSON.stringify(keys));
    let parent = document;
    for (const key of keys.slice(0, -1)) parent = parent[key] as Document;
    parent[keys.at(-1)!] = value;
  }
}

function calendarDate(value: string, year: number) {
  const match = /^(prev|Y|next)-(0[1-9]|1[0-2])(?:-(end|\d\d)( \d\d:\d\d)?)?$/.exec(value);
  if (!match) return value;
  const [, offset, month, day, time] = match;
  const actual = year + (offset === "prev" ? -1 : offset === "next" ? 1 : 0);
  const date = day === "end" ? new Date(Date.UTC(actual, Number(month), 0)).getUTCDate() : day;
  return actual + "-" + month + (day ? "-" + date : "") + (time ?? "");
}

const dateKeys = new Set(["start", "at", "date", "issued", "serviceFrom", "serviceTo", "service", "paid",
  "vatDate", "effectiveFrom", "rentPeriod", "rentDueDate", "moveTo", "removeAt", "reattachAt", "perVisit",
  "omitImport", "received", "acquired", "month", "due", "from"]);

/**
 * Only bind dates, identifiers, VAT percentages and form numbers. Monetary values
 * always come verbatim from the calendar or the independently authored journal.
 */
function bind(document: Document, config: TestYear["input"] | YearReference) {
  const { year, rates } = config;
  const invoice = (value: string) => value.replace(/^INV-Y-(\d+)$/, "INV-" + year + "-$1");
  function field(name: string) {
    const [form, alias, extra] = name.split(".");
    if (!("income" in config) || extra !== undefined || (form !== "advance" && form !== "annual" && form !== "income") ||
        !Object.hasOwn(config[form], alias)) throw new Error("Unknown form field " + name);
    return (config[form] as Record<string, number>)[alias];
  }
  function resolve(value: unknown, key: string): unknown {
    if (Array.isArray(value)) return value.map((v) => resolve(v, key));
    if (object(value)) {
      const pairs = Object.entries(value).map(([k, v]) => [
        /^(advance|annual|income)\./.test(k) ? String(field(k)) : invoice(k), resolve(v, k),
      ] as const);
      const result = Object.fromEntries(pairs);
      if (Object.keys(result).length !== pairs.length) throw new Error("Duplicate resolved key in " + key);
      return result;
    }
    if (typeof value !== "string") return value;
    if (key === "field") return field(value);
    if (key === "year" && /^Y(?:\+\d+)?$/.test(value)) return year + Number(value.slice(1));
    if (["rate", "invoiceVatPercent", "vatPercent"].includes(key) && (value === "standard" || value === "reduced"))
      return rates[value];
    if (dateKeys.has(key)) return calendarDate(value, year);
    return ["invoice", "source", "exclude"].includes(key) ? invoice(value) : value;
  }
  return resolve(document, "") as Document;
}

/**
 * Expand the selected family of templates for the requested releases before scenario
 * validation.
 */
export function resolveTemplates(kind: Templates, templates: Template[], years: TestYear[]) {
  return years.flatMap(({ input, reference, ...journals }) => {
    const { year, revision } = reference;
    const quotes = kind === "professions" ? input.vatGbpPerEur : {};
    for (const profile of Object.keys({ ...input[kind], ...journals[kind], ...quotes }))
      if (!templates.some((t) => t.profile === profile)) throw new Error(year + " unknown " + kind + " profile " + profile);
    return templates.map((template) => {
      const { profile, calendar, journal } = structuredClone(template);
      const file = profile + "-" + year + ".yaml";
      try {
        for (const doc of [calendar, journal]) {
          if (doc.profile !== profile || "year" in doc || "revision" in doc || "vatGbpPerEur" in doc)
            throw new Error("Expected a matching profile and a year-neutral template");
        }
        applyChanges(calendar, input[kind][profile]);
        applyChanges(journal, journals[kind][profile]);
        const facts = bind(calendar, input);
        if (quotes[profile]) facts.vatGbpPerEur = Object.fromEntries(
          Object.entries(quotes[profile]).map(([month, rate]) => [year + "-" + month, rate]));
        return { file, calendar: { ...facts, year }, journal: { ...bind(journal, reference), year, revision },
          reference };
      } catch (error) {
        throw new Error(kind + "/" + file + " — " + (error as Error).message);
      }
    });
  });
}
