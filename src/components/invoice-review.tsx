/**
 * @file Review draft PDFs, approve issuance and open the stored originals.
 * See src/lib/invoice-issue.ts for snapshot checks and
 * docs/business-rules.md for numbering.
 */

import { useEffect, useMemo, useState } from "react";
import { InvoicePayments } from "./invoice-payments";
import { InvoiceAdjustments } from "./invoice-adjustments";
import { InvoiceDelivery } from "./invoice-delivery";
import { Download, ArrowLeft } from "lucide-react";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";
import type { DraftInput, DraftInvoice } from "@/lib/invoices";
import {
  initialReview,
  prepareDocument,
  type Issued,
  type Review,
  type ReviewContext,
} from "@/lib/invoice-issue";
import { WorkspaceLink } from "./navigation";
import { Dialog } from "./dialog";
import { writeLocal } from "@/lib/vault/local";
import { readReceipt } from "@/lib/vault/client";
import { formatRate as documentMoney } from "@/lib/billing";
import { intlLocale, isLocale } from "@/lib/i18n";
import { berlinDay } from "@/lib/invoice-number";

/**
 * A draft or a document predating PDF storage can be rendered locally. If
 * an original is recorded, a failed read must never substitute a new render.
 * The caller owns the object URL.
 */
async function invoicePdfUrl(invoice: DraftInvoice, doc: Issued) {
  const file = invoice.pdfs?.find((pdf) => pdf.number === doc.number)?.file;
  if (file) {
    const bytes = await readReceipt(file);
    return URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  }
  const { renderInvoice } = await import("@/lib/invoice-pdf");
  const bytes = await renderInvoice(invoice, doc, !invoice.issued);
  return URL.createObjectURL(
    new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
  );
}

/**
 * Download the invoice from the list. Delay URL cleanup so the browser
 * has time to start the download.
 */
export function QuickPdf({ invoice }: { invoice: DraftInvoice }) {
  const { t, errorText } = useLanguage();
  const [error, setError] = useState("");
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    if (!requested || !invoice.issued) return;
    let active = true;
    invoicePdfUrl(invoice, invoice.issued)
      .then((url) => {
        if (active) {
          const a = document.createElement("a");
          a.href = url;
          a.download = invoice.issued!.number + ".pdf";
          a.click();
        }
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) {
          setRequested(false);
        }
      });
    return () => {
      active = false;
    };
  }, [invoice, requested]);
  return (
    <>
      <button
        className="button small secondary"
        disabled={requested}
        onClick={() => {
          setError("");
          setRequested(true);
        }}
      >
        <Download size={15} />
        {t("PDF")}
      </button>
      {error && <p role="alert">{errorText(error)}</p>}
    </>
  );
}

/**
 * Associate each rendered URL with its source document. Edits clear verification and
 * superseded renders must release their URLs.
 */
export function InvoiceReview({
  invoice,
  context,
  draft,
  onBack,
  onIssued,
  onAdjusted,
}: {
  invoice: DraftInvoice;
  context: ReviewContext;
  draft?: DraftInput;
  onBack: () => void;
  onIssued: (i: DraftInvoice) => void;
  onAdjusted: (data: { invoice: DraftInvoice; context: ReviewContext }) => void;
}) {
  const { locale, t, errorText, formatRate } = useLanguage();
  const issued = invoice.issued;
  const [review, setReview] = useState<Review>(() =>
    initialReview(invoice, context.profile, locale),
  );
  const [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState(false);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState("");
  const [pdf, setPdf] = useState<{ doc: Issued; url: string }>();
  const { doc, problem } = useMemo(() => {
    if (issued) return { doc: issued };
    try {
      return { doc: prepareDocument(invoice, context, review) };
    } catch (e) {
      return {
        doc: prepareDocument(invoice, context, review, true),
        problem: (e as Error).message,
      };
    }
  }, [review, context, invoice, issued]);
  useEffect(() => {
    let active = true,
      url = "";
    setError("");
    const timeout = setTimeout(() => {
      invoicePdfUrl(invoice, doc)
        .then((result) => {
          if (!active) {
            URL.revokeObjectURL(result);
            return;
          }
          url = result;
          setPdf({ doc, url });
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    }, 250);
    return () => {
      clearTimeout(timeout);
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [invoice, doc]);
  // Rendering is asynchronous. A changed review invalidates the previous
  // preview immediately so issue() cannot approve a PDF for older inputs.
  const url = pdf?.doc === doc ? pdf.url : undefined;
  function edit(patch: Partial<Review>) {
    setReview({ ...review, ...patch });
    setVerified(false);
  }

  /**
   * For unsaved work the vault needs both the editable input and the PDF's line
   * values. A saved draft can be identified by its version alone.
   */
  async function issue() {
    if (!verified || !url || problem || busy) return;
    setBusy(true);
    try {
      const response = await writeLocal("invoices", {
        ...(draft
          ? { action: "issue-preview" as const, draft, preview: invoice }
          : { action: "issue" as const, id: invoice.id, version: invoice.version }),
        review,
        document: doc,
        confirmed: true,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      onIssued(result.invoice);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }
  const money = (value: number) =>
    documentMoney(value, invoice.currencyCode, doc.language);
  const number = (value: number) =>
    value.toLocaleString(intlLocale(doc.language), {
      maximumFractionDigits: 6,
    });
  const download = url && (
    <a
      className="button secondary"
      href={url}
      download={(issued?.number ?? doc.labels.draft) + ".pdf"}
    >
      <Download size={16} />
      {t(issued ? "Download PDF" : "Download draft PDF")}
    </a>
  );
  return (
    <section className="invoice-editor invoice-review">
      <div className="invoice-toolbar">
        {issued ? (
          <WorkspaceLink href="/invoices" className="button secondary small">
            <ArrowLeft size={16} />
            {t("Invoices")}
          </WorkspaceLink>
        ) : (
          <button
            className="button secondary small"
            disabled={busy}
            onClick={onBack}
          >
            <ArrowLeft size={16} />
            {t("Back to draft")}
          </button>
        )}
        {download}
      </div>
      <div className="invoice-card invoice-review-grid">
        <div className="invoice-review-details">
          <div className="invoice-toolbar">
            <h2>
              {issued ? t("Issued") : t("Review & issue")} · {doc.number}
            </h2>
            <strong>
              {invoice.totalMinor == null
                ? t("VAT is not set on all lines.")
                : formatRate(invoice.totalMinor, invoice.currencyCode)}
            </strong>
          </div>
          {issued && (
            <InvoiceDelivery
              invoice={invoice}
              document={issued}
              clientEmail={context.customer.email}
              onSaved={onAdjusted}
            />
          )}
          {issued && (
            <InvoiceAdjustments
              invoice={invoice}
              context={context}
              onAdjusted={onAdjusted}
            />
          )}
          {issued && (
            <p>
              {t("Received amount")}<TermHelp term="received" /> ·{" "}
              {formatRate(invoice.received ?? 0, invoice.currencyCode)} ·{" "}
              {t("Outstanding")} ·{" "}
              {formatRate(
                invoice.outstanding ?? invoice.totalMinor!,
                invoice.currencyCode,
              )}
            </p>
          )}
          {issued && context.finance && (
            <InvoicePayments
              data={context.finance}
              invoice={invoice}
              onChanged={onAdjusted}
            />
          )}
          {issued ? (
            <p>
              {t(
                "Issued invoices are read-only. Linked time is billed.",
              )}
            </p>
          ) : (
            <>
              <div className="form-two">
                <label>
                  {t("Invoice language")}
                  <select
                    value={review.language}
                    onChange={(event) => {
                      const language = event.target.value;
                      if (isLocale(language)) edit({ language });
                    }}
                  >
                    <option value="en" lang="en">
                      English
                    </option>
                    <option value="de" lang="de">
                      Deutsch
                    </option>
                  </select>
                </label>
                <label>
                  {t("Issue date")}
                  <input type="date" value={review.date} readOnly />
                </label>
                <label>
                  {t("Service from")}
                  <input
                    type="date"
                    value={review.from}
                    max={review.date}
                    onChange={(e) => edit({ from: e.target.value })}
                  />
                </label>
                <label>
                  {t("Service to")}
                  <input
                    type="date"
                    value={review.to}
                    max={review.date}
                    min={review.from}
                    onChange={(e) => edit({ to: e.target.value })}
                  />
                </label>
                <label>
                  {t("Due date")}
                  <input
                    type="date"
                    min={review.date}
                    value={review.due}
                    onChange={(e) => edit({ due: e.target.value })}
                  />
                </label>
                <label>
                  {t("Agreed reductions not included in prices (optional)")}
                  <input
                    maxLength={500}
                    value={review.reductions}
                    onChange={(e) => edit({ reductions: e.target.value })}
                  />
                </label>
              </div>
              <div className="invoice-toolbar">
                <WorkspaceLink href="/business-profile/billing">
                  {t("Billing defaults")}
                </WorkspaceLink>
                <WorkspaceLink href="/business-profile">
                  {t("Business details")}
                </WorkspaceLink>
                <WorkspaceLink href="/business-profile/tax">
                  {t("Tax details")}
                </WorkspaceLink>
                <WorkspaceLink href="/clients">{t("Clients")}</WorkspaceLink>
              </div>
              {problem && (
                <p className="error-message" role="alert">
                  {errorText(problem)}
                </p>
              )}
            </>
          )}
          <div className="form-two">
            {[doc.seller, doc.buyer].map((p, k) => (
              <div key={k}>
                <strong>{p.name}</strong>
                <p>
                  {[
                    p.addressLine1,
                    p.addressLine2,
                    p.postalCode,
                    p.city,
                    p.country,
                    p.vatId,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
            ))}
          </div>
          <details className="invoice-transcript">
            <summary>{t("View invoice details as text")}</summary>
            <div lang={doc.language}>
              <p>
                {doc.labels.date} · {doc.date} · {doc.labels.due} · {doc.due}
              </p>
              <p>
                {doc.labels.service} · {doc.from} – {doc.to}
              </p>
              <p>
                {doc.seller.taxNumber &&
                  doc.labels.tax + " · " + doc.seller.taxNumber}
              </p>
              <ol>
                {invoice.lines.map((l, k) => (
                  <li key={l.id}>
                    {l.description} · {number(Number(l.quantity))}{" "}
                    {l.unit === "HOUR" ? doc.labels.hour : doc.labels.item} ×{" "}
                    {money(l.unitRateMinor)} · {doc.labels.net}{" "}
                    {money(l.amountMinor)} ·{" "}
                    {doc.notices[k] ||
                      (l.vatAmountMinor !== null
                        ? doc.labels.vat +
                          " " +
                          number(l.vatRateBasisPoints! / 100) +
                          "% " +
                          money(l.vatAmountMinor)
                        : "—")}
                  </li>
                ))}
              </ol>
              <p>
                {[doc.seller.accountHolder, doc.seller.iban, doc.seller.bic]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <p>{doc.reductions}</p>
              <p>{invoice.notes}</p>
            </div>
          </details>
          <p className="field-note">
            {t(
              "PDF downloads contain unencrypted business data. Keep a private copy of every issued PDF.",
            )}
          </p>
          {error && (
            <p className="error-message" role="alert">
              {errorText(error)}
            </p>
          )}
        </div>
        <div className="invoice-preview-panel">
          {url ? (
            <iframe
              title={t("Invoice preview")}
              className="invoice-preview"
              src={url + "#toolbar=0&navpanes=0&view=FitH"}
            />
          ) : (
            !error && <p role="status">{t("Preparing PDF…")}</p>
          )}
        </div>
        {!issued && (
          <div className="invoice-approval">
            {doc.buyer.countryCode === "DE" && (
              <p className="field-note">
                {t(
                  "For domestic B2B sales the general transition ends in 2026. In 2027 the turnover limit for the extension is EUR 800,000 in the previous year. Check any applicable exceptions before issuing.",
                )}
              </p>
            )}
            {invoice.lines.some(
              (l) => l.vatReasonCode === "OUTSIDE_GERMANY",
            ) && (
              <p className="field-note">
                {t(
                  "Confirm that the customer receives these services as a business outside the EU and the general place-of-supply rule in § 3a(2) UStG applies.",
                )}
              </p>
            )}
            <p>
              {t(
                "For completed professional services only. This PDF is not a structured e-invoice. Check whether a structured invoice is required and obtain consent for electronic PDF delivery.",
              )}
            </p>
            <label className="check-label">
              <input
                type="checkbox"
                checked={verified}
                disabled={!!problem || !url}
                onChange={(e) => setVerified(e.target.checked)}
              />
              {t(
                "I checked the parties, dates, services, tax treatment, payment details and invoice number. This format is permitted for this transaction.",
              )}
            </label>
            <div className="invoice-toolbar">
              {download}
              <button
                className="button primary"
                disabled={
                  !verified ||
                  !!problem ||
                  busy ||
                  !url ||
                  review.date !== berlinDay()
                }
                onClick={() => setConfirm(true)}
              >
                {t("Issue invoice")}
              </button>
            </div>
            {error && <p className="error-message">{errorText(error)}</p>}
            {problem && <p className="error-message">{errorText(problem)}</p>}
          </div>
        )}
      </div>
      {confirm && (
        <Dialog
          title={t("Issue {number}?", { number: doc.number })}
          onClose={() => {
            if (!busy) setConfirm(false);
          }}
        >
          <p>
            {t(
              "Issuing saves the encrypted original PDF, permanently locks the invoice and marks linked time as billed. No email will be sent.",
            )}
          </p>
          <div className="invoice-actions">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
              {t("Cancel")}
            </button>
            <button className="button primary" disabled={busy} onClick={issue}>
              {t(busy ? "Saving…" : "Confirm issue")}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
