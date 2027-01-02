/**
 * @file Prepare one unsent email with a verified invoice PDF in the unlocked
 * browser. The caller owns the download. See docs/invoicing-roadmap.md.
 */

import { z } from "zod";
import { translator } from "./i18n";
import type { Adjustment } from "./invoice-adjustment";
import type { Issued } from "./invoice-issue";

export type InvoiceEmail = {
  recipient: string;
  subject: string;
  message: string;
};

/** Match the document language even when the interface is in another language. */
export function initialInvoiceEmail(
  issued: Issued,
  document: Issued | Adjustment,
  clientEmail: string | null,
): InvoiceEmail {
  const t = translator(issued.language);
  const title = "title" in document ? document.title : document.labels.title;
  const subject = title + " " + document.number;
  return {
    recipient: clientEmail ?? "",
    subject,
    message: t(
      "Hello,\n\nPlease find {document} attached as a PDF.\n\nKind regards,\n{sender}",
      { document: subject, sender: issued.seller.name },
    ),
  };
}

const utf8 = new TextEncoder();
const crlf = "\r\n";
const singleAddress = z.email().max(254);

/** RFC 2045 uses padded base64 with at most 76 characters per line (57 bytes). */
function mimeBase64(bytes: Uint8Array) {
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += 57)
    lines.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 57))));
  return lines.join(crlf);
}

/** Fold RFC 2047 words between UTF-8 characters, allowing room for "Subject: ". */
function encodeSubject(subject: string) {
  const bytes = utf8.encode(subject);
  const words: string[] = [];
  for (let start = 0; start < bytes.length;) {
    let end = Math.min(start + 42, bytes.length);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    words.push("=?UTF-8?B?" + mimeBase64(bytes.subarray(start, end)) + "?=");
    start = end;
  }
  return words.join(crlf + " ");
}

/** Keep the optional request separate from edits, in the document language. */
export function replyRequest(language: Issued["language"]) {
  return translator(language)("Please reply to this email to confirm receipt of the attached PDF.");
}

/** Validate editable headers and the complete message before review or export. */
export function checkEmailHeaders(draft: InvoiceEmail) {
  const recipient = draft.recipient.trim();
  if (/[\r\n]/.test(draft.recipient) || !singleAddress.safeParse(recipient).success)
    throw new Error("Enter a valid email address.");
  if (!draft.subject.trim() || /[\x00-\x1f\x7f]/.test(draft.subject))
    throw new Error("Enter an email subject on one line.");
  if (draft.message.length > 20_000)
    throw new Error("Shorten the message to 20,000 characters, including the request for a reply.");
  return recipient;
}

/**
 * Build a readable .eml draft. Only the single address and the invoice filename
 * enter headers verbatim. The mail app chooses the sending account and send date.
 * @param pdf - Original bytes authenticated by readReceipt, never a new render.
 */
export function invoiceEmailFile(
  draft: InvoiceEmail,
  filename: string,
  pdf: Uint8Array,
) {
  const recipient = checkEmailHeaders(draft);
  if (!/^[A-Z0-9-]{1,40}\.pdf$/.test(filename) || !pdf.length)
    throw new Error("Could not attach the original PDF.");

  // Both parts are base64, so the boundary's hyphens cannot occur in either.
  const boundary = "freiberio-invoice-pdf";
  const message = draft.message.replace(/\r\n?|\n/g, crlf);
  return [
    "X-Unsent: 1",
    "To: " + recipient,
    "Subject: " + encodeSubject(draft.subject),
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="' + boundary + '"',
    "",
    "--" + boundary,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    mimeBase64(utf8.encode(message)),
    "--" + boundary,
    'Content-Type: application/pdf; name="' + filename + '"',
    'Content-Disposition: attachment; filename="' + filename + '"',
    "Content-Transfer-Encoding: base64",
    "",
    mimeBase64(pdf),
    "--" + boundary + "--",
    "",
  ].join(crlf);
}
