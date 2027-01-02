/**
 * @file Check the editable email defaults and the actual MIME parts a mail
 * reader will see. Browser tests compare the attachment with the stored PDF.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { prepareAdjustment } from "../../src/lib/invoice-adjustment";
import { checkEmailHeaders, initialInvoiceEmail, invoiceEmailFile, replyRequest } from "../../src/lib/invoice-email";
import { issuedWorkspace } from "../fixtures/issued-workspace";

test("email defaults use the numbered document and its language", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-10") });
  const data = issuedWorkspace();
  const invoice = data.invoices[0];
  const issued = invoice.issued!;
  const english = initialInvoiceEmail(issued, issued, null);
  assert.equal(english.recipient, "");
  assert.equal(english.subject, "Invoice " + issued.number);
  assert.ok(english.message.includes("Please find " + english.subject));
  assert.ok(english.message.endsWith(issued.seller.name));

  issued.language = "de";
  issued.seller.name = "Büro {document}";
  for (const kind of ["details", "cancel", "replace"] as const) {
    const doc = prepareAdjustment(invoice, data.businessProfile!.numbering!, [], {
      id: crypto.randomUUID(),
      kind,
      address: "New Street 1",
      reason: "Internal reason",
    });
    const draft = initialInvoiceEmail(issued, doc, "office@example.test");
    assert.equal(draft.recipient, "office@example.test");
    assert.equal(draft.subject, doc.title + " " + doc.number);
    assert.ok(draft.message.includes("„" + draft.subject + "“"));
    assert.ok(draft.message.endsWith("Mit freundlichen Grüßen\nBüro {document}"));
    assert.ok(!draft.message.includes(issued.number));
    assert.ok(!draft.message.includes(doc.reason));
  }
});

const draft = {
  recipient: "accounts+pdf@example.test",
  subject: "A".repeat(41) + "📎" + "Übung März ".repeat(9),
  message: "Guten Tag,\n\nGrüße!\r\n--freiberio-invoice-pdf\rBcc: other@example.test",
};
const filename = "INV-2026-0001.pdf";
const pdf = Buffer.from(Array.from({ length: 256 }, (_, i) => i));

test("optional reply requests are plain text in the document language and count towards the message limit", () => {
  assert.match(replyRequest("de"), /Bitte bestätigen Sie/);
  assert.match(replyRequest("en"), /Please reply/);
  for (const language of ["en", "de"] as const) {
    const message = replyRequest(language).padStart(20_000, "a");
    assert.equal(checkEmailHeaders({ ...draft, message }), draft.recipient);
    assert.throws(() => checkEmailHeaders({ ...draft, message: message + "!" }), /20,000/);
    assert.doesNotMatch(replyRequest(language), /https?:|<|>/i);
  }
});

test("a draft has one recipient, a folded UTF-8 subject, plain text and one intact PDF", () => {
  const email = invoiceEmailFile(draft, filename, pdf);
  assert.doesNotMatch(email, /[^\x20-\x7e\r\n]|\r(?!\n)|(?<!\r)\n/);
  const boundary = email.match(/boundary="([^"]+)"/)![1];
  const parts = email.split("\r\n--" + boundary);
  assert.equal(parts.length, 4);
  const [headers, text, attachment, end] = parts;
  assert.equal(end, "--\r\n");
  assert.match(headers, /^X-Unsent: 1\r\n/);
  assert.ok(headers.includes("\r\nTo: " + draft.recipient + "\r\n"));
  assert.doesNotMatch(headers, /^(Cc|Bcc|From|Date|Message-ID):/im);
  assert.match(headers, /^Content-Type: multipart\/mixed;/m);
  const words = headers.match(/^Subject: (.*(?:\r\n .*)*)/m)![1].split("\r\n ");
  assert.ok(words.length > 1);
  const subject = words.map((word) => {
    assert.ok(word.length <= 75);
    const encoded = word.match(/^=\?UTF-8\?B\?(.+)\?=$/)![1];
    return Buffer.from(encoded, "base64").toString("utf8");
  });
  assert.equal(subject.join(""), draft.subject);
  const decode = (part: string) => {
    const [fields, data] = part.split("\r\n\r\n");
    assert.match(fields, /Content-Transfer-Encoding: base64/);
    for (const line of data.split("\r\n")) assert.match(line, /^[A-Za-z0-9+/=]{1,76}$/);
    return Buffer.from(data, "base64");
  };
  assert.match(text, /Content-Type: text\/plain; charset=UTF-8/);
  assert.equal(decode(text).toString(), draft.message.replace(/\r\n?|\n/g, "\r\n"));
  assert.match(attachment, /Content-Type: application\/pdf/);
  assert.ok(attachment.includes('Content-Disposition: attachment; filename="' + filename + '"'));
  assert.deepEqual(decode(attachment), pdf);
});

test("invalid addresses, extra headers, unsafe filenames and missing bytes block export", () => {
  for (const recipient of [
    "", "example.test", "a@example.test, b@example.test", "a@example.test\r\n",
    "a@example.test\nBcc: other@example.test", "a".repeat(250) + "@example.test",
  ])
    assert.throws(() => invoiceEmailFile({ ...draft, recipient }, filename, pdf), /email address/);
  for (const subject of ["  ", "Invoice\r\nCc: other@example.test", "Bad\0title"])
    assert.throws(() => invoiceEmailFile({ ...draft, subject }, filename, pdf), /subject/);
  for (const name of ["invoice.zip", "../INV.pdf", "X.pdf\"\r\nCc: other@example.test"])
    assert.throws(() => invoiceEmailFile(draft, name, pdf), /original PDF/);
  assert.throws(() => invoiceEmailFile(draft, filename, new Uint8Array()), /original PDF/);
});
