/**
 * @file Show the separate email attempts for one numbered document. Recording
 * a reply is an encrypted local edit and never contacts the mail service.
 */

import { useState } from "react";
import { berlinDay } from "@/lib/invoice-number";
import type { EmailAttempt } from "@/lib/invoice-send";
import type { DraftInvoice } from "@/lib/invoices";
import type { ReviewContext } from "@/lib/invoice-issue";
import { writeLocal } from "@/lib/vault/local";
import { Dialog } from "./dialog";
import { useLanguage } from "./language-provider";

type Saved = (view: { invoice: DraftInvoice; context: ReviewContext }) => void;

export const deliveryLabels = {
  delayed: "Delayed",
  delivered: "Delivered",
  bounced: "Bounced",
} as const;

/** The selected attempt stays fixed while the dialog is open, including after a refresh. */
function ReplyDialog({ attempt, close, onSaved }: {
  attempt: EmailAttempt;
  close: () => void;
  onSaved: Saved;
}) {
  const { t, dateLocale, errorText } = useLanguage();
  const previous = attempt.replies?.at(-1);
  const [day, setDay] = useState(previous?.receivedOn ?? berlinDay());
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (attempt.result.state !== "accepted" || attempt.result.local) return null;

  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await writeLocal("invoices", {
        action: "acknowledge", invoiceId: attempt.invoiceId, number: attempt.number,
        attemptId: attempt.id, previousId: previous?.id ?? null, receivedOn: clear ? null : day,
      });
      const view = await response.json();
      if (!response.ok) throw new Error(view.error);
      close();
      onSaved(view);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog title={t(previous?.receivedOn ? "Edit acknowledgement" : "Record acknowledgement")}
      onClose={() => { if (!busy) close(); }}>
      <form className="finance-stack" onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}>
        <div>
          <strong>{attempt.number} · {attempt.recipient}</strong>
          <p>{t("Sent")} · {new Date(attempt.result.acceptedAt).toLocaleString(dateLocale)}</p>
        </div>
        <p>{t("Only record a reply confirming receipt of this PDF. Freiberio saves the date without reading your inbox.")}</p>
        {!clear && (
          <label>
            {t("Reply received on")}
            <input type="date" required data-initial-focus disabled={busy}
              min={berlinDay(new Date(attempt.result.acceptedAt))} max={berlinDay()}
              value={day} onChange={(event) => setDay(event.target.value)} />
          </label>
        )}
        {previous?.receivedOn && (
          <label className="inline-check">
            <input type="checkbox" checked={clear} disabled={busy}
              onChange={(event) => setClear(event.target.checked)} />
            {t("Recorded by mistake")}
          </label>
        )}
        {error && <p role="alert">{errorText(error)}</p>}
        <div className="modal-footer">
          <button type="button" className="button secondary" onClick={close} disabled={busy}>{t("Cancel")}</button>
          <button className="button primary" disabled={busy || (!clear && day === previous?.receivedOn)}>
            {t(busy ? "Saving…" : clear ? "Clear acknowledgement" : "Save changes")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Keep earlier outcomes visible even after a successful resend to a new address. */
export function InvoiceEmailHistory({ attempts, onSaved }: { attempts: EmailAttempt[]; onSaved: Saved }) {
  const { t, dateLocale, formatDay } = useLanguage();
  const [selected, setSelected] = useState<EmailAttempt>();
  const time = (at: string) => new Date(at).toLocaleString(dateLocale);
  return (
    <>
      <details className="email-history">
        <summary>{t("Email history ({count})", { count: attempts.length })}</summary>
        <ol reversed>
          {attempts.toReversed().map((attempt) => {
            const { result } = attempt;
            const confirmed = attempt.replies?.at(-1)?.receivedOn;
            return (
              <li key={attempt.id}>
                <strong>{attempt.recipient}</strong>
                <small>{t("From")} · {attempt.sender.address}</small>
                {attempt.requestedReply && <small>{t("Reply requested")}</small>}
                {result.state === "accepted" ? (
                  <>
                    <div>{t("Sent")} · {time(result.acceptedAt)}{result.local && " · " + t("Mailpit only")}</div>
                    {result.events?.map((event) => (
                      <div key={event.kind + event.at}>{t(deliveryLabels[event.kind])} · {time(event.at)}</div>
                    ))}
                    {attempt.replies?.map((reply) => (
                      <div key={reply.id}>
                        {reply.receivedOn
                          ? t("Acknowledged by reply") + " · " + formatDay(reply.receivedOn)
                          : t("Acknowledgement cleared")}
                        <small>{t("Recorded on {date}", { date: time(reply.recordedAt) })}</small>
                      </div>
                    ))}
                    {!result.local && (
                      <button type="button" className="text-button" onClick={() => setSelected(attempt)}>
                        {t(confirmed ? "Edit acknowledgement" : "Record acknowledgement")}
                      </button>
                    )}
                  </>
                ) : (
                  <div>{t(result.state === "pending" ? "Send status unknown" : "Email not sent")} · {time(attempt.startedAt)}</div>
                )}
              </li>
            );
          })}
        </ol>
      </details>
      {selected && <ReplyDialog attempt={selected} close={() => setSelected(undefined)} onSaved={onSaved} />}
    </>
  );
}
