/**
 * @file Run the invoice editor and review flow in both interface languages. Use
 * isolated host browser contexts with a fictional local account and an in-memory
 * encrypted vault. See docs/testing.md.
 */

import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { PDFDocument } from "pdf-lib";
import { chromium, type Page } from "playwright-core";
import { switchLanguage } from "./language-browser";
import { checkInvoiceSending, openInvoiceEmail } from "./invoice-email-browser";
import { goToSection } from "./workspace-navigation";
import { exampleBackup } from "../fixtures/workspace-backup";
import { issuedWorkspace } from "../fixtures/issued-workspace";
import { vaultObjects } from "../fixtures/vault-objects";
import { formatRate } from "../../src/lib/billing";
import { translator, type Locale } from "../../src/lib/i18n";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";
import { openFile } from "../../src/lib/vault/receipts";
import {
  generateRecoveryKey,
  importRecoveryKey,
  encryptWorkspace,
  decryptWorkspace,
} from "../../src/lib/vault/crypto";

/**
 * Capture the silent repricing documented in docs/codebase-review.md. Update
 * this check when users can review the difference before saving.
 */
async function checkRestoredDraft(
  page: Page,
  locale: Locale,
  snapshot: () => Promise<WorkspaceBackup>,
) {
  const t = translator(locale);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const before = await snapshot();
  const draft = before.invoices[0];
  await goToSection(page, "/invoices");
  await page.locator(".invoice-list-row").waitFor();
  assert.equal(await button(t("Mark as sent")).count(), 0);
  assert.equal(await page.getByText(t("Prepare email"), { exact: true }).count(), 0);
  await page
    .locator(".invoice-list-total")
    .getByText(formatRate(7142, "GBP", locale))
    .waitFor();
  await page
    .getByRole("link", { name: t("Open draft {name}", { name: draft.clientName }) })
    .click();
  await page
    .locator(".invoice-summary")
    .getByText(formatRate(7144, "GBP", locale))
    .waitFor();
  assert.ok(await button(t("Save draft")).isDisabled());

  await button(t("Review & issue")).click();
  await page
    .locator(".invoice-approval")
    .getByText(t("Check the invoice amounts and VAT treatment."))
    .waitFor();
  assert.ok(await button(t("Issue invoice")).isDisabled());
  await button(t("Back to draft")).click();
  assert.deepEqual((await snapshot()).invoices[0], draft);

  await page
    .getByRole("textbox", { name: t("Notes (optional)"), exact: true })
    .fill("Changed only the notes");
  await button(t("Save draft")).click();
  await page.getByText(t("Draft saved. Linked time remains Billable.")).waitFor();
  const after = await snapshot();
  assert.equal(after.invoices[0].totalMinor, 7144);
  assert.equal(after.invoices[0].notes, "Changed only the notes");
  assert.deepEqual(
    after.businessProfile!.numbering,
    before.businessProfile!.numbering,
  );
  assert.deepEqual(after.entries, before.entries);

  // An edited draft previews the new price while the saved version keeps
  // its price and reservation until Save draft or Confirm issue.
  const rate = page.getByLabel(t("Line {number} rate", { number: 1 }), { exact: true });
  const originalRate = await rate.inputValue();
  await rate.fill("75");
  await button(t("Review & issue")).click();
  await page
    .locator(".invoice-review-details")
    .getByText(formatRate(8927, "GBP", locale), { exact: true })
    .first()
    .waitFor();
  await button(t("Back to draft")).click();
  assert.equal(await rate.inputValue(), "75");
  assert.deepEqual((await snapshot()).invoices, after.invoices);
  await rate.fill(originalRate);

  // Release the same time entry for the ordinary staging and issue checks.
  await button(t("Delete draft")).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: t("Delete draft") })
    .click();
  await page.waitForURL("**/invoices");
}

async function unlock(page: Page, locale: Locale, secret: string) {
  const t = translator(locale);
  await page.getByLabel(t("Recovery key"), { exact: true }).fill(secret);
  await page
    .getByLabel(t("Remember an encrypted key on this device"), { exact: true })
    .uncheck();
  await page.getByRole("button", { name: t("Unlock workspace"), exact: true }).click();
}

/** A missing or damaged file must leave the edited draft available for retry. */
async function checkEmailFromList(
  page: Page,
  locale: Locale,
  number: string,
  original: Buffer,
  files: ReturnType<typeof vaultObjects>["files"],
  objectId: string,
) {
  const t = translator(locale);
  const ciphertext = files.get(objectId)!;
  files.delete(objectId);
  await page.getByRole("button", { name: t("PDF"), exact: true }).click();
  await page.getByText(t("Private file storage is unavailable.")).waitFor();
  const email = await openInvoiceEmail(page, locale, number);
  assert.equal(await email.recipient.inputValue(), "client@example.test");
  await email.recipient.fill("accounts@example.test");
  await email.subject.fill("Fictional · März " + number);
  await email.message.fill("Guten Tag,\n\nIhr Beleg für März.");
  const alert = email.dialog.getByRole("alert");
  await email.submit.click();
  await alert.getByText(t("Private file storage is unavailable.")).waitFor();
  const damaged = ciphertext.slice();
  damaged[0] ^= 1;
  files.set(objectId, damaged);
  await email.submit.click();
  await alert.getByText(t("Could not attach the original PDF.")).waitFor();
  files.set(objectId, ciphertext);
  assert.equal(await email.recipient.inputValue(), "accounts@example.test");
  assert.equal(await email.subject.inputValue(), "Fictional · März " + number);
  assert.equal(await email.message.inputValue(), "Guten Tag,\n\nIhr Beleg für März.");
  await email.dialog.getByLabel(t("Ask for confirmation of receipt by reply")).check();
  await email.checkDownload(original);
}

/** Issue, PDF downloads and email preparation leave delivery unrecorded. */
async function checkSendFromList(
  page: Page,
  locale: Locale,
  secret: string,
  snapshot: () => Promise<WorkspaceBackup>,
) {
  const t = translator(locale);
  const saved = await snapshot();
  const doc = saved.invoices[0].issued!;
  assert.equal(saved.invoiceDeliveries, undefined);
  const row = page.locator(".invoice-list-row");
  const dialog = page.getByRole("dialog");
  const open = row.getByRole("button", { name: t("Mark as sent") });
  const filter = page.getByLabel(t("Invoice status"));
  await filter.selectOption("unrecorded");
  await row.getByText(t("No send recorded")).waitFor();
  await open.click();
  const date = dialog.getByLabel(t("Sent on"));
  assert.equal(await date.getAttribute("min"), doc.date);
  assert.equal(await date.inputValue(), doc.date);
  await date.fill("2025-01-01");
  await dialog.getByRole("button", { name: t("Mark as sent") }).click();
  assert.ok(await date.evaluate((input) => !(input as HTMLInputElement).validity.valid));
  await dialog.getByRole("button", { name: t("Cancel"), exact: true }).click();
  assert.deepEqual(await snapshot(), saved);
  await open.click();
  await dialog.getByRole("button", { name: t("Mark as sent") }).click();
  await page.getByText(t("No matching invoices")).waitFor();
  await filter.selectOption("sent");
  await row.getByText(t("Sent manually"), { exact: false }).waitFor();
  const { invoiceDeliveries, ...unchanged } = await snapshot();
  assert.deepEqual(unchanged, saved);
  assert.equal(invoiceDeliveries!.length, 1);
  assert.equal(invoiceDeliveries![0].recipient, undefined);

  await page.reload();
  await unlock(page, locale, secret);
  await row.getByText(t("Sent manually"), { exact: false }).waitFor();
  await row.getByText(t("Issued"), { exact: true }).waitFor();
}

/** Corrections and clearing affect the manual mark alone, even on a narrow screen. */
async function checkSendCorrection(page: Page, locale: Locale) {
  const t = translator(locale);
  const dialog = page.getByRole("dialog");
  const delivery = page.locator(".invoice-send");
  const edit = delivery.getByRole("button", { name: t("Edit send record") });
  await edit.click();
  const recipient = dialog.getByLabel(t("Recipient (optional)"));
  const name = "fictional@example.test";
  await recipient.fill(name);
  const reply = dialog.getByLabel(t("Reply received on"));
  assert.equal(await reply.count(), 0);
  await dialog.getByLabel(t("I received a reply confirming receipt")).check();
  const received = await reply.inputValue();
  const clear = dialog.getByLabel(t("Marked as sent by mistake"));
  await clear.check();
  assert.equal(await recipient.count(), 0);
  assert.equal(await reply.count(), 0);
  await clear.uncheck();
  assert.equal(await recipient.inputValue(), name);
  assert.equal(await reply.inputValue(), received);
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await dialog.getByRole("button", { name: t("Save changes") }).click();
  await delivery.getByRole("status").filter({ hasText: name }).waitFor();
  await delivery.getByRole("status").getByText(t("Acknowledged by reply"), { exact: false }).waitFor();
  await edit.click();
  await clear.check();
  await dialog.getByRole("button", { name: t("Clear sent status") }).click();
  await delivery.getByText(t("No send recorded")).waitFor();
  await delivery.getByText(t("Send history")).click();
  await delivery.getByText(t("Sent status cleared")).waitFor();
  await delivery.getByText(name, { exact: false }).waitFor();
}

/** Marking the last result on page two must return the user to the remaining rows. */
async function checkSendPagination(page: Page, locale: Locale) {
  const t = translator(locale);
  await goToSection(page, "/invoices");
  await page.getByLabel(t("Invoice status")).selectOption("unrecorded");
  const rows = page.locator(".invoice-list-row");
  await rows.nth(24).waitFor();
  // These historical invoices predate original PDF storage.
  assert.equal(await rows.getByText(t("Prepare email"), { exact: true }).count(), 0);
  await page.getByRole("button", { name: t("Next"), exact: true }).click();
  await rows.nth(1).waitFor({ state: "hidden" });
  await rows.getByRole("button", { name: t("Mark as sent") }).click();
  await page.getByRole("dialog").getByRole("button", { name: t("Mark as sent") }).click();
  await rows.nth(24).waitFor();
  assert.equal(await page.getByRole("button", { name: t("Previous"), exact: true }).count(), 0);
}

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
      backup.invoices[0].lines[0].unitRateMinor = 6001;
      const secret = generateRecoveryKey();
      const key = await importRecoveryKey(secret);
      let stored = await encryptWorkspace(key, backup, {
        workspaceId: `passkey-qa-${run}`,
        keyId: randomUUID(),
        revision: 1,
      });
      const objects = vaultObjects();
      const commits: string[] = [];
      let delayFile: Promise<void> | undefined;
      await context.route("**/api/vault/objects*", async (route) => {
        if (delayFile) await delayFile;
        const request = route.request();
        const bytes = request.postDataBuffer();
        if (request.method() === "POST")
          assert.equal(request.headers()["x-vault-key"], stored.keyId);
        const response = objects.request(request.url(), {
          method: request.method(),
          headers: request.headers(),
          body: bytes ? new Uint8Array(bytes) : null,
        });
        await route.fulfill({
          status: response.status,
          contentType: response.headers.get("content-type") ?? "application/octet-stream",
          body: Buffer.from(await response.arrayBuffer()),
        });
      });
      await context.route("**/api/vault", async (route) => {
        if (route.request().method() === "PUT") {
          const body = route.request().postDataJSON();
          assert.equal(body.expectedRevision, stored.revision);
          assert.doesNotMatch(JSON.stringify(body), /TEST-|Ready to issue|invoicePdfs|\.pdf/);
          if (body.commit) commits.push(...body.commit);
          stored = body.envelope;
          await route.fulfill({ json: { ok: true } });
        } else
          await route.fulfill({
            json: { workspaceId: stored.workspaceId, envelope: stored },
          });
      });
      const page = await context.newPage();
      const emails: string[] = [];
      page.on("download", (file) => {
        const name = file.suggestedFilename();
        if (name.endsWith(".eml")) emails.push(name);
      });
      page.setDefaultTimeout(15000);
      page.on("pageerror", (err) => console.error(err.message));
      await page.goto(origin + "/business-profile/billing");
      await unlock(page, "en", secret);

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
      await checkRestoredDraft(page, locale, () => decryptWorkspace(key, stored));

      await goToSection(page, "/tracker");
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
      const beforeReview = stored.revision;
      const notes = page.getByRole("textbox", { name: t("Notes (optional)"), exact: true });
      await notes.fill("Preview without saving");
      await button(t("Review & issue")).click();
      await button(t("Back to draft")).click();
      assert.equal(await notes.inputValue(), "Preview without saving");
      assert.ok(await button(t("Save draft")).isEnabled());
      await notes.fill("Ready to issue");
      await button(t("Review & issue")).click();
      const download = async (label: string) => {
        const result = page.waitForEvent("download");
        await page
          .getByRole("link", { name: label, exact: true })
          .first()
          .click();
        const file = await result;
        assert.equal(await file.failure(), null);
        return file;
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
      assert.equal(await page.getByText(t("Prepare email"), { exact: true }).count(), 0);
      assert.equal(
        (await download(t("Download draft PDF"))).suggestedFilename(),
        translator(language)("Draft") + ".pdf",
      );
      assert.equal(stored.revision, beforeReview);
      assert.equal(objects.files.size, 0);
      assert.ok(page.url().endsWith("/invoices/new"));
      await page.locator(".invoice-card input[type=checkbox]").check();
      await button(t("Issue invoice")).click();
      await button(t("Confirm issue")).click();
      await page.waitForURL(/invoices\/(?!new)[a-z0-9-]+$/);
      await page
        .getByText(
          t(
            "Issued invoices are read-only. Linked time is billed.",
          ),
        )
        .waitFor();
      const saved = await decryptWorkspace(key, stored);
      assert.equal(stored.revision, beforeReview + 1);
      assert.equal(saved.invoices.length, 1);
      assert.equal(saved.invoices[0].notes, "Ready to issue");
      const doc = saved.invoices[0].issued!;
      assert.match(doc.number, /^TEST-\d{4}-0047$/);
      assert.ok(doc.seller.logo?.startsWith("data:image/jpeg;base64,"));
      assert.equal(saved.businessProfile!.numbering!.next, 48);
      assert.equal(doc.language, language);
      assert.equal(saved.entries[0].status, "BILLED");
      assert.equal(saved.invoicePdfs?.length, 1);
      const { file, number, invoiceId } = saved.invoicePdfs[0];
      assert.equal(invoiceId, saved.invoices[0].id);
      assert.equal(number, doc.number);
      assert.deepEqual(commits, [file.objectId]);
      const ciphertext = objects.files.get(file.objectId)!;
      assert.equal(ciphertext.length, file.size + 16);
      assert.ok(!Buffer.from(ciphertext).includes("%PDF-"));
      const original = Buffer.from(await openFile(key, stored, file, ciphertext));
      assert.equal((await PDFDocument.load(original)).getTitle(), doc.labels.title + " · " + number);
      await checkLayout();
      const detail = await download(t("Download PDF"));
      assert.equal(detail.suggestedFilename(), doc.number + ".pdf");
      assert.ok(original.equals(await readFile(await detail.path())));
      const email = await openInvoiceEmail(page, locale, number);
      assert.equal(await email.recipient.inputValue(), saved.clients[0].email);
      assert.equal(await email.subject.inputValue(), doc.labels.title + " " + number);
      assert.equal(await email.message.getAttribute("lang"), language);
      assert.ok((await email.message.inputValue()).startsWith(language === "de" ? "Guten Tag," : "Hello,"));
      await email.recipient.fill("discard@example.test");

      // Dismissing a draft while its original is in flight must cancel the export.
      const release = Promise.withResolvers<void>();
      delayFile = release.promise;
      const request = page.waitForRequest("**/api/vault/objects*");
      await email.submit.click();
      const pending = await request;
      assert.equal(pending.method(), "GET");
      assert.equal(pending.url(), origin + "/api/vault/objects?id=" + file.objectId);
      await email.dialog.getByRole("button", { name: t("Cancel"), exact: true }).click();
      await email.dialog.waitFor({ state: "detached" });
      delayFile = undefined;
      release.resolve();
      assert.ok((await pending.response())?.ok());

      // Downloads and email drafts must work without the renderer, even on reload.
      await context.route("**/fonts/DejaVuSans*.ttf", (route) => route.abort());
      await page.locator('.invoice-editor a[href="/invoices"]').click();
      await page.getByText(doc.number, { exact: true }).waitFor();
      await fits();
      assert.deepEqual(emails, []);
      await checkEmailFromList(page, locale, number, original, objects.files, file.objectId);
      assert.deepEqual(emails, [number + ".eml"]);
      assert.equal(stored.revision, beforeReview + 1);
      const dl = page.waitForEvent("download");
      await button("PDF").click();
      const quick = await dl;
      assert.equal(quick.suggestedFilename(), doc.number + ".pdf");
      assert.ok(original.equals(await readFile(await quick.path())));
      await checkSendFromList(page, locale, secret, () => decryptWorkspace(key, stored));
      await fits();
      const search = page.getByLabel(t("Search by client or invoice number"));
      await search.fill("missing");
      await page.getByText(t("No matching invoices")).waitFor();
      await search.fill("0047");
      await page.getByText(doc.number, { exact: true }).waitFor();
      await page.getByLabel(t("Invoice status")).selectOption("draft");
      await page.getByText(t("No matching invoices")).waitFor();

      // Reports can still take the reader back to the issued document.
      await goToSection(page, "/reports");
      const billed = page.locator(".entry-row").filter({ hasText: "Saved description" });
      await billed.getByText(t("Billed"), { exact: true }).waitFor();
      assert.equal(await billed.locator("button, input").count(), 0);
      await billed.getByRole("link", { name: t("Issued"), exact: true }).click();
      await page.waitForURL("**/invoices/" + saved.invoices[0].id);
      await page.getByText(doc.number, { exact: false }).first().waitFor();
      const reloaded = await download(t("Download PDF"));
      assert.ok(original.equals(await readFile(await reloaded.path())));
      const beforeResend = stored.revision;
      const resend = await openInvoiceEmail(page, locale, number);
      assert.equal(await resend.recipient.inputValue(), saved.clients[0].email);
      await resend.checkDownload(original);
      assert.deepEqual(emails, [number + ".eml", number + ".eml"]);
      assert.equal(stored.revision, beforeResend);
      await checkSendCorrection(page, locale);
      await fits();
      const { invoiceDeliveries, ...unchanged } = await decryptWorkspace(key, stored);
      assert.deepEqual(unchanged, saved);
      assert.deepEqual(commits, [file.objectId]);
      assert.deepEqual(invoiceDeliveries!.map((item) => item.sentOn), [doc.date, doc.date, null]);
      await checkInvoiceSending(page, locale, original, async () => {
        await page.reload();
        await unlock(page, locale, secret);
      }, () => decryptWorkspace(key, stored));
      await fits();
      // Only the intercepted test vault changes. The next local read sees two pages.
      stored = await encryptWorkspace(key, issuedWorkspace(Array(26).fill("GBP")), {
        workspaceId: stored.workspaceId,
        keyId: stored.keyId,
        revision: stored.revision + 1,
      });
      await checkSendPagination(page, locale);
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
