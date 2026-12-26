/**
 * @file Open a historical stock purchase to test compatibility. Retired categories
 * must remain filterable on old expenses without becoming new choices.
 */

import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { translator, type Locale, type Message } from "../../src/lib/i18n";
import { newExpense } from "../../src/lib/ledger";
import { bankWrite } from "../../src/lib/vault/bank";
import { parseWorkspaceBackup } from "../../src/lib/workspace-backup";
import legacyStock from "../fixtures/legacy-stock.json";

export function stockWorkspace() {
  const backup = parseWorkspaceBackup(legacyStock);
  const expense = newExpense("REGULAR", "2026-04-05", 1000);
  expense.supplier = "Other supplier";
  expense.items[0].category = "office";
  return bankWrite(backup, {
    action: "expense", revision: backup.ledger!.revision, expense,
    confirm: "review", documents: [], assets: [], payments: [],
  }).backup;
}

export async function checkStockFilter(page: Page, locale: Locale) {
  const t = translator(locale);
  const button = (label: Message) => page.getByRole("button", { name: t(label), exact: true });
  const rows = page.locator(".expense-row");
  const search = page.getByLabel(t("Search all categories"));
  await rows.nth(1).waitFor();
  await button("Filters").click();
  await button("Expense category").click();
  await search.fill(t("Stock for resale"));
  await button("Stock for resale").click();
  assert.equal(await rows.count(), 1);
  assert.ok((await rows.innerText()).includes(t("Stock for resale")));
  assert.ok((await rows.innerText()).includes(t("Project materials")));

  // The retired label stays visible on its original line but cannot be
  // selected on the other line, even with matching supplier history.
  await rows.getByRole("button", { name: "Fictional Vendor", exact: true }).click();
  const categories = page.locator("dialog.drawer .category-trigger");
  assert.equal(await categories.nth(1).innerText(), t("Stock for resale"));
  await categories.first().click();
  await search.waitFor();
  assert.equal(await button("Stock for resale").count(), 0);
  await button("Client work").click();
  await button("Project materials").waitFor();
  assert.equal(await button("Stock for resale").count(), 0);
  await search.fill(t("Stock for resale"));
  await page.locator(".category-results").getByText(t("No matches found")).waitFor();
  await search.press("Escape");
  await search.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await page.locator("dialog.drawer").waitFor({ state: "detached" });
  await button("Clear filters").click();
  await rows.nth(1).waitFor();
}
