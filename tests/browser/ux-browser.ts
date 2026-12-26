/**
 * @file Collect browser evidence and check drawer layouts and backup reminders using
 * fictional records from the bank suite.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import type { Page } from "playwright-core";
import { inspect, sealFile } from "../../src/lib/vault/receipts";
import { type Locale, translator } from "../../src/lib/i18n";

/**
 * Seal the test receipt into the fixture's object map and return the metadata used by
 * the expense record.
 */
export async function paperReceipt(
  key: CryptoKey,
  meta: { workspaceId: string; keyId: string },
  files: Map<string, Buffer>,
) {
  const objectId = randomUUID();
  const bytes = new TextEncoder().encode("%PDF-1.6 fictional paper purchase");
  const { body, iv, salt } = await sealFile(key, meta, objectId, bytes);
  files.set(objectId, Buffer.from(body));
  return {
    ...(await inspect("papier-19-12.pdf", bytes)),
    objectId,
    id: randomUUID(),
    iv,
    salt,
  };
}

/**
 * Capture selected screens and check usable space while the viewport changes. The
 * test runner supplies the output location.
 */
export async function captureUX(
  page: Page,
  locale: Locale,
  narrow: boolean,
  stage: string,
  owner: string,
  routeTo: (path: string) => Promise<void>,
) {
  const t = translator(locale);
  const dir =
    "docs/local/ux-review/" +
    stage +
    "-" +
    locale +
    (narrow ? "-mobile" : "-desktop");
  await mkdir(dir, { recursive: true });
  if (!narrow) await page.setViewportSize({ width: 1440, height: 899 });
  const metrics: Record<string, unknown> = {};
  async function shot(name: string, selector: string) {
    await page.locator(selector).first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(220);
    await page
      .locator("dialog.drawer")
      .evaluateAll((drawers) =>
        Promise.allSettled(
          drawers.flatMap((drawer) =>
            drawer.getAnimations().map((animation) => animation.finished),
          ),
        ),
      );
    const dimensions = await page
      .locator(selector)
      .first()
      .evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return {
          x,
          y,
          width,
          height,
          scroll: el.scrollHeight,
          page: document.documentElement.scrollHeight,
          overflow: document.documentElement.scrollWidth - innerWidth,
          top: window.scrollY,
        };
      });
    metrics[name] = dimensions;
    await page.screenshot({
      path: dir + "/" + name + ".png",
      animations: "disabled",
    });
    await writeFile(dir + "/metrics.json", JSON.stringify(metrics, null, 2));
    assert.ok(
      dimensions.overflow <= 1,
      name + " overflows " + dimensions.overflow,
    );
    if (name === "expenses")
      assert.ok(dimensions.y + dimensions.height < page.viewportSize()!.height);
    if (name === "end")
      assert.ok(
        dimensions.y >= 0 && dimensions.height >= 44 && dimensions.width >= 44,
      );
  }
  async function checkDrawer() {
    const initial = await page.evaluate(() => window.scrollY);
    const drawer = page.locator("dialog.drawer");
    await drawer.getByRole("button", { name: t("Change payment"), exact: true }).click();
    await drawer.locator(".bank-allocation").waitFor();
    await drawer.locator(".finance-advanced:not([open]) summary").click();
    await drawer.locator(".finance-advanced .purchase-status").focus();
    await page.keyboard.press("Shift+Tab");
    await page.mouse.move(10, 300);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(160);
    assert.equal(await page.evaluate(() => window.scrollY), initial);
    assert.ok(
      await drawer.evaluate((el) => {
        const x = el.querySelector("header button")!.getBoundingClientRect();
        const f = el.querySelector("footer")!.getBoundingClientRect();
        const b = el.querySelector(".drawer-body")!;
        return (
          x.top >= 0 &&
          x.height >= 44 &&
          x.width >= 44 &&
          f.bottom <= innerHeight + 1 &&
          f.top > x.bottom &&
          el.contains(document.activeElement) &&
          b.clientHeight > 0 &&
          b.scrollWidth <= b.clientWidth + 1 &&
          el.scrollWidth <= el.clientWidth + 1 &&
          el.scrollTop === 0 &&
          getComputedStyle(document.documentElement).overflow === "hidden"
        );
      }),
      "drawer frame " + JSON.stringify(page.viewportSize()),
    );
  }
  const row = page.getByRole("rowgroup", { name: "Cloud hosting" });
  const dialog = page.locator("dialog").last();
  await row.waitFor();
  await shot("bank", ".bank-line");
  const trigger = row.locator("[aria-haspopup=menu]");
  await trigger.click();
  await shot("menu", "[role=menu]:visible");
  await page.keyboard.press("Escape");
  await row.locator("[aria-haspopup=menu]:focus").waitFor();
  if (narrow) await trigger.click();
  else await row.hover();
  await row
    .getByRole(narrow ? "menuitem" : "button", {
      name: t("Create expense"),
      exact: true,
    })
    .click();
  await shot("new", ".drawer-body");
  const supplier = dialog.getByLabel(t("Supplier"), { exact: true });
  await supplier.fill("New supplier");
  await dialog.locator(".bank-suggestions summary").click();
  await dialog.locator(".bank-suggestions .finance-picker").waitFor();
  await dialog.locator(".bank-suggestions summary").click();
  assert.equal(await supplier.inputValue(), "New supplier");
  await page.keyboard.press("Escape");
  await dialog
    .getByRole("button", { name: t("Discard changes"), exact: true })
    .click();
  await dialog.waitFor({ state: "hidden" });
  await routeTo("/expenses");
  await shot("expenses", ".expense-row");
  const paper = page.getByRole("button", {
    name: "Kreuzberg Papier",
    exact: true,
  });
  await paper.click();
  await shot("paid", ".drawer-body");
  assert.equal(await dialog.locator(".purchase-item").count(), 1);
  assert.match(
    await dialog.locator(".matched-payment").innerText(),
    /Studio EUR/,
  );
  await checkDrawer();
  await dialog
    .locator(".drawer-body")
    .evaluate((el) => (el.scrollTop = el.scrollHeight));
  await shot("end", "dialog header button");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await paper.evaluate((el) => el === document.activeElement));
  const original = page.viewportSize()!;
  const themes = narrow
    ? (["light", "dark"] as const)
    : (["dark", "light"] as const);
  for (const colorScheme of themes) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.locator('html[data-theme="' + colorScheme + '"]').waitFor();
    await paper.click();
    await shot("paid-" + colorScheme, ".drawer-body");
    await checkDrawer();
    await page.keyboard.press("Escape");
    if (!narrow) {
      // A 1440 × 900 viewport at 200% zoom has 720 × 450 CSS pixels.
      await page.setViewportSize({ width: 720, height: 450 });
      await paper.click();
      await checkDrawer();
      await shot("zoom-" + colorScheme, "dialog header button");
      await page.keyboard.press("Escape");
      await page.setViewportSize(original);
    }
  }
  await paper.click();
  const options = dialog.locator(".receipt-options");
  await options.locator("summary").click();
  const reference = options.locator("input").first();
  await reference.clear();
  await options.locator("input[type=checkbox]").check();
  await options.locator("summary").click();
  await dialog.locator(".save-review").click();
  await options.locator("input:invalid:focus").waitFor();
  assert.equal(await supplier.inputValue(), "Kreuzberg Papier");
  await shot("validation", ".drawer-body");
  await page.keyboard.press("Escape");
  await dialog
    .getByRole("button", { name: t("Discard changes"), exact: true })
    .click();
  await dialog.waitFor({ state: "hidden" });
  await page
    .getByRole("button", { name: t("New expense"), exact: true })
    .click();
  await shot("blank", ".drawer-body");
  await page.keyboard.press("Escape");
  for (const [route, selector] of [
    ["invoices", ".invoice-list-row"],
    ["taxes", ".tax-card"],
    ["", ".home-work-stats"],
    ["reports", ".report-table"],
    ["tracker", ".tracker-summary"],
    ["clients", ".client-list"],
    ["projects", ".project-grid"],
    ["backups", ".workspace-backups .button.primary"],
  ]) {
    if (route === "backups") {
      await page.locator(".backup-reminder").click();
      await page.locator("#download-encrypted-backup:focus").waitFor();
    } else await routeTo("/" + route);
    await shot(route || "home", selector);
  }

  if (!narrow) await verifyBackups(page, locale, owner, dir);
  console.log("UX passed", dir);
}

async function verifyBackups(
  page: Page,
  locale: Locale,
  owner: string,
  dir: string,
) {
  const t = translator(locale);
  const reminder = page.locator(".backup-reminder");
  const key = "freiberio-backup-download:" + owner;
  const download = page.locator("#download-encrypted-backup");
  assert.equal(
    await reminder.getAttribute("title"),
    t("No backup download recorded in this browser."),
  );
  assert.equal(await page.evaluate((k) => localStorage.getItem(k), key), null);
  const other = await page.context().newPage();
  await other.goto(new URL("/icons/icon-192.png", page.url()).href);
  const history = async (days: number, k = key) =>
    other.evaluate(
      ({ k, days }) =>
        localStorage.setItem(
          k,
          new Date(Date.now() - days * 86400000).toISOString(),
        ),
      { k, days },
    );
  await history(1, key + "-different");
  await history(29);
  await reminder
    .getByText(t("{days} days ago", { days: 29 }), { exact: false })
    .waitFor();
  await page.locator(".backup-reminder:not(.due)").waitFor();
  // Cross the threshold with no navigation, focus or subsequent storage event.
  await history(30 - 1.5 / 86400);
  await reminder
    .getByText(t("Last download {days} days ago", { days: 30 }), {
      exact: false,
    })
    .waitFor();
  await page.locator(".backup-reminder.due").waitFor();
  assert.ok(
    (await reminder.getAttribute("title"))?.includes(
      t("Last download started"),
    ),
  );
  await history(32);
  await reminder
    .getByText(t("Last download {days} days ago", { days: 32 }), {
      exact: false,
    })
    .waitFor();
  await page.screenshot({ path: dir + "/overdue.png" });
  const previous = await page.evaluate((k) => localStorage.getItem(k), key);
  await page.route(
    "**/api/vault/objects*",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await download.click();
  await page.locator(".workspace-backups [role=alert]").waitFor();
  assert.equal(
    await page.evaluate((k) => localStorage.getItem(k), key),
    previous,
  );
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    download.click(),
  ]);
  await file.delete();
  await reminder.getByText(t("Today"), { exact: false }).waitFor();
  await page.locator(".backup-reminder:not(.due)").waitFor();
  await page.screenshot({ path: dir + "/recent.png" });
  await other.evaluate((k) => localStorage.removeItem(k), key);
  await page.locator(".backup-reminder.due").waitFor();
  const plain = page.locator(".backup-section").first();
  await plain.locator("summary").click();
  assert.ok(await plain.locator("button").isDisabled());
  await plain.locator("input").check();
  const [plaintext] = await Promise.all([
    page.waitForEvent("download"),
    plain.locator("button").click(),
  ]);
  await plaintext.delete();
  await reminder.getByText(t("Today"), { exact: false }).waitFor();
  await page.evaluate((k) => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === k) throw new DOMException("Unavailable", "SecurityError");
      return get.call(this, key);
    };
    window.dispatchEvent(new Event("focus"));
  }, key);
  await page
    .getByText(t("This browser cannot show the last download date."), {
      exact: true,
    })
    .waitFor();
  assert.ok(await download.isEnabled());
  assert.equal(
    await reminder.getAttribute("title"),
    t("This browser cannot show the last download date."),
  );
  await other.close();
  await page.locator('nav a[href="/business-profile"]').click();
  const legal = page.locator("input[name=legalName]");
  await legal.fill("Unsaved example");
  const prompt = page.waitForEvent("dialog").then((d) => d.dismiss());
  await Promise.all([prompt, reminder.click()]);
  assert.equal(await legal.inputValue(), "Unsaved example");
  const leave = page.waitForEvent("dialog").then((d) => d.accept());
  await Promise.all([leave, reminder.click()]);
  await page.locator("#download-encrypted-backup:focus").waitFor();
  await page.getByRole("button", { name: t("Lock workspace") }).click();
  await reminder.waitFor({ state: "detached" });
}
