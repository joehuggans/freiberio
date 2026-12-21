import { test } from "node:test";
import assert from "node:assert/strict";
import {
  categorySuggestions,
  searchCategories,
} from "../src/lib/category-search";
import {
  expenseCategories,
  categoryIds,
  type Category,
} from "../src/lib/expense-categories";
import { translator } from "../src/lib/i18n";
import { newExpense } from "../src/lib/ledger";

test("search covers both catalogues, descriptions, groups and common alternative terms", () => {
  for (const locale of ["en", "de"] as const) {
    const t = translator(locale);
    for (const id of categoryIds) {
      const c = expenseCategories[id];
      for (const field of [c.label, c.description, c.group])
        assert.ok(searchCategories(t(field)).includes(id), t(field));
    }
  }
  for (const [query, id] of [
    ["SaaS", "software"],
    ["License", "licence"],
    ["dns", "domain"],
    ["VPS", "hosting"],
    ["Ki token", "ai"],
    ["IaaS", "cloud"],
    ["Buro material", "office"],
  ] as const) {
    assert.ok(searchCategories(query).includes(id), query);
  }
  assert.deepEqual(searchCategories("zzzzzz"), []);
});

test("supplier, recency and frequency use the supplied expenses only and never confirm them", () => {
  const purchase = (supplier: string, category: Category) => {
    const e = newExpense("REGULAR", "2026-03-20", 1190);
    e.supplier = supplier;
    e.items[0].category = category;
    return e;
  };
  const expenses = [
    purchase("Example", "hosting"),
    purchase("Twin", "hosting"),
    purchase("Post", "post"),
    purchase("Example", "domain"),
  ];
  const before = structuredClone(expenses);
  assert.deepEqual(categorySuggestions(expenses, "  EXAMPLE "), {
    related: ["domain", "hosting"],
    recent: ["domain", "post", "hosting"],
    frequent: ["hosting"],
  });
  assert.deepEqual(categorySuggestions([], "Example"), {
    related: [],
    recent: [],
    frequent: [],
  });
  assert.deepEqual(expenses, before);
});
