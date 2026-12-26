/**
 * @file Summarise the categories exercised by successful annual cases. Count verified
 * postings separately from purchases intentionally left for review.
 */

import type { TestContext } from "node:test";
import { expenseCategories, selectableCategoryIds, type Category } from "../../src/lib/expense-categories";
import { intlLocale, translator, type Locale } from "../../src/lib/i18n";
import type { Expense } from "../../src/lib/ledger";
import type { AnnualCase } from "./scenario";

type Categories = { verified: Set<Category>; review: Set<Category> };
export type PracticeCoverage = Pick<AnnualCase["scenario"], "profile" | "year" | "title"> & Categories & {
  revision: string;
};

export function practiceCoverage({ scenario, expected }: AnnualCase): PracticeCoverage {
  const { profile, year, title } = scenario;
  return { profile, year, title, revision: expected.revision, verified: new Set(), review: new Set() };
}

export type ExpenseOutcome =
  | { verified: readonly Pick<Expense, "confirmed" | "items">[] }
  | { review: Category | readonly Category[] };
export type ExpenseTest = (name: string, check: (t: TestContext) => Promise<ExpenseOutcome>) => void;

/**
 * Only called after the financial assertions for a replay or variant have passed.
 * Read actual ledger items to include generated fees. Retain only category IDs.
 */
export function recordExpenses(practice: PracticeCoverage, outcome: ExpenseOutcome) {
  if ("review" in outcome) {
    const categories = typeof outcome.review === "string" ? [outcome.review] : outcome.review;
    for (const category of categories) practice.review.add(category);
    return;
  }
  if (outcome.verified.some((expense) => !expense.confirmed))
    throw new Error("Cannot count an unconfirmed expense as verified");
  for (const expense of outcome.verified) {
    for (const item of expense.items) practice.verified.add(item.category);
  }
}

export function counts(practices: Categories[]) {
  const verified = selectableCategoryIds.filter((id) => practices.some((p) => p.verified.has(id)));
  const review = selectableCategoryIds.filter((id) => practices.some((p) => p.review.has(id)));
  const covered = new Set([...verified, ...review]);
  const gaps = selectableCategoryIds.filter((id) => !covered.has(id));
  return { verified: verified.length, review: review.length, covered, gaps };
}

const labels = {
  en: {
    title: "Annual expense category coverage", practice: "Practice", all: "Distinct categories",
    verified: "Verified", review: "Expected review", covered: "Covered", gaps: "Uncovered",
    category: "Expense category", group: "Group", missing: "No annual test in the selected practices",
    legend: "✓ Verified against expected financial results · R Expected restriction or review confirmed · — No coverage",
    note: "Either outcome counts as coverage. A category with both counts once per practice and once in the year total.",
  },
  de: {
    title: "Ausgabenkategorien im Jahrestest", practice: "Berufsbild", all: "Verschiedene Kategorien",
    verified: "Geprüft", review: "Erwarteter Prüfbedarf", covered: "Abgedeckt", gaps: "Offen",
    category: "Ausgabenkategorie", group: "Gruppe", missing: "Kein Jahrestest in den ausgewählten Berufsbildern",
    legend: "✓ Mit den Sollwerten abgeglichen · R Erwartete Einschränkung oder Prüfbedarf bestätigt · — Kein Test",
    note: "Beide Ergebnisse zählen als Abdeckung. Jede Kategorie zählt je Berufsbild und im Jahresergebnis nur einmal.",
  },
} satisfies Record<Locale, Record<string, string>>;

function table(headers: string[], rows: string[][]) {
  const line = (values: string[]) => "| " + values.join(" | ") + " |";
  return [line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n");
}

/**
 * Produce a localised coverage summary. Keep years separate so a tested category in
 * one release cannot mask a gap in another.
 */
export function expenseReport(practices: PracticeCoverage[], locale: Locale) {
  const text = labels[locale];
  const t = translator(locale);
  const percent = new Intl.NumberFormat(intlLocale(locale), { style: "percent", maximumFractionDigits: 1 });
  const sections = ["# " + text.title, text.legend, text.note];
  const summary: string[] = [];
  const years = [...new Set(practices.map((p) => p.year))].sort((a, b) => a - b);
  for (const year of years) {
    const group = practices.filter((p) => p.year === year);
    const total = counts(group);
    const size = selectableCategoryIds.length;
    const ratio = total.covered.size + "/" + size + " (" + percent.format(total.covered.size / size) + ")";
    const title = year + " · " + group[0].revision;
    summary.push(text.title + " · " + title + " · " + ratio +
      " · " + text.verified + " " + total.verified + " · " + text.review + " " + total.review +
      " · " + text.gaps + " " + total.gaps.length);
    const titles = group.map((p) => p.title[locale].replaceAll("|", "\\|").replace(/\s+/g, " "));
    const stats = (name: string, c: ReturnType<typeof counts>) =>
      [name, String(c.verified), String(c.review), String(c.covered.size), String(c.gaps.length)];
    sections.push("## " + title + " · " + ratio, table(
      [text.practice, text.verified, text.review, text.covered, text.gaps],
      [...group.map((p, i) => stats(titles[i] + " (`" + p.profile + "`)", counts([p]))), stats(text.all, total)],
    ));

    const category = (id: Category) => t(expenseCategories[id].label) + " (`" + id + "`)";
    if (total.covered.size) {
      sections.push(table([text.category, ...titles], selectableCategoryIds.filter((id) => total.covered.has(id))
        .map((id) => [category(id), ...group.map((p) => {
          const marks = [p.verified.has(id) && "✓", p.review.has(id) && "R"];
          return marks.filter(Boolean).join(" ") || "—";
        })])));
    }

    const missing = new Map<string, string[]>();
    for (const id of total.gaps) {
      const name = t(expenseCategories[id].group);
      if (!missing.has(name)) missing.set(name, []);
      missing.get(name)!.push(category(id));
    }
    if (missing.size) sections.push(table([text.group, text.missing],
      [...missing].map(([name, categories]) => [name, categories.join(", ")])));
  }
  return { summary: summary.join("\n"), markdown: sections.join("\n\n") + "\n" };
}
