/**
 * @file Resolve active reporting rules separately from historical review
 * compatibility. Register a calculator in accounting.ts when adding a release. See
 * docs/accounting.md for the revision policy.
 */

import { z } from "zod";
import { category2026, fieldDescription, rules2026, vatLines } from "./rules-2026";

/**
 * Only reviewed releases belong here. The default is for opening the UI and entering
 * a draft. Reporting always has to resolve the requested year.
 */
export const reportingRules = Object.freeze({
  ...rules2026, categories: category2026, fieldDescription, vatLines,
});

// Retain earlier releases in the archive when the active list changes.
// Restore checks a saved version independently of today's reporting choice.
const archive = [reportingRules] as const;
const releases = [reportingRules] as const;
export const supportedYears = [...new Set(releases.map((r) => r.year))];
const day = z.iso.date();

/** Require a valid ISO calendar date inside the inclusive release interval. */
export function covers(rules: { validFrom: string; validThrough: string }, date: string) {
  return rules.validFrom <= date && date <= rules.validThrough && day.safeParse(date).success;
}

/**
 * Resolve the active release for an event date. An unsupported date stays unresolved
 * so the record can await review.
 */
export function rulesForDate(date: string) {
  return releases.find((r) => covers(r, date));
}

/**
 * Find the reporting release for a requested worksheet year without falling back to
 * the editor default.
 */
export function rulesForYear(year: number) {
  return releases.find((r) => r.year === year);
}

/**
 * Look up the archived release named by a saved decision, even if it is no longer
 * active.
 */
export function rulesById(id: string) {
  return archive.find((r) => r.id === id);
}

/**
 * Expense revision 1 survives only as a historical confirmation. The 2026 calculator
 * checks the two changed cases before including any of its amounts.
 */
export function expenseValidationRules(id: string | null, currency: string) {
  if (id === "DE-2026.1" && currency === "EUR") return rulesById("DE-2026.2");
  return id ? rulesById(id) : undefined;
}

type Review = { confirmed: boolean; rule?: string | null };

/**
 * Old bank and sale reviews have no id. Pin that omission to the original supported
 * release forever. An explicit null is an unconfirmed draft.
 */
export function savedReviewRules(record: Review, date: string) {
  if (!record.confirmed) return undefined;
  const id = record.rule === undefined ? "DE-2026.2" : record.rule;
  const rules = id && rulesById(id);
  return rules && covers(rules, date) ? rules : undefined;
}

/**
 * Check whether a confirmed bank or sale record is eligible under the current release
 * for its event date.
 */
export function reviewMatches(record: Review, date: string) {
  const saved = savedReviewRules(record, date);
  return !!saved && saved.id === rulesForDate(date)?.id;
}
