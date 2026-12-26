/**
 * @file Host runner for bank, expense and review scenarios. Select a fixture and
 * intercept vault operations before handing the page to the individual checks. See
 * docs/testing.md.
 */

import { checkSettingsHistory } from "./settings-history-browser";
import { checkStockFilter, stockWorkspace } from "./stock-browser";
import { goToSection } from "./workspace-navigation";
import { checkProjects, addProjectExamples } from "./projects-browser";
// Host-only browser check: fictional local account, in-memory encrypted vault,
// isolated Brave contexts. Never reads or changes the owner's workspace.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { switchLanguage } from "./language-browser";
import { categorisationWorkspace } from "../fixtures/bank-categorisation";
import { checkImports } from "./imports-browser";
import { checkSplits } from "./split-browser";
import { checkDrawers } from "./drawer-browser";
import { checkCategorisation } from "./bank-categorisation-browser";
import { coreWorkspace, checkCore } from "./core-browser";
import { issuedWorkspace } from "../fixtures/issued-workspace";
import { readFile } from "node:fs/promises";
import { formatRate } from "../../src/lib/billing";
import { captureUX, paperReceipt } from "./ux-browser";
import { openFile } from "../../src/lib/vault/receipts";
import { finance } from "../../src/lib/ledger-validation";
import { summary } from "../../src/lib/accounting";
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
    const runs = [
      ["en", false],
      ["de", true],
      ["de", false],
      ["en", true],
    ] as const;
    const cases =
      process.env.BANK_TEST_STOCK ||
      process.env.BANK_TEST_HISTORY ||
      process.env.BANK_TEST_PROJECTS ||
      process.env.BANK_TEST_CORE ||
      process.env.BANK_TEST_SHORTCUTS ||
      process.env.BANK_TEST_VAT ||
      process.env.BANK_TEST_INCOME ||
      process.env.BANK_TEST_UX ||
      process.env.BANK_TEST_DRAWERS ||
      process.env.BANK_TEST_SPLITS
        ? [true]
        : process.env.BANK_TEST_WORKFLOWS || process.env.BANK_TEST_IMPORTS
          ? [false]
          : [false, true];
    for (const [locale, narrow, shortcuts] of runs
      .filter(([, narrow]) => !process.env.BANK_TEST_LAYOUT || narrow)
      .slice(0, process.env.BANK_TEST_MATRIX ? 4 : 2)
      .filter(
        ([locale]) =>
          !process.env.BANK_TEST_LOCALE ||
          process.env.BANK_TEST_LOCALE === locale,
      )
      .flatMap((run) =>
        cases.map((shortcuts) => [...run, shortcuts] as const),
      )) {
      const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        locale,
        hasTouch: narrow,
        colorScheme: narrow ? "dark" : "light",
        timezoneId: "Europe/Berlin",
        viewport: narrow
          ? { width: 360, height: 800 }
          : { width: 1440, height: 1000 },
      });
      await context.addCookies([
        { name, value: parts.join("="), url: origin },
        { name: "freiberio-language", value: "en", url: origin },
      ]);
      let failSave = false;
      const failNextSave = () => {
        failSave = true;
      };
      const secret = generateRecoveryKey();
      const key = await importRecoveryKey(secret);
      const meta = {
        workspaceId: `passkey-qa-${run}`,
        keyId: randomUUID(),
        revision: 1,
      };
      const files = new Map<string, Buffer>();
      const ux = process.env.BANK_TEST_UX;
      const backup = process.env.BANK_TEST_STOCK
        ? stockWorkspace()
        : process.env.BANK_TEST_CORE
          ? coreWorkspace()
          : shortcuts
            ? categorisationWorkspace(
                ux ? await paperReceipt(key, meta, files) : undefined,
                process.env.BANK_TEST_SPLITS
                  ? await paperReceipt(key, meta, files)
                  : undefined,
              )
            : issuedWorkspace(["GBP", "GBP", "EUR"]);
      if (process.env.BANK_TEST_PROJECTS) addProjectExamples(backup);
      if (process.env.BANK_TEST_INCOME && narrow) {
        const credit = backup.transactions!.find((row) => row.description === "Sale")!;
        credit.rate = "1.130500";
        credit.fee = { currency: "EUR", amount: 0 };
      }
      if (process.env.BANK_TEST_VAT) {
        backup.businessProfile!.vatFrequency = narrow
          ? locale === "de" ? "MONTHLY" : "NOT_SET"
          : locale === "en" ? "YEARLY" : "QUARTERLY";
      }
      let stored = await encryptWorkspace(key, backup, meta);
      await context.route("**/api/vault", async (route) => {
        if (route.request().method() === "PUT") {
          const body = route.request().postDataJSON();
          if (failSave) {
            failSave = false;
            return route.fulfill({
              status: 503,
              json: { error: "Unable to save." },
            });
          }
          assert.equal(body.expectedRevision, stored.revision);
          assert.doesNotMatch(
            JSON.stringify(body),
            /Fictional\.pdf|test-mix\.xml|Test-001|Example FX receipt|Mix Office|EXT-SALE-42|External Example/,
          );
          stored = body.envelope;
          await route.fulfill({ json: { ok: true } });
        } else
          await route.fulfill({
            json: { workspaceId: stored.workspaceId, envelope: stored },
          });
      });
      const xml = Buffer.from("<invoice>Test receipt XML</invoice>");
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      );
      const pdf = Buffer.from("%PDF-1.6 fictional document for the bank test");
      await context.route("**/api/vault/objects*", async (route) => {
        const req = route.request();
        const id = new URL(req.url()).searchParams.get("id");
        if (req.method() === "POST") {
          assert.equal(req.headers()["x-vault-key"], stored.keyId);
          return route.fulfill({ json: { id: randomUUID() } });
        }
        assert.ok(id);
        if (req.method() === "PUT") {
          const body = req.postDataBuffer()!;
          assert.ok(
            [pdf, xml, png].some((bytes) => body.length === bytes.length + 16),
          );
          for (const bytes of [pdf, xml, png])
            assert.equal(body.includes(bytes), false);
          files.set(id, body);
          return route.fulfill({ json: { ok: true } });
        }
        return route.fulfill({
          body: files.get(id)!,
          contentType: "application/octet-stream",
        });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const pageErrors: string[] = [];
      page.on("pageerror", (err) => pageErrors.push(err.message));
      await context.route("**/api/reference/vat-rates", (route) =>
        route.fulfill({ json: { "2026-12-GBP": "0.8" } }),
      );
      await page.goto(origin + (process.env.BANK_TEST_STOCK ? "/expenses" : "/bank"));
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
      const discard = async () => {
        await button(t("Cancel")).click();
        await button(t("Discard changes")).click();
        await page.locator("dialog.drawer").waitFor({ state: "detached" });
      };
      const routeTo = (path: string) => goToSection(page, path);
      const money = (v: number) => formatRate(v, "EUR", locale);
      const fits = async () =>
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        );
      if (process.env.BANK_TEST_STOCK) {
        await checkStockFilter(page, locale);
        assert.equal(stored.revision, 1);
        assert.deepEqual(pageErrors, []);
        console.log("Historical stock filter passed", locale, narrow ? "mobile" : "desktop");
        await context.close();
        continue;
      }
      if (process.env.BANK_TEST_HISTORY) {
        await checkSettingsHistory(page, locale, narrow, backup, () => decryptWorkspace(key, stored));
        assert.equal(stored.revision, 3);
        assert.deepEqual(pageErrors, []);
        console.log("Settings history passed", locale, narrow ? "mobile" : "desktop");
        await context.close();
        continue;
      }
      if (process.env.BANK_TEST_PROJECTS) {
        await checkProjects(page, locale, narrow, backup);
        assert.equal(stored.revision, 1);
        assert.deepEqual(pageErrors, []);
        console.log("Project filters and review shortcuts passed", locale, narrow ? "mobile" : "desktop");
        await context.close();
        continue;
      }
      if (process.env.BANK_TEST_IMPORTS) {
        await checkImports(
          page,
          locale,
          secret,
          () => decryptWorkspace(key, stored),
          failNextSave,
        );
        assert.deepEqual(pageErrors, []);
        console.log(
          "CSV imports passed",
          locale,
          narrow ? "mobile" : "desktop",
        );
        await context.close();
        continue;
      }
      if (ux && shortcuts) {
        await captureUX(
          page,
          locale,
          narrow,
          ux,
          "passkey-qa-" + run + "@example.test",
          routeTo,
        );
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(
          await decryptWorkspace(key, stored),
          JSON.parse(JSON.stringify(backup)),
        );
        if (locale === "en" && !narrow) {
          // Account B in the same browser gets its own encrypted fixture and history.
          const [otherName, ...otherCookie] =
            fixture("session-foreign").split("=");
          await context.addCookies([
            { name: otherName, value: otherCookie.join("="), url: origin },
          ]);
          const secondSecret = generateRecoveryKey();
          const second = await encryptWorkspace(
            await importRecoveryKey(secondSecret),
            issuedWorkspace(),
            {
              workspaceId: "passkey-foreign-" + run,
              keyId: randomUUID(),
              revision: 1,
            },
          );
          const other = await context.newPage();
          await other.route("**/api/vault", (route) =>
            route.fulfill({
              json: { workspaceId: second.workspaceId, envelope: second },
            }),
          );
          await other.goto(origin + "/backups");
          await other
            .getByLabel("Recovery key", { exact: true })
            .fill(secondSecret);
          await other
            .getByLabel("Remember an encrypted key on this device", {
              exact: true,
            })
            .uncheck();
          await other
            .getByRole("button", { name: "Unlock workspace", exact: true })
            .click();
          await other.locator(".backup-reminder.due").waitFor();
          assert.equal(
            await other.locator(".backup-reminder").getAttribute("title"),
            t("No backup download recorded in this browser."),
          );
          assert.ok(
            await other.evaluate(
              (key) => !!localStorage.getItem(key),
              "freiberio-backup-download:passkey-qa-" + run + "@example.test",
            ),
          );
          await other.close();
          console.log("Account-specific history passed");
        }
        await context.close();
        continue;
      }
      if (shortcuts) {
        const snapshot = () => decryptWorkspace(key, stored);
        const conflict = async (newer: typeof backup) => {
          stored = await encryptWorkspace(key, newer, {
            ...stored,
            revision: stored.revision + 1,
          });
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        };
        if (process.env.BANK_TEST_CORE)
          await checkCore(page, locale, routeTo, snapshot);
        else if (process.env.BANK_TEST_DRAWERS)
          await checkDrawers(page, locale, narrow, failNextSave, snapshot);
        else if (process.env.BANK_TEST_SPLITS)
          await checkSplits(page, locale, narrow, snapshot, routeTo, conflict);
        else
          await checkCategorisation(
            page,
            locale,
            narrow,
            snapshot,
            failNextSave,
            conflict,
          );
        assert.deepEqual(pageErrors, []);
        await context.close();
        console.log(
          process.env.BANK_TEST_CORE
            ? "Core accounting passed"
            : process.env.BANK_TEST_LAYOUT
              ? "Bank layout passed"
              : process.env.BANK_TEST_DRAWERS
                ? "Drawer motion passed"
                : process.env.BANK_TEST_SPLITS
                  ? "Bank splits passed"
                  : process.env.BANK_TEST_INCOME
                    ? "Income and external invoices passed"
                    : process.env.BANK_TEST_VAT
                    ? "VAT periods passed " + backup.businessProfile!.vatFrequency
                    : "Bank shortcuts passed",
          locale,
          narrow ? "mobile" : "desktop",
        );
        continue;
      }
      const open = async () => {
        await button(t("Import CSV")).click();
        await page.locator('input[type="file"]').setInputFiles({
          name: "test.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(
            "Buchungstag;Text;Betrag;Währung;ID\n02.12.2026;Studio;1750,50;GBP;1\n03.12.2026;Software;-119,00;EUR;2",
          ),
        });
        const picker = page
          .locator("dialog.modal-wide")
          .getByRole("combobox", { name: t("Bank account"), exact: true });
        if (!(await picker.inputValue())) await picker.selectOption("add");
        if (await page.getByLabel(t("Account name")).count())
          await page.getByLabel(t("Account name")).fill("Business");
        await page
          .getByRole("combobox", { name: t("Description"), exact: true })
          .selectOption("1");
        await fits();
        await button(t("Review transactions")).click();
        await button(t("Import transactions")).waitFor();
        await fits();
      };
      await button(t("Import CSV")).waitFor();
      const notice = page.locator('a.tax-notice[href="/taxes/review"]');
      const navCounts = page.locator(".sidebar .nav-count");
      await page.locator(".bank-empty").waitFor();
      assert.equal(await navCounts.count(), 0);
      assert.equal(await notice.count(), 0);
      const invoiceNote = page.locator("a.invoice-check");
      await invoiceNote
        .getByText(
          t("Check VAT timing for {count} outstanding invoices.", { count: 3 }),
          { exact: false },
        )
        .waitFor();
      await invoiceNote.click();
      await page.waitForURL(origin + "/invoices#invoice-checks");
      await routeTo("/expenses");
      await invoiceNote.waitFor();
      await routeTo("/bank");
      assert.equal(
        await page.locator('nav a[href="/bank"] + a[href="/taxes"]').count(),
        1,
      );
      await open();
      await button(t("Cancel")).click();
      await button(t("Keep editing")).click();
      await button(t("Edit mapping")).click();
      assert.equal(
        await page
          .locator('input[type="file"]')
          .evaluate((el) => (el as HTMLInputElement).files?.length),
        1,
      );
      await button(t("Review transactions")).click();
      assert.equal(stored.revision, 1);
      await button(t("Import transactions")).click();
      const software = page
        .locator(".bank-row")
        .filter({ hasText: "Software" });
      const shortcut = async (row: typeof software, name: string) => {
        if (narrow) {
          const toggle = row.locator(".bank-action-toggle");
          if ((await toggle.getAttribute("aria-expanded")) === "false")
            await toggle.tap();
        } else await row.locator(".bank-line").hover();
        const target = narrow
          ? row.getByRole("menuitem").filter({ hasText: name })
          : row.getByRole("button", { name, exact: true });
        if (narrow) await target.tap();
        else await target.click();
      };
      await shortcut(software, t("Create expense"));
      await button(t("Cancel")).click();
      await page.locator("dialog.drawer").waitFor({ state: "detached" });
      assert.equal(stored.revision, 2);
      await shortcut(software, t("Create expense"));
      const categoryTrigger = (k = 0) =>
        page
          .locator(".expense-editor")
          .getByRole("button", { name: t("Expense category"), exact: true })
          .nth(k);
      const category = page.getByRole("textbox", {
        name: t("Search all categories"),
      });
      await categoryTrigger().click();
      await category.fill(t("Bank fees"));
      await category.press("ArrowDown");
      await page.keyboard.press("Enter");
      const feeVat = page.getByRole("combobox", { name: t("VAT treatment"), exact: true });
      assert.equal(await feeVat.inputValue(), "exempt");
      await page.locator(".fee-statement").waitFor();
      assert.equal(await page.locator(".fee-statement-choice").count(), 0);
      await feeVat.selectOption("standard");
      assert.equal(await page.locator(".fee-statement").count(), 0);
      await feeVat.selectOption("exempt");
      await page.locator(".fee-statement").waitFor();
      await fits();
      await page.locator(".receipt-options summary").click();
      await page.getByLabel(t("Document reference")).fill("Test-001");
      await categoryTrigger().click();
      await page.locator(".category-search input:focus").waitFor();
      await button(t("Software and online services")).click();
      for (const name of [
        "Software subscriptions",
        "Software licences",
        "AI and API usage",
        "Server hosting",
        "Domain registrations",
        "Cloud computing",
      ] as const)
        await page
          .locator(".category-results")
          .getByText(t(name), { exact: true })
          .waitFor();
      await button(t("All groups")).click();
      await category.fill("SaaS");
      await page
        .locator(".category-results")
        .getByText(t("Software subscriptions"))
        .waitFor();
      await category.press("Escape");
      await page.locator(".category-trigger:focus").waitFor();
      assert.equal(
        await page.getByLabel(t("Document reference")).inputValue(),
        "Test-001",
      );
      await categoryTrigger().click();
      await category.fill(t("Software subscriptions"));
      await category.press("ArrowDown");
      await page.keyboard.press("Enter");
      await page.locator(".category-trigger:focus").waitFor();
      await page
        .getByRole("combobox", { name: t("VAT treatment"), exact: true })
        .selectOption("standard");
      await page.getByLabel(t("Document reference")).fill("Test-001");
      await page
        .getByLabel(t("I keep the evidence elsewhere under this reference."))
        .check();
      for (const field of [
        "Supply date",
        "Invoice received",
      ] as const)
        await page.getByLabel(t(field), { exact: true }).fill("2026-12-03");
      await page
        .getByLabel(
          t("I checked the invoice, VAT entitlement and reporting period."),
        )
        .check();
      await fits();
      if (process.env.BANK_TEST_SCREENSHOTS) {
        await page.locator("dialog").evaluate((node) => (node.scrollTop = 0));
        await page.screenshot({
          path: "/tmp/freiberio-editor-" + locale + ".png",
        });
      }
      await button(t("Complete tax review")).click();
      await software
        .locator(".bank-status")
        .filter({ hasText: t("Software subscriptions") })
        .waitFor();
      const saved = await decryptWorkspace(key, stored);
      assert.equal(saved.transactions?.length, 2);
      assert.equal(saved.ledger?.expenses[0].confirmed, true);
      assert.equal(saved.ledger?.expenses[0].items[0].category, "software");
      assert.equal(saved.ledger?.matches[0].amount, 11900);
      assert.deepEqual(await navCounts.allTextContents(), ["1"]);
      await invoiceNote.waitFor();
      assert.equal(await notice.count(), 0);
      assert.equal(await page.locator(".tax-field,.tax-card,.bank-tax").count(), 0);
      await routeTo("/");
      const home = page.locator(".home-tasks");
      await home.getByText(t("Classify 1 bank transaction")).waitFor();
      assert.equal(await home.locator('a[href="/taxes/review"]').count(), 0);
      await home.getByText(t("Classify 1 bank transaction")).click();
      await page.locator(".bank-row").filter({ hasText: "Studio" }).waitFor();
      assert.equal(await page.locator(".bank-row").count(), 1);
      await routeTo("/taxes");
      const review = page.locator("#review");
      const year = page.getByRole("combobox", {
        name: t("Tax year"),
        exact: true,
      });
      const period = page.getByLabel(t("VAT period"), { exact: true });
      const taxTab = (name: "Overview" | "Tax review") =>
        page.locator(".workspace-tabs").getByRole("link", { name: t(name), exact: true });
      const outstanding = page.locator(".tax-outstanding");
      await outstanding.getByText(t("Classify 1 bank transaction")).waitFor();
      assert.equal(await outstanding.locator('a[href^="/taxes/review"]').count(), 0);
      await taxTab("Tax review").click();
      await review.getByText(t("No saved records are waiting for tax review.")).waitFor();
      assert.equal(await review.locator(".tax-review-row").count(), 0);
      await taxTab("Overview").click();
      await period.waitFor();
      assert.equal(await year.inputValue(), "2026");
      await period.selectOption("Q4");
      await page
        .getByText(t("Totals are incomplete."), { exact: false })
        .waitFor();
      const region = (name: string) =>
        page.getByRole("region", { name, exact: true });
      const income = region(t("Income tax")),
        annual = region(t("Annual VAT return")),
        advances = region(t("VAT returns"));
      await income.getByText(money(-11900)).waitFor();
      await advances.getByText(t("VAT refundable")).waitFor();
      assert.equal(await page.locator(".tax-field").count(), 0);
      await button(t("Prepare VAT return")).click();
      const kz = (field: number) =>
        page
          .locator(".tax-field")
          .getByText(t("Kz {field}", { field }), { exact: true });
      await kz(66).waitFor();
      await advances
        .getByText(t("Deductible input VAT on purchases"))
        .waitFor();
      await button(t("Prepare annual VAT return")).click();
      await kz(320).waitFor();
      await fits();
      await period.selectOption("Q1");
      await kz(66).waitFor({ state: "detached" });
      await kz(320).waitFor();
      await income.getByText(money(-11900)).waitFor();
      await period.selectOption("12");
      await kz(66).waitFor();
      await button(t("Enter total")).click();
      const declared = page.getByLabel(
        t("Declared or assessed advances (EUR)"),
      );
      await declared.fill("12,34.56");
      await annual.getByRole("alert").waitFor();
      await declared.fill("-1,234.56");
      await annual.getByText(money(-123456)).waitFor();
      await declared.fill("-1.234,56");
      await annual.getByText(money(-123456)).waitFor();
      await annual.getByText("—", { exact: true }).waitFor();
      await fits();
      await routeTo("/bank");
      await software.waitFor();
      assert.equal(saved.transactions[0].amountMinor, 175050);
      if (narrow)
        await page.locator('[aria-controls="bank-filters bank-order"]').click();
      await page
        .getByLabel(t("Filter by category"))
        .selectOption("unclassified");
      await page.waitForFunction(() => document.querySelectorAll(".bank-row").length === 1);
      await open();
      await page
        .getByText(t("All transactions are already imported."))
        .waitFor();
      assert.equal(await button(t("Import transactions")).isDisabled(), true);
      const dropIds = async () => {
        await button(t("Edit mapping")).click();
        await page
          .getByRole("combobox", { name: t("Transaction ID (optional)") })
          .selectOption("-1");
        await button(t("Review transactions")).click();
      };
      await dropIds();
      const duplicate = page.locator(".duplicate-review");
      await duplicate.getByText(t("Saved transaction")).waitFor();
      await duplicate.getByText(t("Incoming CSV row")).waitFor();
      await duplicate.locator("h3:focus").waitFor();
      assert.ok(
        await duplicate
          .locator("h3")
          .evaluate(
            (h) =>
              h.getBoundingClientRect().top >=
              h.closest("dialog")!.getBoundingClientRect().top,
          ),
      );
      assert.equal(await duplicate.getByText("Studio").count(), 2);
      assert.ok(await button(t("Import transactions")).isDisabled());
      await fits();
      if (process.env.BANK_TEST_SCREENSHOTS)
        await page.screenshot({
          path:
            "/tmp/freiberio-duplicates-" +
            locale +
            (narrow ? "-mobile" : "") +
            ".png",
        });
      await button(t("Skip as duplicate")).click();
      assert.ok(await button(t("Import transactions")).isDisabled());
      await button(t("Import as separate payment")).click();
      assert.ok(await button(t("Import transactions")).isEnabled());
      await page.locator(".bank-preview").getByText("Software").waitFor();
      await button(t("Skip as duplicate")).click();
      assert.ok(await button(t("Import transactions")).isDisabled());
      await page
        .getByText(t("All transactions are already imported."))
        .waitFor();
      await button(t("Cancel")).click();
      assert.equal(stored.revision, 3);
      await software.waitFor({ state: "hidden" });
      await button(t("Clear filters")).click();
      await software.locator(".bank-action-toggle").click();
      await software
        .getByRole("menuitem", { name: t("Edit expense") })
        .waitFor();
      await page.keyboard.press("Escape");
      await routeTo("/expenses");
      await page
        .locator(".expense-row")
        .getByText("Software", { exact: true })
        .first()
        .waitFor();
      await fits();
      if (process.env.BANK_TEST_SCREENSHOTS)
        await page.screenshot({
          path: "/tmp/freiberio-expenses-" + locale + ".png",
        });
      await invoiceNote.waitFor();
      assert.equal(await notice.count(), 0);
      await page.locator(".expense-counts").waitFor();
      await button(t("New expense")).click();
      await button(t("Add item")).click();
      await fits();
      await discard();
      assert.equal(stored.revision, 3);
      const edit = button("Software");
      await edit.click();
      const receipt = async () => {
        await page.locator('dialog input[type="file"]').setInputFiles({
          name: "Fictional.pdf",
          mimeType: "application/pdf",
          buffer: pdf,
        });
        await page
          .locator("dialog")
          .getByText("Fictional.pdf", { exact: false })
          .first()
          .waitFor();
      };
      await receipt();
      await discard();
      assert.equal(files.size, 0);
      assert.equal(stored.revision, 3);
      await edit.click();
      await receipt();
      await button(t("Save changes")).click();
      await page.locator("dialog").waitFor({ state: "hidden" });
      await page.locator(".expense-toggle").click();
      await page
        .locator(".expense-row")
        .getByText(t("Receipt uploaded"), { exact: false })
        .first()
        .waitFor();
      const withFile = (await decryptWorkspace(key, stored)).ledger!;
      assert.equal(files.size, 1);
      assert.equal(withFile.documents.length, 1);
      assert.ok(withFile.expenses[0].confirmed);
      assert.deepEqual(withFile.allocations, saved.ledger!.allocations);
      await edit.click();
      await button(t("Change payment")).click();
      await page
        .locator(".finance-linked")
        .getByRole("button", { name: t("Unlink") })
        .click();
      const unlink = page.getByRole("dialog", { name: t("Unlink bank transaction"), exact: true });
      await unlink.getByRole("radio", { name: t("Keep as paid") }).check();
      await unlink.getByRole("button", { name: t("Apply"), exact: true }).click();
      await button(t("Save changes")).click();
      await page
        .locator(".expense-row")
        .getByText(t("Matching status") + " · " + t("Unmatched"), {
          exact: true,
        })
        .waitFor();
      await button(t("Filters")).click();
      await page
        .getByLabel(t("Payment status"), { exact: true })
        .selectOption("Paid but unreconciled");
      await edit.click();
      await page
        .getByRole("button", { name: new RegExp(t("Link bank transaction")) })
        .click();
      await page
        .locator(".finance-picker")
        .getByRole("button")
        .filter({ hasText: "Software" })
        .click();
      await button(t("Save changes")).click();
      await edit.waitFor({ state: "hidden" });
      await button(t("Clear filters")).click();
      await page
        .locator(".expense-row")
        .getByText(t("Fully matched"), { exact: false })
        .waitFor();
      const relinked = (await decryptWorkspace(key, stored)).ledger!;
      assert.equal(relinked.payments.length, 1);
      assert.equal(relinked.matches.length, 1);
      assert.equal(relinked.expenses[0].confirmed, true);
      const modal = page.locator("dialog");
      const field = (name: string) => modal.getByLabel(name, { exact: true });
      const fillTotal = async (amount: string) =>
        field(
          t(
            (await modal.locator(".purchase-item").count()) === 1
              ? "Amount"
              : "Total expense",
          ) + " · EUR",
        ).fill(amount);
      const chooseCategory = async (k = 0) => {
        await categoryTrigger(k).click();
        await category.fill(t("Software subscriptions"));
        await category.press("Enter");
        await page.locator(".category-trigger:focus").waitFor();
      };
      const selectField = (name: string) =>
        modal.getByRole("combobox", { name, exact: true });
      const vat = selectField(t("VAT treatment"));
      const checked = field(
        t("I checked the invoice, VAT entitlement and reporting period."),
      );
      const external = async (reference: string) => {
        await modal.locator(".receipt-options summary").click();
        await field(t("Document reference")).fill(reference);
        await field(
          t("I keep the evidence elsewhere under this reference."),
        ).check();
      };
      const save = async (name: string) => {
        await modal.getByRole("button", { name, exact: true }).click();
        await modal.waitFor({ state: "hidden" });
      };
      const snapshot = () => decryptWorkspace(key, stored);
      const fitsEditor = async () => {
        await fits();
        assert.ok(
          await modal.evaluate((el) => {
            const footer = el
              .querySelector(".modal-footer")!
              .getBoundingClientRect();
            return (
              el.scrollWidth <= el.clientWidth + 1 &&
              footer.bottom <= window.innerHeight &&
              footer.top >= 0
            );
          }),
        );
      };
      await button(t("New expense")).click();
      await field(t("Supplier")).fill("Mix Office");
      await field(t("Expense date")).fill("2026-12-05");
      const totalInput = modal.getByRole("textbox", {
        name: t("Amount") + " · EUR",
        exact: true,
      });
      await totalInput.fill("1,234.56");
      await totalInput.blur();
      assert.equal(
        (await totalInput.inputValue()).replace(",", "."),
        "1234.56",
      );
      await totalInput.fill("-1.234,56");
      assert.equal(await totalInput.getAttribute("aria-invalid"), "true");
      assert.ok(
        await totalInput.evaluate(
          (el) => !(el as HTMLInputElement).checkValidity(),
        ),
      );
      await totalInput.fill("1.234,56");
      await totalInput.blur();
      assert.equal(
        (await totalInput.inputValue()).replace(",", "."),
        "1234.56",
      );
      await fillTotal("46.41");
      await chooseCategory();
      await vat.selectOption("standard");
      const amount = field(t("Amount") + " · EUR");
      const basis = selectField(t("Amount basis"));
      await amount.fill("90,25.00");
      await basis.selectOption("net");
      assert.equal(await amount.inputValue(), "90,25.00");
      assert.equal(await amount.getAttribute("aria-invalid"), "true");
      await basis.selectOption("gross");
      await fillTotal("46.41");
      for (let n = 0; n < 3; n++) {
        await basis.selectOption("net");
        assert.equal((await amount.inputValue()).replace(",", "."), "39.00");
        await basis.selectOption("gross");
        assert.equal((await amount.inputValue()).replace(",", "."), "46.41");
      }
      // Some gross amounts cannot be recreated from a rounded net value.
      await fillTotal("0.03");
      await basis.selectOption("net");
      await basis.selectOption("gross");
      assert.equal((await amount.inputValue()).replace(",", "."), "0.03");
      await basis.selectOption("net");
      await amount.fill("39");
      await basis.selectOption("gross");
      assert.equal((await amount.inputValue()).replace(",", "."), "46.41");
      await field(t("Professional use") + " %").fill("50");
      await button(t("Add item")).click();
      await fillTotal("57.11");
      await chooseCategory(1);
      await vat.nth(1).selectOption("reduced");
      await amount.nth(1).fill("10.70");
      await button(t("Add payment")).click();
      await checked.check();
      assert.equal(await button(t("Complete tax review")).count(), 0);
      await modal.locator(".expense-upload").evaluate(
        (el, bytes) => {
          const dt = new DataTransfer();
          dt.items.add(
            new File(["<invoice>Test receipt XML</invoice>"], "test-mix.xml", {
              type: "application/xml",
            }),
          );
          dt.items.add(
            new File([new Uint8Array(bytes)], "mix.png", { type: "image/png" }),
          );
          el.dispatchEvent(
            new DragEvent("drop", {
              dataTransfer: dt,
              bubbles: true,
              cancelable: true,
            }),
          );
        },
        [...png],
      );
      await modal.getByText("test-mix.xml").waitFor();
      await modal.locator(".receipt-file summary").first().click();
      await button(t("Local preview")).first().click();
      await modal
        .locator("pre")
        .getByText("Test receipt XML", { exact: false })
        .waitFor();
      await fitsEditor();
      await save(t("Complete tax review"));
      const mix = button("Mix Office");
      await mix.click();
      await modal.locator(".receipt-file summary").last().click();
      await button(t("Local preview")).last().click();
      await modal.locator("img.receipt-preview").waitFor();
      await field(t("Professional use") + " %")
        .first()
        .fill("60");
      await modal.locator(".preview-note.posting-warning").waitFor();
      await save(t("Save for review"));
      const getMix = async () =>
        (await snapshot()).ledger!.expenses.find(
          (e) => e.supplier === "Mix Office",
        )!;
      assert.equal((await getMix()).confirmed, false);
      await mix.click();
      await checked.check();
      await save(t("Complete tax review"));
      assert.equal((await getMix()).confirmed, true);
      assert.equal((await getMix()).documents.length, 2);
      await routeTo("/bank");
      await button(t("Import CSV")).click();
      await modal.locator('input[type="file"]').setInputFiles({
        name: "test2.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          [
            "Buchungstag;Text;Betrag;Währung;ID",
            "05.12.2026;Mix Office;-57,11;EUR;3",
            "06.12.2026;Split;-95,20;EUR;4",
            "07.12.2026;Half A;-9,99;EUR;5",
            "08.12.2026;Half B;-9,99;EUR;6",
            "12.12.2026;Example FX incoming A;1154,20;EUR;7",
            "13.12.2026;Example FX incoming B;1154,20;EUR;8",
            "15.12.2026;Domestic;1000,00;EUR;9",
            "16.12.2025;Prior year;111,00;EUR;10",
          ].join("\n"),
        ),
      });
      if (await page.getByLabel(t("Account name")).count())
        await page.getByLabel(t("Account name")).fill("Business");
      await selectField(t("Description")).selectOption("1");
      await button(t("Review transactions")).click();
      await save(t("Import transactions"));
      const bankRow = (desc: string) =>
        page.locator(".bank-row").filter({ hasText: desc });

      await shortcut(bankRow("Mix Office"), t("Link to an existing expense"));
      await modal
        .getByText(
          t("Link an existing payment without recording a second payment."),
        )
        .waitFor();
      await modal
        .getByRole("button", {
          name: new RegExp(t("Link to recorded payment")),
        })
        .click();
      await save(t("Save changes"));
      const paidMix = (await snapshot()).ledger!;
      assert.equal(paidMix.payments.length, 2);
      assert.equal(paidMix.matches.length, 2);
      const mixRow = bankRow("Mix Office");
      await mixRow.locator(".bank-party").click();
      for (const doc of await mixRow.locator(".receipt-file summary").all())
        await doc.click();
      const evidence = mixRow.locator(".bank-share .finance-info");
      assert.equal(
        await evidence.getByRole("button", { name: t("Download") }).count(),
        2,
      );
      assert.equal(
        await evidence
          .getByRole("button", { name: t("Unlink"), exact: true })
          .count(),
        0,
      );
      await evidence
        .getByRole("button", { name: t("Local preview") })
        .last()
        .click();
      await mixRow.locator(".receipt-preview").waitFor();
      await fits();
      await mixRow.locator(".bank-party").click();
      await shortcut(bankRow("Split"), t("Create expense"));
      await fillTotal("71.40");
      await modal
        .locator(".split-balance")
        .getByText(locale === "de" ? "23,80 €" : "€23.80")
        .waitFor();
      assert.equal(
        await modal
          .getByText(t("Outstanding expense balance") + " · " + money(0))
          .count(),
        0,
      );
      await fitsEditor();
      await button(t("Save for review")).click();
      await modal
        .getByRole("button", { name: t("Add another expense"), exact: true })
        .click();
      await fillTotal("20");
      await field(t("Supplier")).fill("Split B");
      await vat.selectOption("reverse");
      await selectField(t("Reverse charge treatment")).selectOption("outside");
      await modal
        .getByText(t("Reverse charge VAT"), { exact: false })
        .first()
        .waitFor();
      await vat.selectOption("pending");
      await button(t("Save for review")).click();
      await save(t("Mark the remainder as personal"));
      await button(t("Undo")).click();
      await bankRow("Split")
        .locator(".bank-status")
        .getByText(
          t("{amount} left to classify", {
            amount: locale === "de" ? "3,80 €" : "€3.80",
          }),
        )
        .waitFor();
      await shortcut(bankRow("Split"), t("Mark the remainder as personal"));
      await bankRow("Split").getByText(t("Business and personal")).waitFor();
      assert.equal((await snapshot()).ledger!.classifications[0].amount, 380);
      await shortcut(bankRow("Half A"), t("Create expense"));
      await fillTotal("19.98");
      await chooseCategory();
      await vat.selectOption("standard");
      await external("Half");
      await field(
        t("Use the expense date for supply, invoice receipt and VAT reporting"),
      ).check();
      assert.equal(
        await field(t("Invoice received")).inputValue(),
        "2026-12-07",
      );
      await checked.check();
      await save(t("Complete tax review"));
      const totals = async () => summary(finance(await snapshot()), "");
      const halfAmounts = async () =>
        (await totals()).fields
          .filter((x) => x.form === "EÜR")
          .flatMap((x) =>
            x.contributions
              .filter((c) => c.label.startsWith("Half A"))
              .map((c) => c.amount),
          );
      assert.deepEqual(
        (await halfAmounts()).sort((a, b) => a - b),
        [159, 840],
      );
      await shortcut(bankRow("Half B"), t("Link to an existing expense"));
      await modal
        .locator(".finance-picker > div")
        .filter({ hasText: "Half A" })
        .getByRole("button")
        .click();
      await save(t("Complete tax review"));
      assert.deepEqual(
        (await halfAmounts()).sort((a, b) => a - b),
        [159, 160, 839, 840],
      );
      await shortcut(bankRow("Domestic"), t("Match invoice"));
      const invoice = selectField(t("Issued invoice"));
      await invoice.selectOption(backup.invoices[2].id);
      assert.equal(await modal.getByLabel(t("Conversion date")).count(), 0);
      assert.equal(await field(t("Rate source")).count(), 0);
      await field(t("Fees and adjustments")).check();
      await field(t("Fee")).waitFor();
      await field(t("Fees and adjustments")).uncheck();
      await save(t("Match invoice"));
      for (const [index, unit] of ["GBP", "EUR"].entries()) {
        const desc = "Example FX incoming " + (index ? "B" : "A");
        await shortcut(bankRow(desc), t("Match invoice"));
        await invoice.selectOption(backup.invoices[index].id);
        await field(t("Payment date") + " · GBP").fill("2026-12-05");
        await selectField(t("Conversion fee")).selectOption("known");
        await selectField(t("Fee currency")).selectOption(unit);
        await field(t("Fee amount")).fill(index ? "5.80" : "5");
        await modal.getByText(t("Calculated rate"), { exact: true }).waitFor();
        await modal.getByText(t("Advanced conversion settings"), { exact: true }).click();
        await field(t("Conversion date")).fill("2026-12-10");
        if (index) {
          await field(t("Enter the bank’s exchange rate manually")).check();
          await field(t("Rate source")).fill("Example FX receipt " + unit);
          await field(t("Exchange rate") + " · EUR/GBP").fill("1.16");
        }
        await fits();
        await modal
          .getByRole("button", { name: t("Match invoice"), exact: true })
          .click();
        assert.equal(await modal.getByRole("combobox", { name: t("VAT reporting period"), exact: true }).inputValue(), "2026-Q4");
        const receipt = (await snapshot()).ledger!.conversions.find((c) => c.feeCurrency === unit && c.fee)!;
        assert.equal(receipt.rate, "1.16");
        assert.equal(receipt.rateMethod, index ? "manual" : "calculated");
        if (index) assert.equal(receipt.source, "Example FX receipt " + unit);
        const earn = modal
          .locator("details")
          .filter({ hasText: t("EÜR valuation") });
        const tax = modal
          .locator("details")
          .filter({ hasText: t("VAT valuation") });
        await tax.getByText(t("Suggested using the BMF monthly rate · {month}", {
          month: locale === "de" ? "Dezember 2026" : "December 2026",
        })).waitFor();
        assert.equal(await tax.getAttribute("open"), null);
        assert.equal(await earn.getAttribute("open"), "");
        const fxBreakdown = modal.locator(".conversion-breakdown");
        const receiptRate = earn.getByLabel(t("Exchange rate"), { exact: true });
        await fxBreakdown.getByText(t("Converted amount before fees")).waitFor();
        await earn.locator(".rate-equation-line").getByText("1 EUR =").waitFor();
        await earn.getByRole("button", { name: t("Swap currencies") }).click();
        await earn.locator(".rate-equation-line").getByText("1 GBP =").waitFor();
        await receiptRate.fill("1.15");
        const gain = fxBreakdown.locator(".finance-total").filter({ hasText: t("Exchange gain") });
        await gain.getByText("+ " + money(1000)).waitFor();
        await receiptRate.fill("1.17");
        const loss = fxBreakdown.locator(".finance-total").filter({ hasText: t("Exchange loss") });
        await loss.getByText("− " + money(1000)).waitFor();
        await earn.getByLabel(t("Rate source"), { exact: true }).fill("Fictional 5 Dec");
        const checkDifference = modal.getByText(t("Check the exchange gain or loss in the breakdown too."));
        await checkDifference.waitFor();
        await receiptRate.fill("1.16");
        assert.equal(await gain.count(), 0);
        assert.equal(await loss.count(), 0);
        assert.equal(await checkDifference.count(), 0);
        await modal.getByText(t("The client paid {paid}. Your bank shows {received}. Check the VAT period and both valuations above.", { paid: formatRate(100000, "GBP", locale), received: money(115420) })).waitFor();
        assert.equal(await button(t("Complete tax review")).count(), 0);
        await modal.locator('input[type="checkbox"]').check();
        await fits();
        await save(t("Complete tax review"));
        await shortcut(bankRow(desc), t("Review for tax"));
        await modal
          .getByRole("button", { name: t("Review fee") })
          .click();
        assert.equal(await vat.inputValue(), "exempt");
        const kept = modal.getByLabel(t("I’ve kept a statement showing this fee"));
        await kept.waitFor();
        assert.equal(await kept.isChecked(), false);
        await kept.check();
        await fits();
        await save(t("Complete tax review"));
        await bankRow(desc).locator(".bank-party").click();
        await bankRow(desc)
          .locator(".bank-expanded")
          .getByText(t("Confirmed"), { exact: false })
          .waitFor();
      }
      const result = await totals();
      assert.equal(result.fields.find((f) => f.field === 103)?.amount, 232000);
      assert.equal(result.fields.find((f) => f.field === 45)?.amount, 250000);
      assert.equal(result.fields.find((f) => f.field === 183)?.amount, 1160);
      assert.deepEqual((await snapshot()).invoices, backup.invoices);
      await routeTo("/");
      const n = result.toClassify.length;
      const m = result.pending.length;
      assert.ok(n > 0 && m > 0);
      await home.getByText(t(n === 1 ? "Classify 1 bank transaction" : "Classify {count} bank transactions", { count: n })).waitFor();
      await home.getByText(t(m === 1 ? "Review 1 record for tax" : "Review {count} records for tax", { count: m })).click();
      await review.waitFor();
      assert.equal(await year.inputValue(), "all");
      assert.equal(await review.locator(".tax-review-row").count(), m);
      await taxTab("Overview").click();
      await outstanding.locator('a[href^="/taxes/review"]').waitFor();
      await year.selectOption("2025");
      await page.locator(".tax-card").first().waitFor({ state: "detached" });
      await outstanding.locator('a[href="/bank?category=unfinished&year=2025"]').click();
      await page.locator(".bank-row").filter({ hasText: "Prior year" }).waitFor();
      assert.equal(await page.locator(".bank-row").count(), 1);
      await routeTo("/taxes");
      await year.selectOption("2025");
      await taxTab("Tax review").click();
      await review.waitFor();
      assert.equal(await year.inputValue(), "2025");
      assert.equal(await review.locator(".tax-review-row").count(), 0);
      await year.selectOption("2026");
      await taxTab("Overview").click();
      await period.selectOption("Q4");
      await income.locator(".tax-arithmetic summary").click();
      await income.getByText(money(232000)).waitFor();
      assert.equal(await review.getByText("Prior year").count(), 0);
      await fits();
      if (process.env.BANK_TEST_SCREENSHOTS)
        await page.screenshot({
          path:
            "/tmp/freiberio-taxes-" +
            locale +
            (narrow ? "-mobile" : "") +
            ".png",
          fullPage: true,
        });
      await button(t("Prepare EÜR")).click();
      const sales = page
        .locator(".tax-field")
        .filter({ hasText: t("Kz {field}", { field: 103 }) });
      await sales.locator("summary").click();
      await sales.locator("button").first().click();
      const readOnlyRevision = stored.revision;
      await button(t("Done")).click();
      await modal.waitFor({ state: "hidden" });
      assert.equal(stored.revision, readOnlyRevision);
      await taxTab("Tax review").click();
      await review.waitFor();
      for (const group of await review.locator(".review-group").all())
        if (!(await group.evaluate((el) => (el as HTMLDetailsElement).open)))
          await group.locator("summary").click();
      await review
        .getByText(t("Upload a receipt or confirm an external reference."))
        .first()
        .waitFor();
      await page
        .locator(".tax-review-row")
        .filter({ hasText: "Split B" })
        .click();
      await field(t("Supplier")).waitFor();
      await button(t("Cancel")).click();
      await fits();
      const unconfirmed = review
        .locator(".tax-review-row")
        .filter({ hasText: backup.invoices[2].issued!.number });
      await unconfirmed.click();
      assert.equal(await modal.getByRole("combobox", { name: t("VAT reporting period"), exact: true }).inputValue(), "2026-Q4");
      await save(t("Complete tax review"));
      await unconfirmed.waitFor({ state: "hidden" });
      await taxTab("Overview").click();
      await income.locator(".tax-arithmetic summary").click();
      await income.locator(".tax-figures").getByText(money(332000)).waitFor();
      assert.equal(await period.inputValue(), "Q4");
      await taxTab("Tax review").click();
      await review.waitFor();
      for (const group of await review.locator(".review-group").all())
        if (!(await group.evaluate((el) => (el as HTMLDetailsElement).open)))
          await group.locator("summary").click();
      assert.deepEqual((await snapshot()).invoices, backup.invoices);
      assert.equal((await totals()).pending.length, result.pending.length - 1);
      // Resolve an expense from the review list, then over-allocate its
      // existing share without changing the amount of the payment.
      const splitReview = review
        .locator(".tax-review-row")
        .filter({ hasText: t("Edit expense") })
        .filter({ hasText: "Split" })
        .first();
      await splitReview.click();
      assert.equal(await field(t("Supplier")).inputValue(), "Split");
      await chooseCategory();
      await vat.selectOption("standard");
      await external("Split-A");
      await field(
        t("Use the expense date for supply, invoice receipt and VAT reporting"),
      ).check();
      await checked.check();
      await save(t("Complete tax review"));
      await routeTo("/expenses");
      await button("Split").click();
      await modal.locator(".expense-payments[open]").waitFor();
      const allocation = field(t("Allocated") + " · EUR");
      const previousRevision = stored.revision;
      assert.ok(await button(t("Done")).isEnabled());
      await allocation.fill("71.41");
      await modal
        .getByText(
          t(
            "Maximum for this row is {maximum}. Reduce the amount by {excess}.",
            { maximum: money(7140), excess: money(1) },
          ),
        )
        .waitFor();
      assert.ok(await button(t("Save changes")).isDisabled());
      assert.equal(await button(t("Complete tax review")).count(), 0);
      await button(t("Check allocations")).click();
      await fitsEditor();
      await allocation.fill("71,40");
      await button(t("Done")).click();
      await modal.waitFor({ state: "hidden" });
      assert.equal(stored.revision, previousRevision);
      await button("Split B").click();
      await chooseCategory();
      await vat.selectOption("reverse");
      await selectField(t("Reverse charge treatment")).selectOption("eu");
      await external("Split-B");
      await field(
        t("Use the expense date for supply, invoice receipt and VAT reporting"),
      ).check();
      await checked.check();
      await save(t("Complete tax review"));
      await routeTo("/taxes");
      await period.selectOption("Q4");
      await advances.locator(".tax-arithmetic summary").click();
      await advances
        .locator(".tax-figures")
        .getByText(t("Reverse charge VAT"))
        .waitFor();
      await advances.locator(".tax-figures").getByText(money(380)).waitFor();
      await fits();
      // Save a mixed decision and verify only the explicitly separate purchase
      // was added, with no change to any saved transaction or link.
      await routeTo("/bank");
      const original = await snapshot();
      const originalTotals = (await totals()).fields;
      await open();
      await dropIds();
      await button(t("Skip as duplicate")).click();
      await button(t("Import as separate payment")).click();
      await save(t("Import transactions"));
      const afterImport = await snapshot();
      const importedRows = afterImport.transactions!;
      assert.deepEqual(importedRows.slice(0, -1), original.transactions);
      assert.equal(importedRows.at(-1)?.description, "Software");
      assert.equal(importedRows.at(-1)?.externalId, "");
      assert.deepEqual(afterImport.ledger!.matches, original.ledger!.matches);
      assert.deepEqual((await totals()).fields, originalTotals);
      // Replace only the isolated, intercepted in-memory vault. Compare actual
      // authenticated bytes and logical links after fresh object IDs are assigned.
      await routeTo("/backups");
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        button(t("Download encrypted backup")).click(),
      ]);
      const path = await download.path();
      const bytes = await readFile(path);
      assert.doesNotMatch(
        bytes.toString(),
        /Fictional\.pdf|test-mix\.xml|Test-001|Example FX receipt|Mix Office/,
      );
      const before = (await snapshot()).ledger!;
      const revision = stored.revision;
      await page.locator(".backup-section summary").last().click();
      await page
        .locator('.workspace-backups input[type="file"]')
        .setInputFiles(path);
      await page.locator(".backup-preview").waitFor();
      await page
        .getByLabel(t("I have saved the fresh backup of my current workspace."))
        .check();
      await page
        .getByLabel(
          t("Replace all current business data with the selected backup."),
        )
        .check();
      await button(t("Restore and replace workspace")).click();
      await page.waitForURL(origin + "/");
      assert.equal(stored.revision, revision + 1);
      const restored = await snapshot();
      assert.deepEqual(restored.invoices, backup.invoices);
      assert.deepEqual(restored.ledger!.expenses, before.expenses);
      assert.equal(restored.ledger!.documents.length, 3);
      for (const doc of restored.ledger!.documents) {
        assert.ok(
          before.documents.some(
            (d) => d.id === doc.id && d.objectId !== doc.objectId,
          ),
        );
        const original =
          doc.type === "pdf" ? pdf : doc.type === "xml" ? xml : png;
        const actual = await openFile(
          key,
          stored,
          doc,
          new Uint8Array(files.get(doc.objectId)!),
        );
        assert.deepEqual(Buffer.from(actual), original);
      }
      assert.deepEqual(pageErrors, []);
      await context.close();
      console.log(
        "Bank flow passed",
        locale,
        narrow ? "mobile dark" : "desktop light",
      );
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
