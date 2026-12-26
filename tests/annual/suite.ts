/**
 * @file Discover paired calendars and journals and validate coverage for every
 * enabled release. Node and browser runners share the resulting cases and filters.
 */

import { readdirSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { z } from "zod";
import { rulesForYear, supportedYears } from "../../src/lib/tax-rules";
import { decodeYaml, parseActivities, parseResults, validatePair, type Expected, type JournalInput, type ScenarioInput } from "./scenario";
import { parseTestYear, resolveTemplates, type Templates, type TestYear } from "./templates";

function read(filename: string) {
  return readFileSync(new URL(filename, import.meta.url), "utf8");
}

/**
 * Reject an orphan in either direction and return only the activity filenames in
 * stable order.
 */
export function pairScenarios(files: string[]) {
  const yaml = files.filter((f) => f.endsWith(".yaml")).sort();
  for (const file of yaml) {
    const other = file.endsWith("-expected.yaml") ? file.replace(/-expected\.yaml$/, ".yaml") :
      file.replace(/\.yaml$/, "-expected.yaml");
    if (!yaml.includes(other)) throw new Error("Missing " + other);
  }
  return yaml.filter((file) => !file.endsWith("-expected.yaml"));
}

// Keep a minimum set even if both files for a practice disappear.
const requiredProfiles = [
  "architect", "artist", "consulting-engineer", "interpreter", "journalist", "lawyer",
  "patent-attorney", "physician", "tax-adviser", "translator", "web-developer",
];

type Header = Pick<Expected, "profile" | "year" | "revision">;

/**
 * Check the complete set of required practices and years before applying a local
 * selection.
 */
export function validateCoverage(
  journals: Header[], releases: Pick<Header, "year" | "revision">[], required = requiredProfiles,
) {
  const profiles = new Set([...required, ...journals.map((j) => j.profile)]);
  const seen = new Set<string>();
  for (const { profile, year, revision } of journals) {
    const key = profile + "-" + year;
    const release = releases.find((r) => r.year === year);
    if (!release) throw new Error("Unsupported tax year " + year + " for " + profile);
    if (revision !== release.revision) throw new Error(key + " — expected revision " + release.revision);
    if (seen.has(key)) throw new Error("Duplicate scenario " + key);
    seen.add(key);
  }
  for (const { year } of releases) for (const profile of profiles) {
    const key = profile + "-" + year;
    if (!seen.has(key)) throw new Error("Missing annual scenario " + key);
  }
  if (!seen.size) throw new Error("No annual scenarios found");
}

export function loadTemplates(kind: Templates) {
  const directory = kind === "edges" ? "./edge-cases/" : "./professions/";
  const files = pairScenarios(readdirSync(new URL(directory, import.meta.url)));
  if (!files.length) throw new Error("Missing templates in " + directory);
  const document = z.record(z.string(), z.unknown());
  return files.map((file) => {
    const profile = file.slice(0, -5);
    return {
      profile,
      calendar: document.parse(decodeYaml(read(directory + file))),
      journal: document.parse(decodeYaml(read(directory + profile + "-expected.yaml"))),
    };
  });
}

// Production supplies only the list of enabled years and their release IDs.
export const testYears = supportedYears.map((year) => parseTestYear(
  { year, revision: rulesForYear(year)!.id }, read("./years/" + year + ".yaml"), read("./years/" + year + "-expected.yaml"),
));

export function loadCases(years: TestYear[]) {
  const pairs = resolveTemplates("professions", loadTemplates("professions"), years);
  const cases = pairs.map(({ file, calendar, journal, reference }) => {
    try {
      return validatePair(file, parseActivities(calendar), parseResults(journal), reference);
    } catch (error) {
      throw new Error(file + " — " + (error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message));
    }
  });
  validateCoverage(cases.map((item) => item.expected), years.map((y) => y.reference));
  return { cases, pairs };
}

// Always validate the complete suite before applying local filters.
const { cases, pairs } = loadCases(testYears);
export { cases as annualCases };

/**
 * Mutation tests need the validated inputs before cents, dates and defaults are
 * transformed.
 */
export function originalInputs({ profile, year }: Header) {
  const pair = pairs.find((p) => p.file === profile + "-" + year + ".yaml")!;
  return {
    calendar: structuredClone(pair.calendar) as ScenarioInput,
    journal: structuredClone(pair.journal) as JournalInput,
  };
}

/**
 * Intersect the requested filters. Fail on an empty selection so a mistyped practice
 * cannot silently pass.
 */
export function selectCases<T extends { expected: Header }>(all: T[], args: string[], browser = false) {
  const flag = { type: "boolean" } as const;
  const { values } = parseArgs({
    args,
    options: {
      year: { type: "string" }, profile: { type: "string" },
      locale: { type: "string" },
      ...(browser ? { headed: flag } : { "expense-coverage": flag }),
    },
  });
  const { year, profile, locale } = values;
  if (locale !== undefined && locale !== "en" && locale !== "de") throw new Error("Use --locale=en or --locale=de");
  if (year !== undefined && !/^\d{4}$/.test(year)) throw new Error("Use a four-digit --year");
  const byYear = all.filter(({ expected }) => year === undefined || expected.year === Number(year));
  if (!byYear.length) throw new Error("Unsupported tax year " + year);
  const cases = byYear.filter(({ expected }) => profile === undefined || expected.profile === profile);
  if (!cases.length) throw new Error("Unknown profile " + profile);
  const headed = "headed" in values && values.headed === true;
  const coverage = "expense-coverage" in values && values["expense-coverage"] === true;
  return { cases, locale, headed, coverage } as const;
}
