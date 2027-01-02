/**
 * @file Exercise the invoice-only SMTP boundary with an in-memory transport.
 * The server can accept only one confirmed message and one PDF.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { authorizedEvent, providerEventSchema } from "../../src/lib/invoice-events";
import { attachmentBytes, invoiceMailConfig, submitInvoiceMail } from "../../src/lib/invoice-mail-server";
import { historyRequestSchema, mailRequestSchema, sendRequestSchema } from "../../src/lib/invoice-send";
import { createSmtpTransport } from "../../src/lib/smtp";

const user = { email: "owner@example.test", emailVerified: true };
const env = {
  MAIL_FROM: "Billing <billing@example.test>",
  SMTP_HOST: "smtp.example.test",
  INVOICE_MAIL_OWNER: user.email,
};
const config = invoiceMailConfig(env, user)!;
const pdf = Buffer.from("%PDF-1.6 fictional");
const input = sendRequestSchema.parse({
  action: "send", confirmed: true, sender: config.sender,
  id: crypto.randomUUID(), workspaceId: "test",
  recipient: "buyer@example.test", subject: "März", message: "Guten Tag!",
  filename: "INV-001.pdf", pdf: pdf.toString("base64url"),
});

test("external invoice email requires opt-in and a matching verified owner", () => {
  assert.equal(config.sender.address, "billing@example.test");
  assert.equal(invoiceMailConfig({ ...env, INVOICE_MAIL_OWNER: "" }, user), null);
  assert.equal(invoiceMailConfig(env, { ...user, emailVerified: false }), null);
  assert.equal(invoiceMailConfig(env, { ...user, email: "someone@example.test" }), null);
  assert.equal(invoiceMailConfig({ ...env, SMTP_ENABLED: "false" }, user), null);
  const capture = invoiceMailConfig({ ...env, IS_DDEV_PROJECT: "true" }, user)!;
  assert.equal(capture.sender.local, true);
  assert.equal(capture.config.host, "127.0.0.1");
});

test("delivery reports need a separate connection key and an exact metadata projection", () => {
  const secret = randomBytes(32).toString("hex");
  const settings = { ...env, INVOICE_MAIL_EVENT_SECRET: secret, INVOICE_MAIL_CONFIGURATION_SET: "invoices" };
  assert.equal(authorizedEvent(settings, secret), true);
  for (const supplied of [null, "", secret.slice(1), randomBytes(32).toString("hex")])
    assert.equal(authorizedEvent(settings, supplied), false);
  assert.equal(authorizedEvent({ ...settings, IS_DDEV_PROJECT: "true" }, secret), false);
  assert.equal(authorizedEvent(env, secret), false);
  for (const patch of [
    { INVOICE_MAIL_EVENT_SECRET: "short" }, { INVOICE_MAIL_EVENT_SECRET: "" },
    { INVOICE_MAIL_CONFIGURATION_SET: "bad\nname" }, { INVOICE_MAIL_CONFIGURATION_SET: "" },
  ]) assert.equal(invoiceMailConfig({ ...settings, ...patch }, user), null);

  const event = {
    eventKey: crypto.randomUUID(), messageId: "ses-id", type: "Email Delivered",
    sentAt: "2026-10-25T00:55:00.500Z", at: "2026-10-25T01:01:00Z",
  };
  assert.deepEqual(providerEventSchema.parse(event), event);
  for (const patch of [
    { type: "Email Opened" }, { type: "Email Clicked" }, { eventKey: "unknown" },
    { messageId: "recipient@example.test" }, { recipient: input.recipient }, { mail: input },
    { at: "2026-10-25" }, { sentAt: "0000-01-01T00:00:00Z" },
  ]) assert.equal(providerEventSchema.safeParse({ ...event, ...patch }).success, false);
  const history = { action: "history", workspaceId: "ws", ids: [input.id] };
  for (const patch of [{ ids: [] }, { ids: Array(101).fill(input.id) }, { pdf: input.pdf }])
    assert.equal(historyRequestSchema.safeParse({ ...history, ...patch }).success, false);
});

test("configured SES submissions use the server tag without the connection secret", async (t) => {
  const secret = randomBytes(32).toString("hex");
  const settings = invoiceMailConfig({
    ...env, INVOICE_MAIL_EVENT_SECRET: secret, INVOICE_MAIL_CONFIGURATION_SET: "invoices",
  }, user)!;
  const eventKey = crypto.randomUUID();
  const transport = createSmtpTransport(settings.config);
  const capture = t.mock.method(transport, "sendMail", async () => ({
    accepted: [input.recipient], response: "250 Ok ses-001",
  }));
  await submitInvoiceMail({ ...settings, eventKey }, input, pdf, () => transport);
  const sent = capture.mock.calls[0].arguments[0]!;
  assert.deepEqual(sent.headers, {
    "X-SES-CONFIGURATION-SET": "invoices", "X-SES-MESSAGE-TAGS": "attempt=" + eventKey,
  });
  assert.ok(!JSON.stringify(sent).includes(secret));
  assert.ok(!JSON.stringify(sent).includes(input.id));
});

test("reject extra recipients, headers, arbitrary content and data on status checks", () => {
  for (const patch of [
    { confirmed: false }, { action: "check" }, { cc: "other@example.test" },
    { recipient: "a@example.test, b@example.test" }, { recipient: "a@example.test\nBcc: other@example.test" },
    { subject: " \t " }, { subject: "Title\r\nBcc: other@example.test" },
    { filename: "../A.pdf" }, { message: "x".repeat(20_001) }, { key: "secret" },
  ]) assert.equal(mailRequestSchema.safeParse({ ...input, ...patch }).success, false);
  assert.deepEqual(attachmentBytes(input.pdf), pdf);
  assert.equal(attachmentBytes(input.pdf + "="), null);
  assert.equal(attachmentBytes(Buffer.from("Not a PDF").toString("base64url")), null);
});

test("SMTP acceptance uses the provider ID and never the outgoing Message-ID", async (t) => {
  const transport = createSmtpTransport(config.config);
  const capture = t.mock.method(transport, "sendMail", async () => ({
    accepted: [input.recipient], messageId: "<outgoing@example.test>", response: "250 Ok ses-001",
  }));
  const result = await submitInvoiceMail(config, input, pdf, () => transport);
  assert.equal(result.state, "accepted");
  assert.equal(result.messageId, "ses-001");
  assert.equal(result.local, false);
  assert.equal(capture.mock.callCount(), 1);
  const message = capture.mock.calls[0].arguments[0];
  assert.ok(message);
  assert.deepEqual(message.envelope, { from: config.sender.address, to: [input.recipient] });
  assert.deepEqual(message.headers, { "X-SES-MESSAGE-TAGS": "attempt=" + input.id });
  assert.deepEqual(message.attachments, [{ content: pdf, filename: input.filename, contentType: "application/pdf" }]);
  assert.equal(message.text, input.message);
  assert.equal(message.subject, input.subject);
});

test("transport failure after DATA is uncertain and raw diagnostics never reach the caller", async (t) => {
  for (const [command, state] of [["DATA", "pending"], ["RCPT TO", "unsent"], ["", "pending"]]) {
    const transport = createSmtpTransport(config.config);
    t.mock.method(transport, "sendMail", async () => {
      throw Object.assign(new Error("Private SMTP diagnostics"), { command });
    });
    assert.deepEqual(await submitInvoiceMail(config, input, pdf, () => transport), { state });
  }
});
