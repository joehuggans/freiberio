/**
 * @file Shared Playwright navigation for desktop and small screens. Follow visible
 * controls to exercise section routing and guarded links.
 */

import type { Page } from "playwright-core";

/** Follow the same sidebar and section tabs a user sees, including on a phone. */
export async function goToSection(page: Page, path: string) {
  const selector = 'a[href="' + path + '"]';
  const tab = page.locator(".workspace-tabs").locator(selector);
  if (await tab.isVisible()) {
    await tab.click();
  } else {
    const parent: Record<string, string> = {
      "/reports": "/tracker", "/clients": "/projects",
      "/expenses": "/bank", "/backups": "/business-profile",
    };
    const menu = page.locator(".mobile-menu");
    if (await menu.isVisible()) await menu.click();
    await page.locator(".sidebar").locator('a.nav-item[href="' + (parent[path] ?? path) + '"]').click();
    if (parent[path]) await tab.click();
  }
  await page.waitForURL((url) => url.pathname === path);
}
