/**
 * @file Prepare email attachments and record external sends from the invoice
 * list or a numbered document. SMTP outcomes stay separate from manual marks.
 */

import { Mail } from "lucide-react";
import { useState } from "react";
import type { Adjustment } from "@/lib/invoice-adjustment";
import type { ManualDelivery } from "@/lib/invoice-delivery";
import { deliveryState, emailStatus } from "@/lib/invoice-send";
import type { Issued, ReviewContext } from "@/lib/invoice-issue";
import { berlinDay } from "@/lib/invoice-number";
import type { DraftInvoice } from "@/lib/invoices";
import { refreshDeliveries, sendInvoiceEmail } from "@/lib/vault/client";
import { readLocal, writeLocal } from "@/lib/vault/local";
import { Dialog } from "./dialog";
import { InvoiceEmailDialog } from "./invoice-email";
import { deliveryLabels, InvoiceEmailHistory } from "./invoice-email-history";
import { useLanguage } from "./language-provider";

type DeliveryProps = {
  invoice: DraftInvoice;
  document: Issued | Adjustment;
  onSaved: (view: { invoice: DraftInvoice; context: ReviewContext }) => void;
};

/** Capture the last record when opening the form, even if the tab refreshes later. */
function SendDialog({
  invoice,
  document,
  previous,
  onSaved,
  close,
}: DeliveryProps & { previous?: ManualDelivery; close: () => void }) {
  const { t, errorText } = useLanguage();
  const [original] = useState(previous);
  const [sentOn, setSentOn] = useState(() => original?.sentOn ?? berlinDay());
  const [recipient, setRecipient] = useState(original?.recipient ?? "");
  const [confirmed, setConfirmed] = useState(!!original?.acknowledgedOn);
  const [replyDay, setReplyDay] = useState(original?.acknowledgedOn ?? berlinDay());
  const acknowledgedOn = confirmed ? replyDay : undefined;
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editing = !!original?.sentOn;
  const unchanged =
    !clear &&
    sentOn === original?.sentOn &&
    acknowledgedOn === original.acknowledgedOn &&
    recipient.trim() === (original.recipient ?? "");
  const saveLabel = clear
    ? t("Clear sent status")
    : t(editing ? "Save changes" : "Mark as sent");

  async function save() {
    if (busy || unchanged) return;
    setBusy(true);
    setError("");
    try {
      const response = await writeLocal("invoices", {
        action: "delivery",
        invoiceId: invoice.id,
        number: document.number,
        previousId: original?.id ?? null,
        sentOn: clear ? null : sentOn,
        acknowledgedOn: clear ? undefined : acknowledgedOn,
        recipient: clear ? undefined : recipient.trim() || undefined,
      });
      const view = await response.json();
      if (!response.ok) throw new Error(view.error);
      close();
      onSaved(view);
    } catch (error) {
      setError((error as Error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={t(editing ? "Edit send record" : "Mark as sent")}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <form
        className="finance-stack"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <strong>
          {invoice.issued!.buyer.name} · {document.number}
        </strong>
        <p>
          {t("Record a document you sent outside Freiberio. This does not send an email.")}
        </p>
        {!clear && (
          <>
            <label>
              {t("Sent on")}
              <input
                type="date"
                required
                min={document.date}
                max={berlinDay()}
                value={sentOn}
                onChange={(event) => setSentOn(event.target.value)}
                disabled={busy}
                data-initial-focus
              />
            </label>
            <label>
              {t("Recipient (optional)")}
              <input
                type="text"
                autoComplete="off"
                maxLength={254}
                placeholder={t("Name or email address")}
                value={recipient}
                onChange={(event) => setRecipient(event.target.value)}
                disabled={busy}
              />
            </label>
            <label className="inline-check">
              <input type="checkbox" checked={confirmed} disabled={busy}
                onChange={(event) => setConfirmed(event.target.checked)} />
              {t("I received a reply confirming receipt")}
            </label>
            {confirmed && (
              <label>
                {t("Reply received on")}
                <input type="date" required min={sentOn} max={berlinDay()} disabled={busy}
                  value={replyDay} onChange={(event) => setReplyDay(event.target.value)} />
              </label>
            )}
          </>
        )}
        {editing && (
          <label className="inline-check">
            <input
              type="checkbox"
              checked={clear}
              onChange={(event) => setClear(event.target.checked)}
              disabled={busy}
            />
            {t("Marked as sent by mistake")}
          </label>
        )}
        <small>
          {t("Changes keep earlier dates and recipients in the send history.")}
        </small>
        {error && <p role="alert">{errorText(error)}</p>}
        <div className="modal-footer">
          <button
            type="button"
            className="button secondary"
            onClick={close}
            disabled={busy}
          >
            {t("Cancel")}
          </button>
          <button className="button primary" disabled={busy || unchanged}>
            {busy ? t("Saving…") : saveLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

const deliveryHints = {
  delayed: "Delivery is delayed. The mail service is still trying.",
  delivered: "The recipient’s mail server accepted the email. This does not confirm that anyone read it.",
  bounced: "The mail service reported a bounce. Check the address and any automatic reply before resending.",
} as const;

/** The list summarises the latest acceptance. Detail views keep all attempts. */
export function InvoiceDelivery({
  compact = false,
  clientEmail,
  ...props
}: DeliveryProps & { compact?: boolean; clientEmail: string | null }) {
  const { t, formatDay, dateLocale, errorText } = useLanguage();
  const [open, setOpen] = useState<"email" | "record">();
  const [checking, setChecking] = useState<"send" | "history">();
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");
  // Older documents can still be rendered for download. Only a preserved
  // original is eligible for attachment, including on a later resend.
  const file = props.invoice.pdfs?.find((pdf) => pdf.number === props.document.number)?.file;
  const history =
    props.invoice.deliveries?.filter(
      (item) => item.number === props.document.number,
    ) ?? [];
  const latest = history.at(-1);
  const emails = props.invoice.emails?.filter((item) => item.number === props.document.number) ?? [];
  const { latest: attempt, sent } = emailStatus(emails);
  const state = sent && deliveryState(sent.result);
  const reply = sent?.replies?.at(-1)?.receivedOn;
  const external = emails.some((item) => item.result.state === "accepted" && !item.result.local);
  const pending = attempt?.result.state === "pending";
  const sentLabel = (date: string) => t("Sent manually") + " · " + formatDay(date);

  async function refresh() {
    const response = await readLocal("invoices", new URLSearchParams({ id: props.invoice.id }));
    if (!response.ok) throw new Error("Reload and check the send status before trying again.");
    props.onSaved(await response.json());
  }

  async function check(which: "send" | "history") {
    if (!attempt || checking) return;
    setChecking(which);
    setChecked(false);
    setError("");
    try {
      if (which === "history") {
        await refreshDeliveries(props.document.number);
      } else {
        await sendInvoiceEmail({
          action: "check", invoiceId: props.invoice.id, number: props.document.number, id: attempt.id,
        });
      }
      await refresh();
      setChecked(which === "history");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChecking(undefined);
    }
  }

  return (
    <div
      className={compact ? "invoice-send compact" : "invoice-send"}
      role="group"
      aria-label={t("Invoice number") + " · " + props.document.number}
    >
      <div className="invoice-send-line">
        <div role="status">
          {!latest?.sentOn && !sent && !pending && <div>{t("No send recorded")}</div>}
          {latest?.sentOn && <div>
            {sentLabel(latest.sentOn)}
            {!compact && latest.recipient && " · " + latest.recipient}
            {latest.acknowledgedOn && <div>{t("Acknowledged by reply")} · {formatDay(latest.acknowledgedOn)}</div>}
          </div>}
          {sent?.result.state === "accepted" && (
            <div>
              {t("Sent")} · {formatDay(berlinDay(new Date(sent.result.acceptedAt)))}
              {sent.result.local && " · " + t("Mailpit only")}
              {!compact && " · " + sent.recipient}
              {state && <div><strong className={state === "bounced" ? "posting-warning" : undefined}>{t(deliveryLabels[state])}</strong></div>}
              {!compact && !sent.result.local && <small>{t(state
                ? deliveryHints[state] : "The mail service accepted the email. Delivery is unconfirmed.")}</small>}
              {reply && <div>{t("Acknowledged by reply")} · {formatDay(reply)}</div>}
            </div>
          )}
          {pending && <div className="posting-warning">{t("Send status unknown")} · {attempt.recipient}</div>}
          {attempt?.result.state === "unsent" && <div>{t("Email not sent")} · {attempt.recipient}</div>}
          {checked && <small>{t("Delivery history refreshed.")}</small>}
        </div>
        <div className="finance-actions">
          {pending ? (
            <button type="button" className={compact ? "text-button" : "button small secondary"}
              disabled={!!checking} onClick={() => void check("send")}>
              {t(checking === "send" ? "Checking send status…" : "Check send status")}
            </button>
          ) : file && (
            <button
              type="button"
              className={compact ? "text-button" : "button small secondary"}
              aria-label={t("Prepare email for {number}", { number: props.document.number })}
              onClick={() => { setChecked(false); setOpen("email"); }}
            >
              <Mail size={15} aria-hidden />
              {t("Prepare email")}
            </button>
          )}
          {external && !compact && (
            <button type="button" className="button small secondary" disabled={!!checking}
              onClick={() => void check("history")}>
              {t(checking === "history" ? "Refreshing…" : "Refresh delivery history")}
            </button>
          )}
          <button
            type="button"
            className={compact ? "text-button" : "button small secondary"}
            onClick={() => setOpen("record")}
          >
            {t(latest?.sentOn ? "Edit send record" : "Mark as sent")}
          </button>
        </div>
      </div>
      {pending && <small>{t("Check the previous attempt before sending again. Checking the status never sends another copy.")}</small>}
      {error && <p role="alert">{errorText(error)}</p>}
      {!compact && emails.length > 0 && <InvoiceEmailHistory attempts={emails} onSaved={props.onSaved} />}
      {!compact && history.length > 1 && (
        <details>
          <summary>{t("Send history")}</summary>
          {history.map((item) => (
            <p key={item.id}>
              <small>{new Date(item.recordedAt).toLocaleString(dateLocale)}</small>
              <br />
              {item.sentOn ? sentLabel(item.sentOn) : t("Sent status cleared")}
              {item.recipient && " · " + item.recipient}
              {item.acknowledgedOn && <small>{t("Acknowledged by reply")} · {formatDay(item.acknowledgedOn)}</small>}
            </p>
          ))}
        </details>
      )}
      {open === "email" && file && props.invoice.issued && (
        <InvoiceEmailDialog
          issued={props.invoice.issued}
          document={props.document}
          clientEmail={clientEmail}
          file={file}
          invoiceId={props.invoice.id}
          previousId={attempt?.id ?? null}
          resend={!!sent || !!latest?.sentOn}
          refresh={refresh}
          onClose={() => setOpen(undefined)}
        />
      )}
      {open === "record" && (
        <SendDialog {...props} previous={latest} close={() => setOpen(undefined)} />
      )}
    </div>
  );
}
