/**
 * @file Check how the annual suite counts distinct expense categories, including
 * multiple items, review-only cases and retired keys. Coverage is reported separately
 * for each year.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { selectableCategoryIds, type Category } from "../../src/lib/expense-categories";
import { newItem } from "../../src/lib/ledger";
import { counts, expenseReport, recordExpenses, type PracticeCoverage } from "./expense-coverage";

function practice(profile: string, year: number): PracticeCoverage {
  return {
    year, revision: "sample-" + year, profile, title: { en: profile, de: "Test " + profile },
    verified: new Set(), review: new Set(),
  };
}

function expense(...categories: Category[]) {
  return { confirmed: true, items: categories.map((category) => ({ ...newItem(100), category })) };
}

test("annual expense coverage counts distinct categories across items, variants and practices", () => {
  const first = practice("alpha", 2096);
  const second = practice("beta", 2096);
  recordExpenses(first, { verified: [expense("materials", "software"), expense("software")] });
  recordExpenses(first, { verified: [expense("materials")] });
  recordExpenses(first, { review: "materials" });
  recordExpenses(first, { review: "materials" });
  recordExpenses(second, { verified: [expense("software"), expense("conversion")] });
  recordExpenses(second, { review: "other" });

  const total = counts([first, second]);
  assert.equal(total.verified, 3);
  assert.equal(total.review, 2);
  assert.deepEqual(total.covered, new Set(["materials", "software", "conversion", "other"]));
  assert.equal(total.gaps.length, selectableCategoryIds.length - 4);
  assert.ok(total.gaps.includes("hosting"));
  assert.equal(counts([first]).covered.size, 2);
  assert.equal(counts([second]).covered.size, 3);
});

test("expense coverage rejects unconfirmed postings and excludes historical stock", () => {
  const row = practice("sample", 2096);
  assert.throws(() => recordExpenses(row, {
    verified: [expense("software"), { ...expense("materials"), confirmed: false }],
  }), /unconfirmed expense/);
  assert.equal(row.verified.size, 0);
  recordExpenses(row, { verified: [expense("stock")] });
  assert.deepEqual(counts([row]).gaps, selectableCategoryIds);
  const { markdown } = expenseReport([row], "en");
  assert.doesNotMatch(markdown, /`stock`/);
  assert.match(markdown, /0\//);
  for (const id of selectableCategoryIds) assert.ok(markdown.includes("(`" + id + "`)"), id);
});

test("a full report separates verified, review-only and overlapping categories in both languages", () => {
  const example = practice("all", 2096);
  const [first, ...others] = selectableCategoryIds;
  recordExpenses(example, { verified: [expense(first)] });
  recordExpenses(example, { review: [...others, first, first] });
  const result = counts([example]);
  assert.equal(result.verified, 1);
  assert.equal(result.review, selectableCategoryIds.length);
  assert.equal(result.gaps.length, 0);
  for (const locale of ["en", "de"] as const) {
    const { markdown, summary } = expenseReport([example], locale);
    assert.ok(summary.includes(selectableCategoryIds.length + "/" + selectableCategoryIds.length));
    assert.ok(summary.includes(locale === "de" ? "Geprüft 1" : "Verified 1"));
    assert.doesNotMatch(markdown, /No annual test in the selected practices|Kein Jahrestest in den ausgewählten/);
    assert.ok(markdown.includes("(`" + first + "`) | ✓ R |"));
  }
});

test("expense reports isolate years and distinguish verified, review-only and overlapping outcomes in both languages", () => {
  const first = practice("alpha", 2096);
  const second = practice("beta", 2096);
  const later = practice("alpha", 2097);
  recordExpenses(first, { verified: [expense("materials")] });
  recordExpenses(first, { review: "materials" });
  recordExpenses(second, { review: "software" });
  recordExpenses(later, { verified: [expense("conversion")] });

  for (const locale of ["en", "de"] as const) {
    const report = expenseReport([later, first, second], locale);
    const [, earlier, next] = report.markdown.split("\n## ");
    assert.ok(earlier.startsWith("2096 · sample-2096 · 2/" + selectableCategoryIds.length));
    assert.ok(next.startsWith("2097 · sample-2097 · 1/" + selectableCategoryIds.length));
    assert.ok(earlier.includes("(`materials`) | ✓ R | — |"));
    assert.ok(earlier.includes("(`software`) | — | R |"));
    assert.ok(next.includes("(`conversion`) | ✓ |"));
    assert.ok(!next.includes("beta") && !next.includes("✓ R"));
    assert.ok(earlier.includes(locale === "de" ? "Projektmaterial" : "Project materials"));
    assert.ok(earlier.includes(locale === "de" ? "Test alpha" : "Practice"));
    assert.equal(report.summary.split("\n").length, 2);
    for (const section of [earlier, next]) {
      for (const id of selectableCategoryIds) assert.equal(section.split("(`" + id + "`)").length, 2, id);
    }
  }
});
