/**
 * @file Inspect downloadable email and simulate SMTP acceptance, retries, SES
 * events and private replies in both languages. No mail app or real SMTP.
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { Page } from "playwright-core";
import { translator, type Locale } from "../../src/lib/i18n";
import { replyRequest } from "../../src/lib/invoice-email";
import { berlinDay } from "../../src/lib/invoice-number";
import { historyRequestSchema, mailRequestSchema } from "../../src/lib/invoice-send";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";
import { goToSection } from "./workspace-navigation";

/** Leave fields editable so callers can test cancellation and failed reads. */
export async function openInvoiceEmail(page: Page, locale: Locale, number: string) {
  const t = translator(locale);
  await page.getByRole("button", {
    name: t("Prepare email for {number}", { number }),
    exact: true,
  }).click();
  const dialog = page.getByRole("dialog", { name: t("Email with PDF attachment") });
  await dialog.getByText(number + ".pdf", { exact: true }).waitFor();
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  const recipient = dialog.getByLabel(t("Recipient email"));
  const subject = dialog.getByLabel(t("Subject"));
  const message = dialog.getByLabel(t("Message"));
  const submit = dialog.getByRole("button", { name: t("Download email draft") });

  async function checkDownload(original: Buffer) {
    const to = await recipient.inputValue();
    const title = await subject.inputValue();
    const request = dialog.getByLabel(t("Ask for confirmation of receipt by reply"));
    const body = [await message.inputValue()];
    if (await request.isChecked()) body.push(replyRequest((await message.getAttribute("lang")) as Locale));
    const [download] = await Promise.all([page.waitForEvent("download"), submit.click()]);
    assert.equal(download.suggestedFilename(), number + ".eml");
    const email = await readFile(await download.path(), "utf8");
    const boundary = email.match(/boundary="([^"]+)"/)![1];
    const parts = email.split("\r\n--" + boundary);
    assert.equal(parts.length, 4);
    const [headers, text, file] = parts;
    assert.ok(headers.includes("\r\nTo: " + to + "\r\n"));
    const decoded = [...headers.matchAll(/=\?UTF-8\?B\?(.+?)\?=/g)]
      .map((word) => Buffer.from(word[1], "base64").toString())
      .join("");
    assert.equal(decoded, title);
    assert.equal(Buffer.from(text.split("\r\n\r\n")[1], "base64").toString(),
      body.join("\n\n").replaceAll("\n", "\r\n"));
    assert.ok(file.includes('Content-Disposition: attachment; filename="' + number + '.pdf"'));
    assert.ok(original.equals(Buffer.from(file.split("\r\n\r\n")[1], "base64")));
    await dialog.waitFor({ state: "detached" });
  }

  return { dialog, recipient, subject, message, submit, checkDownload };
}

/** Drop the first acknowledgement after acceptance. No request can reach SMTP. */
export async function checkInvoiceSending(
  page: Page,
  locale: Locale,
  original: Buffer,
  reload: () => Promise<void>,
  snapshot: () => Promise<WorkspaceBackup>,
) {
  const before = await snapshot();
  const doc = before.invoices[0].issued!;
  const sender = { address: "billing@example.test", local: false };
  const recipient = "reviewed@example.test";
  const t = translator(locale);
  const ids: string[] = [];
  const checks: string[] = [];
  let refreshes = 0;
  const at = new Date().toISOString();
  const line = replyRequest(doc.language);
  const route = "**/api/invoice-mail";
  await page.route(route, async (intercept) => {
    const request = intercept.request();
    if (request.method() === "GET") return intercept.fulfill({ json: { sender } });
    const input = mailRequestSchema.or(historyRequestSchema).parse(request.postDataJSON());
    if (input.action === "history") {
      assert.deepEqual(input.ids, ids);
      refreshes++;
      return intercept.fulfill({ json: {
        updates: ids.map((id, i) => ({
          id, messageId: "test-" + id,
          events: [{ kind: i === 0 ? "bounced" : refreshes === 1 ? "delayed" : "delivered", at }],
        })),
      } });
    }
    if (input.action === "send") {
      ids.push(input.id);
      assert.equal(input.recipient, recipient);
      assert.deepEqual(input.sender, sender);
      assert.equal(input.filename, doc.number + ".pdf");
      assert.equal(input.message.endsWith(line), ids.length === 2);
      assert.doesNotMatch(input.message, /<img|https?:\/\//i);
      assert.ok(original.equals(Buffer.from(input.pdf, "base64url")));
      const pending = (await snapshot()).invoiceEmails!.at(-1)!;
      assert.equal(pending.id, input.id);
      assert.equal(pending.result.state, "pending");
      if (ids.length === 1) return intercept.abort("failed");
    } else checks.push(input.id);
    await intercept.fulfill({ json: {
      id: input.id,
      result: { state: "accepted", local: false, acceptedAt: at, messageId: "test-" + input.id },
    } });
  });
  const confirmation = page.getByRole("dialog", { name: t("Confirm email") });
  const compose = await openInvoiceEmail(page, locale, doc.number);
  const review = compose.dialog.getByRole("button", { name: t("Review email") });
  await compose.recipient.fill(recipient);
  await review.click();
  await confirmation.getByText(recipient, { exact: false }).waitFor();
  await confirmation.getByText(sender.address, { exact: false }).waitFor();
  assert.ok(await confirmation.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await confirmation.getByRole("button", { name: t("Back"), exact: true }).click();
  assert.equal(await compose.recipient.inputValue(), recipient);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(ids, []);
  await review.click();
  await confirmation.getByRole("button", { name: t("Send email"), exact: true }).click();
  const check = page.getByRole("button", { name: t("Check send status") });
  await check.waitFor();
  await reload();
  await check.click();
  const accepted = page.getByText(t("The mail service accepted the email. Delivery is unconfirmed."));
  await accepted.waitFor();
  assert.deepEqual(checks, ids);
  assert.equal(ids.length, 1);
  await openInvoiceEmail(page, locale, doc.number);
  await compose.recipient.fill(recipient);
  const optIn = compose.dialog.getByLabel(t("Ask for confirmation of receipt by reply"));
  const message = await compose.message.inputValue();
  assert.ok(!(await optIn.isChecked()));
  await optIn.check();
  await compose.dialog.getByText(line, { exact: true }).waitFor();
  await optIn.uncheck();
  assert.equal(await compose.message.inputValue(), message);
  await optIn.check();
  await review.click();
  assert.equal(await confirmation.locator(".invoice-message").textContent(), message + "\n\n" + line);
  await confirmation.getByText(t("This will send another copy of this document.")).waitFor();
  await confirmation.getByRole("button", { name: t("Send again") }).click();
  await confirmation.waitFor({ state: "detached" });
  await accepted.waitFor();
  assert.equal(new Set(ids).size, 2);
  const refresh = page.getByRole("button", { name: t("Refresh delivery history") });
  const status = page.locator(".invoice-send [role=status]");
  await refresh.click();
  await status.getByText(t("Delayed"), { exact: true }).waitFor();

  // The earlier bounce cannot put the latest send in the bounced filter.
  // A refresh can move the sole matching invoice out of the selected filter.
  await goToSection(page, "/invoices");
  const filter = page.getByLabel(t("Invoice status"));
  const none = page.getByText(t("No matching invoices"));
  await filter.selectOption("bounced");
  await none.waitFor();
  await filter.selectOption("delayed");
  await status.getByText(t("Delayed"), { exact: true }).waitFor();
  await page.getByRole("button", { name: t("Refresh invoices") }).click();
  await none.waitFor();
  await filter.selectOption("delivered");
  await status.getByText(t("Delivered"), { exact: true }).waitFor();
  await page.locator(".invoice-title-button").click();
  await refresh.waitFor();
  await status.getByText(t("Delivered"), { exact: true }).waitFor();
  const history = page.locator(".email-history");
  await history.getByText(t("Email history ({count})", { count: 2 })).click();
  const latest = history.getByRole("listitem").first();
  await latest.getByText(t("Reply requested")).waitFor();
  await latest.getByText(t("Delayed"), { exact: false }).waitFor();
  await latest.getByText(t("Delivered"), { exact: false }).waitFor();
  await history.getByRole("listitem").last().getByText(t("Bounced"), { exact: false }).waitFor();
  assert.ok(await history.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await latest.getByRole("button", { name: t("Record acknowledgement") }).click();
  const reply = page.getByRole("dialog");
  assert.equal(await reply.getByLabel(t("Reply received on")).inputValue(), berlinDay());
  assert.ok(await reply.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await reply.getByRole("button", { name: t("Save changes") }).click();
  await status.getByText(t("Acknowledged by reply"), { exact: false }).waitFor();
  await latest.getByRole("button", { name: t("Edit acknowledgement") }).click();
  await reply.getByLabel(t("Recorded by mistake")).check();
  await reply.getByRole("button", { name: t("Clear acknowledgement") }).click();
  await latest.getByText(t("Acknowledgement cleared")).waitFor();
  await reload();
  await status.getByText(t("Delivered"), { exact: true }).waitFor();
  assert.equal(await status.getByText(t("Acknowledged by reply"), { exact: false }).count(), 0);
  assert.equal(refreshes, 2);
  assert.equal(ids.length, 2);
  const { invoiceEmails, ...unchanged } = await snapshot();
  assert.deepEqual(unchanged, before);
  assert.deepEqual(invoiceEmails!.map((attempt) => attempt.id), ids);
  assert.ok(invoiceEmails!.every((attempt) => attempt.result.state === "accepted"));
  assert.equal(invoiceEmails![0].replies, undefined);
  assert.deepEqual(invoiceEmails![1].replies?.map((reply) => reply.receivedOn), [berlinDay(), null]);
  await page.unroute(route);
}
