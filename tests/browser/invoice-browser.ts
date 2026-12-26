/**
 * @file Run the invoice editor and review flow in both interface languages. Use
 * isolated host browser contexts with a fictional local account and an in-memory
 * encrypted vault. See docs/testing.md.
 */

import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { switchLanguage } from "./language-browser";
import { exampleBackup } from "../fixtures/workspace-backup";
import { translator } from "../../src/lib/i18n";

import {
  generateRecoveryKey,
  importRecoveryKey,
  encryptWorkspace,
  decryptWorkspace,
} from "../../src/lib/vault/crypto";

async function main() {
  const origin = new URL(process.env.BETTER_AUTH_URL!).origin;
  if (!new URL(origin).hostname.endsWith(".ddev.site"))
    throw new Error("Local DDEV only");
  const run = randomUUID();
  const fixture = (operation: string) =>
    execFileSync(
      "ddev",
      ["exec", "npx", "tsx", "tests/fixtures/passkey-fixture.ts", operation, run],
      {
        encoding: "utf8",
        input: operation === "cleanup" ? "[]" : "",
        timeout: 30_000,
      },
    ).trim();
  const browser = await chromium.launch({
    executablePath: "/usr/bin/brave-browser",
    headless: true,
  });
  try {
    fixture("create");
    const [name, ...parts] = fixture("session-primary").split("=");
    for (const locale of ["en", "de"] as const) {
      const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        locale,
        timezoneId: "Europe/Berlin",
        viewport:
          locale === "de"
            ? { width: 390, height: 844 }
            : { width: 1440, height: 1000 },
      });
      await context.addCookies([
        { name, value: parts.join("="), url: origin },
        { name: "freiberio-language", value: "en", url: origin },
      ]);
      const backup = exampleBackup();
      backup.businessProfile!.taxNumber = "123/456/78901";
      backup.clients[0].archived = false;
      backup.projects[0].archived = false;
      backup.entries[0].invoiceLineId = null;
      backup.invoices = [];
      const secret = generateRecoveryKey();
      const key = await importRecoveryKey(secret);
      let stored = await encryptWorkspace(key, backup, {
        workspaceId: `passkey-qa-${run}`,
        keyId: randomUUID(),
        revision: 1,
      });
      await context.route("**/api/vault", async (route) => {
        if (route.request().method() === "PUT") {
          const body = route.request().postDataJSON();
          assert.equal(body.expectedRevision, stored.revision);
          stored = body.envelope;
          await route.fulfill({ json: { ok: true } });
        } else
          await route.fulfill({
            json: { workspaceId: stored.workspaceId, envelope: stored },
          });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on("pageerror", (err) => console.error(err.message));
      await page.goto(origin + "/business-profile/billing");
      await page.getByLabel("Recovery key", { exact: true }).fill(secret);
      await page
        .getByLabel("Remember an encrypted key on this device", { exact: true })
        .uncheck();
      await page
        .getByRole("button", { name: "Unlock workspace", exact: true })
        .click();

      const t = translator(locale);
      if (locale === "de") await switchLanguage(page, locale);
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const fits = async () =>
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        );
      await page.getByLabel(t("Prefix (optional)")).fill("TEST");
      await page.getByLabel(t("Next number")).fill("47");
      await page
        .locator('input[type="file"]')
        .setInputFiles("public/icons/icon-192.png");
      await page.getByAltText(t("Invoice logo")).waitFor();
      await fits();
      await button(t("Save billing defaults")).click();
      await page.getByText(t("Changes saved"), { exact: true }).waitFor();
      const menu = button(t("Open navigation"));
      if (await menu.isVisible()) await menu.click();
      const path = locale === "en" ? "/tracker" : "/reports";
      await page
        .locator('a[href="' + path + '"]')
        .first()
        .click();
      await page.waitForURL("**" + path);
      await page
        .getByLabel(
          t("Select {description}", { description: "Saved description" }),
          { exact: true },
        )
        .check();
      await fits();
      await button(t("Create invoice")).click();
      await page.waitForURL("**/invoices/new");
      await page
        .getByLabel(t("Line {number} VAT rate", { number: 1 }), { exact: true })
        .press("ArrowDown");
      await page.getByRole("option", { name: "19%", exact: true }).click();
      await button(t("Save draft")).click();
      await page.waitForURL(/invoices\/(?!new)[a-z0-9-]+$/);
      await button(t("Review & issue")).click();
      const download = async (label: string) => {
        const result = page.waitForEvent("download");
        await page
          .getByRole("link", { name: label, exact: true })
          .first()
          .click();
        const file = await result;
        assert.equal(await file.failure(), null);
        return file.suggestedFilename();
      };
      const language = locale === "en" ? "de" : "en";
      const selector = page.getByRole("combobox", {
        name: t("Invoice language"),
        exact: true,
      });
      assert.equal(await selector.inputValue(), locale);
      assert.deepEqual(await selector.locator("option").allTextContents(), [
        "English",
        "Deutsch",
      ]);
      assert.equal(
        await page.locator(".invoice-editor .language-switcher").count(),
        0,
      );
      await selector.selectOption(language);
      assert.equal(await selector.inputValue(), language);
      assert.equal(await page.locator("html").getAttribute("lang"), locale);
      async function checkLayout() {
        const preview = page.locator("iframe.invoice-preview");
        await preview.waitFor();
        const box = await preview.boundingBox();
        const details = await page
          .locator(".invoice-review-details")
          .boundingBox();
        assert.ok(box && details);
        if (locale === "en") {
          assert.ok(box.x >= details.x + details.width);
          assert.ok(Math.abs(box.y - details.y) < 3);
        } else {
          assert.ok(box.y >= details.y + details.height);
        }
        await fits();
      }
      await checkLayout();
      assert.equal(
        await download(t("Download draft PDF")),
        translator(language)("Draft") + ".pdf",
      );
      await page.locator(".invoice-card input[type=checkbox]").check();
      await button(t("Issue invoice")).click();
      await button(t("Confirm issue")).click();
      await page
        .getByText(
          t(
            "Issued invoices are read-only. Linked time is billed. No email was sent.",
          ),
        )
        .waitFor();
      const saved = await decryptWorkspace(key, stored);
      const doc = saved.invoices[0].issued!;
      assert.match(doc.number, /^TEST-\d{4}-0047$/);
      assert.ok(doc.seller.logo?.startsWith("data:image/jpeg;base64,"));
      assert.equal(saved.businessProfile!.numbering!.next, 48);
      assert.equal(doc.language, language);
      assert.equal(saved.entries[0].status, "BILLED");
      await checkLayout();
      assert.equal(await download(t("Download PDF")), doc.number + ".pdf");
      await page.locator('.invoice-editor a[href="/invoices"]').click();
      await page.getByText(doc.number, { exact: true }).waitFor();
      await fits();
      const dl = page.waitForEvent("download");
      await button("PDF").click();
      assert.equal((await dl).suggestedFilename(), doc.number + ".pdf");
      const search = page.getByLabel(t("Search by client or invoice number"));
      await search.fill("missing");
      await page.getByText(t("No matching invoices")).waitFor();
      await search.fill("0047");
      await page.getByText(doc.number, { exact: true }).waitFor();
      await page.getByLabel(t("Invoice status")).selectOption("draft");
      await page.getByText(t("No matching invoices")).waitFor();
      await context.close();
      console.log("Invoice flow passed", locale);
    }
  } finally {
    await browser.close();
    fixture("cleanup");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
