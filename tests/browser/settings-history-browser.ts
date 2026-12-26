/**
 * @file Run dated settings checks in the bank browser suite. Verify that profile
 * changes are interpreted in the selected historical period.
 */

import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { translator, type Locale, type Message } from "../../src/lib/i18n";
import { profileOn } from "../../src/lib/profile-history";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";
import { goToSection } from "./workspace-navigation";

// BANK_TEST_HISTORY=1 node --import tsx tests/browser/bank-browser.ts
export async function checkSettingsHistory(
  page: Page, locale: Locale, narrow: boolean, original: WorkspaceBackup,
  snapshot: () => Promise<WorkspaceBackup>,
) {
  const t = translator(locale);
  const field = (name: string) => page.locator('input[name="' + name + '"]');
  const save = async (label: Message) => {
    await page.getByRole("button", { name: t(label), exact: true }).click();
    await page.getByText(t("Changes saved"), { exact: true }).waitFor();
  };
  const effective = field("effectiveFrom");
  await page.locator(".bank-row").first().waitFor();
  await goToSection(page, "/business-profile");
  const scope = page.locator(".profile-panel .business-scope");
  const checkScope = async () => {
    assert.match(await scope.innerText(), /Freiberufler.*EÜR/);
    assert.match(await scope.getByRole("link").innerText(), locale === "de"
      ? /§ 18 Abs\. 1 Nr\. 1 EStG/ : /§ 18\(1\) no\. 1 EStG/);
  };
  await checkScope();
  await page.getByLabel(t("Full legal name"), { exact: true }).waitFor();
  await page.getByLabel(t("Professional or practice name (optional)"), { exact: true }).waitFor();
  await effective.fill("2026-07-01");
  await field("city").fill("Hamburg");
  await save("Save business details");
  await effective.fill("2026-06-30");
  assert.equal(await field("city").inputValue(), "Berlin");
  await effective.fill("2026-07-01");
  assert.equal(await field("city").inputValue(), "Hamburg");
  await page.locator('.profile-tabs a[href="/business-profile/tax"]').click();
  await page.getByRole("group", { name: t("Tax details") }).waitFor();
  await checkScope();
  await page.getByText(t("Choose your VAT status. You set the VAT treatment separately on each invoice.")).waitFor();
  await effective.fill("2026-12-01");
  const choose = async (label: Message, option: Message) => {
    await page.getByRole("combobox", { name: t(label), exact: true }).press("ArrowDown");
    await page.getByRole("option").filter({ hasText: t(option) }).first().click();
  };
  await choose("VAT status", "Small business (Kleinunternehmer)");
  await choose("VAT frequency", "Monthly");
  await save("Save tax details");
  await page.getByText(t("Settings history"), { exact: true }).click();
  assert.equal(await page.locator(".profile-dates li").count(), 2);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.BANK_TEST_SCREENSHOTS)
    await page.screenshot({ path: "/tmp/freiberio-history-" + locale + ".png", fullPage: true });

  const stored = await snapshot();
  const profile = stored.businessProfile!;
  assert.equal(profileOn(profile, "2026-11-30").vatFrequency, "QUARTERLY");
  assert.equal(profileOn(profile, "2026-12-01").vatFrequency, "MONTHLY");
  assert.deepEqual(stored.invoices, original.invoices);
  assert.deepEqual(stored.ledger, JSON.parse(JSON.stringify(original.ledger)));
  assert.deepEqual(stored.entries, original.entries);

  await goToSection(page, "/bank");
  const row = page.getByRole("rowgroup", { name: "Cloud hosting" });
  if (narrow) {
    await row.locator(".bank-action-toggle").click();
    await row.getByRole("menuitem", { name: t("Create expense"), exact: true }).click();
  } else {
    await row.hover();
    await row.getByRole("button", { name: t("Create expense"), exact: true }).click();
  }
  const drawer = page.locator("dialog.drawer");
  const advanced = drawer.locator(".finance-advanced");
  const status = drawer.getByRole("combobox", { name: t("Your VAT status at purchase"), exact: true });
  const date = drawer.getByLabel(t("Expense date"), { exact: true });
  const open = async () => {
    await advanced.waitFor();
    if (!(await status.isVisible())) await advanced.locator("summary").first().click();
  };
  await open();
  assert.equal(await status.inputValue(), "SMALL_BUSINESS");
  await date.fill("2026-11-30");
  await open();
  assert.equal(await status.inputValue(), "REGULAR");
  await status.selectOption("OTHER_EXEMPT");
  await date.fill("2026-12-01");
  await open();
  assert.equal(await status.inputValue(), "OTHER_EXEMPT");
}
