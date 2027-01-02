/**
 * @file Edit a local draft, then download it or confirm one SMTP submission.
 * Only the final confirmation can release readable content to the server.
 */

import { Download, Paperclip, Send } from "lucide-react";
import { useState } from "react";
import type { Adjustment } from "@/lib/invoice-adjustment";
import { checkEmailHeaders, initialInvoiceEmail, invoiceEmailFile, replyRequest } from "@/lib/invoice-email";
import { senderSchema, type MailSender } from "@/lib/invoice-send";
import type { Issued } from "@/lib/invoice-issue";
import type { Receipt } from "@/lib/ledger";
import { downloadFile, readReceipt, sendInvoiceEmail, serverJson } from "@/lib/vault/client";
import { Dialog } from "./dialog";
import { useLanguage } from "./language-provider";

/** Edits belong only to this dialog. A closed dialog must never start a download. */
export function InvoiceEmailDialog({
  issued,
  document,
  file,
  clientEmail,
  invoiceId,
  previousId,
  resend,
  refresh,
  onClose,
}: {
  issued: Issued;
  document: Issued | Adjustment;
  file: Receipt;
  clientEmail: string | null;
  invoiceId: string;
  previousId: string | null;
  resend: boolean;
  refresh: () => Promise<void>;
  onClose: () => void;
}) {
  const { t, errorText } = useLanguage();
  const [draft, setDraft] = useState(() =>
    initialInvoiceEmail(issued, document, clientEmail),
  );
  const [requestedReply, setRequestedReply] = useState(false);
  const request = replyRequest(issued.language);
  const email = requestedReply
    ? { ...draft, message: [draft.message, request].filter(Boolean).join("\n\n") }
    : draft;
  const [sender, setSender] = useState<MailSender>();
  const [busy, setBusy] = useState<"download" | "review" | "send">();
  const [error, setError] = useState("");

  async function prepare(form: HTMLFormElement, download: boolean) {
    if (busy) return;
    setBusy(download ? "download" : "review");
    setError("");
    try {
      checkEmailHeaders(email);
      if (!download) {
        const reply = await serverJson("/api/invoice-mail", { referrerPolicy: "no-referrer" });
        if (!reply.sender) throw new Error("Sending is unavailable. You can still download an email draft.");
        setSender(senderSchema.parse(reply.sender));
        return;
      }
      // readReceipt verifies the object and the unlock session. Closing the
      // dialog while the request is pending also cancels this export.
      const pdf = await readReceipt(file);
      if (!form.isConnected) return;
      const fileContents = invoiceEmailFile(email, file.filename, pdf);
      downloadFile(fileContents, document.number + ".eml", "message/rfc822");
      onClose();
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof DOMException)
          ? e.message
          : "Could not attach the original PDF.",
      );
    } finally {
      setBusy(undefined);
    }
  }

  async function send() {
    if (!sender || busy) return;
    setBusy("send");
    setError("");
    try {
      await sendInvoiceEmail({
        action: "send", confirmed: true, invoiceId, number: document.number,
        previousId, digest: file.digest, draft: email, sender, requestedReply,
      });
      await refresh();
      onClose();
    } catch (e) {
      setError(e instanceof Error && !(e instanceof DOMException)
        ? e.message : "Reload and check the send status before trying again.");
    } finally {
      setBusy(undefined);
    }
  }

  const attachment = (
    <div className="finance-info">
      <strong>{issued.buyer.name}</strong>
      <span>
        <Paperclip size={15} aria-hidden /> {file.filename}
      </span>
    </div>
  );
  if (sender) return (
    <Dialog key="confirm" title={t("Confirm email")} onClose={() => { if (!busy) onClose(); }}>
      <div className="finance-stack invoice-email">
        {attachment}
        <div>
          <p>{t("From")} · {sender.address}</p>
          <strong>{t("Recipient email")} · {draft.recipient}</strong>
        </div>
        <div lang={issued.language}>
          <strong>{draft.subject}</strong>
          <p className="invoice-message">{email.message}</p>
        </div>
        {requestedReply && !sender.local && (
          <small>{t("Make sure you can receive replies at {address}. Freiberio does not read your inbox.", { address: sender.address })}</small>
        )}
        {sender.local && <strong>{t("Local test only. Mailpit captures the email without contacting the recipient.")}</strong>}
        {resend && <strong className="posting-warning">{t("This will send another copy of this document.")}</strong>}
        <p className="posting-warning">
          {t("When you confirm, Freiberio’s server briefly reads this email and PDF to pass them to the mail service. Anyone with a copy can read or forward them.")}
        </p>
        {error && <p role="alert">{errorText(error)}</p>}
        <div className="modal-footer">
          <button type="button" className="button secondary" disabled={!!busy}
            data-initial-focus onClick={() => { setError(""); setSender(undefined); }}>
            {t("Back")}
          </button>
          <button type="button" className="button primary" disabled={!!busy} onClick={() => void send()}>
            <Send size={16} aria-hidden />
            {t(busy ? "Sending…" : resend ? "Send again" : "Send email")}
          </button>
        </div>
      </div>
    </Dialog>
  );

  return (
    <Dialog key="compose" title={t("Email with PDF attachment")} onClose={onClose}>
      <form
        className="finance-stack invoice-email"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          void prepare(event.currentTarget, false);
        }}
      >
        {attachment}
        <label>
          {t("Recipient email")}
          <input
            type="email"
            data-initial-focus
            required
            maxLength={254}
            value={draft.recipient}
            disabled={!!busy}
            onChange={(event) => setDraft({ ...draft, recipient: event.target.value })}
          />
        </label>
        <label>
          {t("Subject")}
          <input
            lang={issued.language}
            required
            maxLength={200}
            value={draft.subject}
            disabled={!!busy}
            onChange={(event) => setDraft({ ...draft, subject: event.target.value })}
          />
        </label>
        <label>
          {t("Message")}
          <textarea
            lang={issued.language}
            rows={7}
            maxLength={20_000}
            value={draft.message}
            disabled={!!busy}
            onChange={(event) => setDraft({ ...draft, message: event.target.value })}
          />
        </label>
        <div>
          <label className="inline-check">
            <input type="checkbox" checked={requestedReply} disabled={!!busy}
              onChange={(event) => setRequestedReply(event.target.checked)} />
            {t("Ask for confirmation of receipt by reply")}
          </label>
          {requestedReply && <small lang={issued.language}>{request}</small>}
        </div>
        <div>
          <button type="button" className="text-button" disabled={!!busy}
            onClick={(event) => {
              const form = event.currentTarget.form;
              if (form?.reportValidity()) void prepare(form, true);
            }}>
            <Download size={15} aria-hidden />
            {t(busy === "download" ? "Preparing email…" : "Download email draft")}
          </button>
          <small>{t("The unencrypted .eml opens in your mail app. Downloading leaves the send status unchanged.")}</small>
        </div>
        {error && <p role="alert">{errorText(error)}</p>}
        <div className="modal-footer">
          <button type="button" className="button secondary" onClick={onClose}>
            {t("Cancel")}
          </button>
          <button className="button primary" disabled={!!busy}>
            {t("Review email")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
