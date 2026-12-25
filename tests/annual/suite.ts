import { readdirSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { z } from "zod";
import { rulesForYear, supportedYears } from "../../src/lib/tax-rules";
import { parseActivities, parseResults, parseYearReference, validatePair, type Expected, type YearReference } from "./scenario";

const directory = new URL("./professions/", import.meta.url);

function read<T>(filename: string, decode: (yaml: string) => T) {
  try {
    return decode(readFileSync(new URL(filename, directory), "utf8"));
  } catch (error) {
    throw new Error(filename + " — " + (error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message));
  }
}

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

function loadCases() {
  // Production supplies only the list of enabled years and their release IDs.
  const releases = supportedYears.map((year) => ({ year, revision: rulesForYear(year)!.id }));
  const pairs = pairScenarios(readdirSync(directory)).map((file) => ({
    file, scenario: read(file, parseActivities),
    expected: read(file.replace(/\.yaml$/, "-expected.yaml"), parseResults),
  }));
  validateCoverage(pairs.map((pair) => pair.expected), releases);
  const references = new Map<number, YearReference>();
  for (const { year } of releases) references.set(year, read("../years/" + year + ".yaml", parseYearReference));
  return pairs.map(({ file, scenario, expected }) => validatePair(file, scenario, expected, references.get(expected.year)!));
}

// Always validate the complete suite before applying local filters.
export const annualCases = loadCases();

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
