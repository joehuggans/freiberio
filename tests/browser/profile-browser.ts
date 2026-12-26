/**
 * @file Exercise profile section routing, unsaved values and independent saves within
 * the timer suite's browser context.
 */

import assert from "node:assert/strict";
import type { Dialog, Page } from "playwright-core";
import { switchLanguage } from "./language-browser";
import { translator, type Locale } from "../../src/lib/i18n";
import { profilePaths, type ProfileSection } from "../../src/lib/routes";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";

// Runs in the timer browser suite's isolated fictional workspace.
export async function checkProfileTabs(
  page: Page,
  locale: Locale,
  savedProfile: () => Promise<NonNullable<WorkspaceBackup["businessProfile"]>>,
  holdSave: () => () => void,
) {
  const t = translator(locale);
  const tabs = page.getByRole("navigation", { name: t("Business profile sections") });
  const field = (name: string) => page.locator(`input[name="${name}"]`);
  const buttons = {
    details: t("Save business details"),
    billing: t("Save billing defaults"),
    tax: t("Save tax details"),
    payment: t("Save payment details"),
  };
  const save = (section: ProfileSection) =>
    page.getByRole("button", { name: buttons[section], exact: true });
  async function saveSection(section: ProfileSection) {
    await save(section).click();
    await page.getByText(t("Changes saved"), { exact: true }).waitFor();
    assert.ok(await save(section).isDisabled());
  }
  const labels = {
    details: t("Business details"),
    billing: t("Billing defaults"),
    tax: t("Tax details"),
    payment: t("Payment details"),
  };
  async function checkSection(section: ProfileSection) {
    await page.waitForURL("**" + profilePaths[section]);
    await page.getByRole("group", { name: labels[section], exact: true }).waitFor();
    assert.equal(await tabs.locator('[aria-current="page"]').getAttribute("href"), profilePaths[section]);
    assert.equal(await page.locator(".business-profile fieldset").count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  }
  async function open(section: ProfileSection) {
    await tabs.getByRole("link", { name: labels[section], exact: true }).click();
    await checkSection(section);
  }
  let prompts = 0;
  const cancel = async (dialog: Dialog) => {
    prompts++;
    await dialog.dismiss();
  };
  page.on("dialog", cancel);
  await checkSection("details");
  await field("legalName").fill("");
  await tabs.getByRole("link", { name: labels.details }).press("ArrowDown");
  assert.equal(await tabs.locator("a:focus").getAttribute("href"), profilePaths.billing);
  await page.keyboard.press("Enter");
  await checkSection("billing");
  assert.ok(await save("billing").isDisabled());
  await field("paymentTermsDays").fill("28");
  await open("tax");
  await field("taxNumber").fill("Sample tax number");
  const other = locale === "de" ? "en" : "de";
  await switchLanguage(page, other);
  await page.getByRole("group", { name: translator(other)("Tax details") }).waitFor();
  assert.equal(await field("taxNumber").inputValue(), "Sample tax number");
  await switchLanguage(page, locale);
  await checkSection("tax");
  await page.goBack();
  await checkSection("billing");
  assert.equal(await field("paymentTermsDays").inputValue(), "28");
  await page.goForward();
  await checkSection("tax");
  assert.equal(await field("taxNumber").inputValue(), "Sample tax number");
  await open("payment");
  await field("accountHolder").fill("Sample holder");
  await field("iban").fill("invalid");
  await save("payment").click();
  const alert = page.locator(".profile-panel").getByRole("alert");
  await alert.waitFor();
  assert.equal(await alert.innerText(), t("Check the IBAN, including its check digits."));
  await open("tax");
  assert.equal(await alert.count(), 0);
  const before = await savedProfile();
  await saveSection("tax");
  const after = await savedProfile();
  assert.deepEqual(after, {
    ...before, updatedAt: after.updatedAt, taxNumber: "Sample tax number",
    ...(after.history && { history: after.history }),
  });
  if (after.history?.tax) {
    assert.equal(after.history.tax[0].values.taxNumber, before.taxNumber);
    assert.equal(after.history.tax.at(-1)!.values.taxNumber, "Sample tax number");
    assert.deepEqual(after.history.details, before.history?.details);
  }
  assert.equal(await tabs.locator(".profile-dirty").count(), 3);
  assert.equal(prompts, 0);
  await page.getByRole("button", { name: t("Lock workspace"), exact: true }).click();
  assert.equal(prompts, 1);
  await open("payment");
  assert.equal(await field("accountHolder").inputValue(), "Sample holder");
  assert.equal(await field("iban").inputValue(), "invalid");
  await field("iban").fill("");
  await saveSection("payment");
  await open("billing");
  assert.equal(await field("paymentTermsDays").inputValue(), "28");
  // Hold the billing write while a second tab submits. The vault serializes
  // both updates and each tab should retain its own pending state.
  const release = holdSave();
  try {
    await save("billing").click();
    await open("details");
    assert.equal(await field("legalName").inputValue(), "");
    await field("legalName").fill("Example studio");
    await save("details").click({ timeout: 5000 });
  } finally {
    release();
  }
  await page.getByText(t("Changes saved"), { exact: true }).waitFor();
  assert.equal(await tabs.locator(".profile-dirty").count(), 0);
  page.off("dialog", cancel);
  console.log(`Profile tabs, history, validation and independent saves passed: ${locale}`);
}
