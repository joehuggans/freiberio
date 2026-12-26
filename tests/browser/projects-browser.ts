/**
 * @file Test project search, client filters, archived records and navigation between
 * the project and client directories in the bank browser suite.
 */

import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { summary } from "../../src/lib/accounting";
import { translator, type Locale } from "../../src/lib/i18n";
import { finance } from "../../src/lib/ledger-validation";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";
import { goToSection } from "./workspace-navigation";

/**
 * Extend the caller's fixture in place with additional clients, active projects and
 * an archived project.
 */
export function addProjectExamples(backup: WorkspaceBackup) {
  for (const [index, name] of ["North Studio", "Garden Press"].entries()) {
    const clientId = "studio-" + index;
    backup.clients.push({ ...backup.clients[0], id: clientId, name, archived: false });
    backup.projects.push({
      ...backup.projects[0], clientId, id: "design-" + index, archived: false,
      name: index ? "Website redesign" : "Spring campaign",
    });
  }
  backup.projects.push({
    ...backup.projects[0], clientId: "studio-0", id: "old-work", name: "Winter campaign", archived: true,
  });
}

export async function checkProjects(page: Page, locale: Locale, narrow: boolean, backup: WorkspaceBackup) {
  const t = translator(locale);
  const report = summary(finance(backup), "");
  const sidebar = page.locator(".sidebar");
  const openMenu = async () => {
    if (narrow) {
      await page.locator(".mobile-menu").click();
      await sidebar.locator(".nav-count").first().waitFor();
      await sidebar.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => true));
    }
  };
  const capture = async (label: string) => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.BANK_TEST_SCREENSHOTS)
      await page.screenshot({ path: "/tmp/freiberio-projects-" + label + "-" + locale + ".png" });
  };
  await page.locator(".bank-row").first().waitFor();
  await openMenu();
  await sidebar.getByRole("link", { name: t("Projects & Clients"), exact: true }).click();
  await page.waitForURL("**/projects");
  const cards = page.locator(".project-card");
  await cards.first().waitFor();
  assert.equal(await cards.count(), 2);
  assert.deepEqual(await page.locator(".workspace-tabs a").evaluateAll((links) =>
    links.map((a) => a.getAttribute("href"))), ["/projects", "/clients"]);
  const search = page.getByLabel(t("Search projects"));
  const filter = page.getByRole("combobox", { name: t("Filter projects by client") });
  const choose = async (value: string) => {
    await filter.click();
    await filter.fill(value);
    await page.getByRole("option", { name: value, exact: true }).click();
  };
  await choose("North Studio");
  assert.equal(await cards.count(), 1);
  await cards.getByText("Spring campaign").waitFor();
  await capture("filtered");
  await page.getByRole("button", { name: t("Add project"), exact: true }).click();
  await page.locator("dialog").getByText("North Studio", { exact: true }).waitFor();
  await page.locator("dialog").getByRole("button", { name: t("Cancel") }).click();
  await page.getByLabel(t("Show archived")).check();
  assert.equal(await cards.count(), 2);
  await search.fill("winter");
  assert.equal(await cards.count(), 1);
  await cards.getByText("Winter campaign").waitFor();
  await search.fill("website");
  await page.getByText(t("No matching projects.")).waitFor();
  await page.getByRole("button", { name: t("Clear filters") }).click();
  assert.equal(await cards.count(), 4);
  await choose("Home" + t(" (archived)"));
  assert.equal(await cards.count(), 1);
  await page.getByLabel(t("Show archived")).uncheck();
  assert.equal(await cards.count(), 2);
  await goToSection(page, "/clients");
  await page.getByLabel(t("Search clients")).waitFor();
  assert.equal(await filter.count(), 0);
  await openMenu();
  const bank = sidebar.locator('a.nav-count[href="/bank?category=unfinished"]');
  const taxes = sidebar.locator('a.nav-count[href="/taxes/review"]');
  await bank.waitFor();
  assert.equal(await bank.textContent(), String(report.toClassify.length));
  assert.equal(await taxes.textContent(), String(report.pending.length));
  await capture("menu");
  await bank.click();
  await page.waitForURL("**/bank?category=unfinished");
  await page.locator(".bank-row").first().waitFor();
  assert.equal(await page.locator(".bank-row").count(), report.toClassify.length);
  const transactionSearch = page.getByLabel(t("Search transactions"), { exact: true });
  await transactionSearch.fill("unmatched-search-string");
  assert.equal(await page.locator(".bank-row").count(), 0);
  await openMenu();
  await bank.click();
  assert.equal(await transactionSearch.inputValue(), "");
  assert.equal(await page.locator(".bank-row").count(), report.toClassify.length);
  await openMenu();
  await taxes.click();
  await page.waitForURL("**/taxes/review");
  await page.locator("#review").waitFor();
  assert.equal(await page.locator(".tax-review-row").count(), report.pending.length);
  await page.evaluate(() => { location.hash = "transaction-missing"; });
  await page.locator(".tax-transaction").waitFor();
  await openMenu();
  await taxes.click();
  await page.locator(".tax-transaction").waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).hash, "");
  assert.equal(await page.locator(".tax-review-row").count(), report.pending.length);
}
