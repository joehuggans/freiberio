/**
 * @file Shared language change for host browser suites. Wait for the document
 * language before locating translated controls.
 */

import type { Page } from "playwright-core";
import type { Locale } from "../../src/lib/i18n";

export async function switchLanguage(page: Page, locale: Locale) {
  const name = locale === "de" ? "Deutsch" : "English";
  await page.locator(".language-switcher").click();
  await page.getByRole("option", { name, exact: true }).click();
  await page.locator(`html[lang="${locale}"]`).waitFor();
}
