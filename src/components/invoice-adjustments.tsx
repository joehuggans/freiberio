/**
 * @file Correction, cancellation and replacement controls for a frozen invoice.
 * src/lib/invoice-adjustment.ts builds a linked document from the adjustment history.
 * The remaining customer credit includes only explicitly matched refunds.
 */

import { useEffect, useRef, useState } from "react";
import { prepareAdjustment, type Adjustment } from "@/lib/invoice-adjustment";
import { InvoiceDelivery } from "./invoice-delivery";
import type { DraftInvoice } from "@/lib/invoices";
import type { ReviewContext } from "@/lib/invoice-issue";
import { writeLocal } from "@/lib/vault/local";
import { downloadReceipt } from "@/lib/vault/client";
import { invoicePath } from "@/lib/routes";
import { useLanguage } from "./language-provider";
import { WorkspaceLink, useUnsavedChanges } from "./navigation";
import { Dialog, DiscardChanges, DrawerActions, exitDrawer } from "./dialog";

type RecordView = { invoice: DraftInvoice; context: ReviewContext };

/** Keep linked debits visible after the final refund brings the credit to zero. */
function CustomerCredit({ invoice, context }: RecordView) {
  const { t, formatRate, formatDay } = useLanguage();
  const { finance } = context;
  const money = (amount: number) => formatRate(amount, invoice.currencyCode);
  const refunds = finance?.ledger.classifications.filter((entry) => entry.refundInvoiceId === invoice.id) ?? [];
  const rows = new Map(finance?.rows.map((row) => [row.id, row]));
  return (
    <div className="finance-item">
      {refunds.length > 0 && (
        <>
          <strong>{t("Linked refunds")}</strong>
          {refunds.map((entry) => {
            const row = rows.get(entry.bankId)!;
            return (
              <p key={entry.id}>
                {formatDay(row.date)} · {row.description} · {money(entry.amount)}
              </p>
            );
          })}
        </>
      )}
      <p>
        {t(invoice.credit ? "Review for refund or reassignment" : "Remaining credit")} · {money(invoice.credit ?? 0)}
      </p>
      {!!invoice.credit && (
        <small className="posting-warning">
          {t(invoice.currencyCode === "EUR"
            ? "Only linked refunds are deducted. Check your bank records before issuing a refund."
            : "Previous refunds are not deducted from this amount. Check your bank records before issuing a refund.")}
        </small>
      )}
    </div>
  );
}

/**
 * Keep the existing history available for download while preparing the next change in
 * a separate drawer.
 */
export function InvoiceAdjustments({
  invoice,
  context,
  onAdjusted,
}: RecordView & { onAdjusted: (data: RecordView) => void }) {
  const { t, formatDay, formatRate, errorText } = useLanguage();
  const [kind, choose] = useState<Adjustment["kind"]>();
  const [reason, setReason] = useState(""),
    [address, setAddress] = useState("");
  const [reuse, setReuse] = useState(false),
    [verified, verify] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [preview, setPreview] = useState<Adjustment>();
  const drawer = useRef<HTMLDialogElement>(null);
  const original = invoice.issued!;
  const history = invoice.adjustments ?? [];
  const tracked = invoice.lines.some((l) => l.sourceEntries.length);
  const [discard, setDiscard] = useState(false);
  const dirty =
    !!kind && !!(reason || address || reuse || preview || kind === "replace");
  useUnsavedChanges(dirty && !busy, t("Discard unsaved changes?"));
  useEffect(() => {
    if (location.hash.startsWith("#adjust-"))
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [invoice]);
  function reset() {
    choose(undefined);
    setReason("");
    setAddress("");
    setReuse(false);
    verify(false);
    setPreview(undefined);
    setError("");
  }
  function close() {
    if (busy) return;
    if (dirty) setDiscard(true);
    else void exitDrawer(drawer, reset);
  }
  async function pdf(a: Adjustment, draft: boolean) {
    const { renderInvoice } = await import("@/lib/invoice-pdf");
    return new Blob(
      [
        new Uint8Array(
          await renderInvoice(invoice, original, draft, undefined, a),
        ),
      ],
      { type: "application/pdf" },
    );
  }
  async function download(a: Adjustment, draft = false) {
    try {
      const file = invoice.pdfs?.find((pdf) => pdf.number === a.number)?.file;
      if (!draft && file) {
        await downloadReceipt(file);
        return;
      }
      const blob = await pdf(a, draft);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = (draft ? original.labels.draft : a.number) + ".pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  /**
   * First prepare an adjustment and check that it renders. Only submit the verified
   * preview on a later action, including the amount received when it was reviewed.
   */
  async function submit() {
    if (!kind || busy) return;
    setBusy(true);
    setError("");
    try {
      if (!preview) {
        const doc = prepareAdjustment(
          invoice,
          context.profile!.numbering!,
          history,
          { id: crypto.randomUUID(), kind, reason, address },
        );
        await pdf(doc, true);
        setPreview(doc);
        return;
      }
      if (!verified) return;
      const response = await writeLocal("invoices", {
        action: "adjust",
        id: invoice.id,
        document: preview,
        received: invoice.received ?? 0,
        format: "pdf",
        confirmed: true,
        reuse,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      await exitDrawer(drawer, () => {
        reset();
        onAdjusted(result);
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const amount = (n: number) => formatRate(n, invoice.currencyCode);
  function details(a: Adjustment) {
    return (
      <div className="finance-item">
        <strong>
          {a.title} · {a.number} · {formatDay(a.date)}
        </strong>
        <p>
          {t("Original invoice")} · <a href="#original">{original.number}</a> ·{" "}
          {formatDay(original.date)}
        </p>
        <p>
          {t("Reason")} · {a.reason}
        </p>
        {a.kind === "details" ? (
          <p>
            {t("Billing address · previous / corrected")} · {a.previous} →{" "}
            {a.address}
          </p>
        ) : (
          <p>
            {t("Reversal total")} · {amount(-invoice.totalMinor!)}
          </p>
        )}
      </div>
    );
  }
  return (
    <section className="finance-stack" id="original">
      {invoice.replacementOf && (
        <WorkspaceLink href={invoicePath(invoice.replacementOf)}>
          {t("Original invoice")}
        </WorkspaceLink>
      )}
      {invoice.cancelled ? (
        <strong>{t("Cancelled")}</strong>
      ) : (
        <details>
          <summary>{t("More actions")}</summary>
          <div className="finance-actions">
            <button
              className="button secondary"
              onClick={() => choose("details")}
            >
              {t("Correct invoice")}
            </button>
            <button
              className="button secondary danger"
              onClick={() => choose("cancel")}
            >
              {t("Cancel invoice")}
            </button>
          </div>
        </details>
      )}
      {invoice.cancelled && !!invoice.received && (
        <CustomerCredit invoice={invoice} context={context} />
      )}
      {history.map((a) => (
        <a key={a.id} href={"#adjust-" + a.id}>
          {a.title} · {a.number}
        </a>
      ))}
      {history.map((a) => (
        <article key={a.id} id={"adjust-" + a.id}>
          {details(a)}
          <button
            className="button small secondary"
            onClick={() => void download(a)}
          >
            {t("Download PDF")} · {a.number}
          </button>
          <InvoiceDelivery
            invoice={invoice}
            document={a}
            clientEmail={context.customer.email}
            onSaved={onAdjusted}
          />
        </article>
      ))}
      {invoice.replacementId && (
        <WorkspaceLink href={invoicePath(invoice.replacementId)}>
          {t("Replacement invoice")}
        </WorkspaceLink>
      )}
      {!kind && error && <p role="alert">{errorText(error)}</p>}
      {kind && (
        <Dialog
          drawer={drawer}
          title={t(kind === "cancel" ? "Cancel invoice" : "Correct invoice")}
          onClose={close}
        >
          <form
            id="adjust-invoice"
            className="finance-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <strong>
              {original.number} · {amount(invoice.totalMinor!)}
            </strong>
            <p>
              {t(
                "Billed hours stay locked. Payments remain linked. No refund is created.",
              )}
            </p>
            {kind !== "details" && (
              <p>
                {t("Credit to resolve")} · {amount(invoice.received ?? 0)}
              </p>
            )}
            {preview ? (
              <>
                {details(preview)}
                {preview.kind === "cancel" && (
                  <p>
                    {t(
                      "This cancels the invoice without creating a replacement draft.",
                    )}
                  </p>
                )}
                {preview.kind === "replace" && (
                  <p>
                    {t(
                      "This reverses the invoice and creates a prefilled replacement draft.",
                    )}{" "}
                    {tracked &&
                      t("Only the replacement can reuse the locked hours.")}
                  </p>
                )}
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void download(preview, true)}
                >
                  {t("Preview PDF")}
                </button>
                <p>
                  {t(
                    "For completed professional services only. This PDF is not a structured e-invoice. Check whether a structured invoice is required and obtain consent for electronic PDF delivery.",
                  )}
                </p>
                <label className="inline-check">
                  <input
                    type="checkbox"
                    required
                    checked={verified}
                    onChange={(e) => verify(e.target.checked)}
                  />
                  {t(
                    "I confirm this PDF format is permitted and the details are correct.",
                  )}
                </label>
              </>
            ) : (
              <>
                {kind !== "cancel" && (
                  <label>
                    {t("Correct invoice")}
                    <select
                      value={kind}
                      onChange={(e) =>
                        choose(e.target.value as Adjustment["kind"])
                      }
                    >
                      <option value="details">
                        {t("Correct street address")}
                      </option>
                      <option value="replace">
                        {t("Change amounts or VAT")}
                      </option>
                    </select>
                  </label>
                )}
                {kind === "details" && (
                  <>
                    <p>{t("No amounts or payment links change.")}</p>
                    <label>
                      {t("Corrected street address")}
                      <input
                        required
                        maxLength={200}
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                      />
                    </label>
                  </>
                )}
                {kind === "replace" && (
                  <>
                    <p>
                      {t(
                        "Reverse the original and create a draft for the new amounts.",
                      )}
                    </p>
                    {tracked && (
                      <label className="inline-check">
                        <input
                          required
                          type="checkbox"
                          checked={reuse}
                          onChange={(e) => setReuse(e.target.checked)}
                        />
                        {t("Reuse the billed hours in this replacement only.")}
                      </label>
                    )}
                  </>
                )}
                <label>
                  {t("Reason")}
                  <textarea
                    required
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
              </>
            )}
            {error && <p role="alert">{errorText(error)}</p>}
            <DrawerActions>
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={
                  preview
                    ? () => {
                        setPreview(undefined);
                        verify(false);
                      }
                    : close
                }
              >
                {t(preview ? "Edit details" : "Cancel")}
              </button>
              <button
                form="adjust-invoice"
                disabled={busy || (!!preview && !verified)}
                className={preview && preview.kind !== "details" ? "button danger" : "button primary"}
              >
                {t(
                  !preview
                    ? "Review document"
                    : preview.kind === "replace"
                      ? "Reverse and create draft"
                      : preview.kind === "cancel"
                        ? "Issue cancellation"
                        : "Issue correction",
                )}
              </button>
            </DrawerActions>
          </form>
        </Dialog>
      )}
      {discard && (
        <DiscardChanges
          onKeep={() => setDiscard(false)}
          onDiscard={() => {
            setDiscard(false);
            void exitDrawer(drawer, reset);
          }}
        />
      )}
    </section>
  );
}
