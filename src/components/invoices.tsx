/**
 * @file Browser invoice list, draft editor and transition to review. Pricing lives in
 * src/lib/invoices.ts. Local writes and tracked-time reservations belong to
 * src/lib/vault/invoices.ts.
 */

"use client";

import { berlinDay } from "@/lib/invoice-number";
import { InvoiceReview, QuickPdf } from "./invoice-review";
import { InvoiceDelivery } from "./invoice-delivery";
import type { ReviewContext } from "@/lib/invoice-issue";
import { refreshDeliveries, takeInvoiceEntries } from "@/lib/vault/client";
import { readLocal, writeLocal, type InvoiceEdit } from "@/lib/vault/local";
import { useLanguage } from "@/components/language-provider";
import { useRouter } from "next/navigation";
import { invoicePath } from "@/lib/routes";
import { WorkspaceLink } from "./navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Plus, ReceiptText, RefreshCw, Trash2 } from "lucide-react";
import type { Client } from "@/lib/types";
import { formatDuration, localDate } from "@/lib/types";
import { rateInput, type CurrencyCode } from "@/lib/billing";
import {
  calculateLine,
  calculateInvoiceLine,
  invoiceTotals,
  draftSchema,
  invoiceSubtotal,
  INVOICES_PER_PAGE,
  linesFromEntries,
  type Candidate,
  type DraftInput,
  type DraftInvoice,
  type EditorLine,
} from "@/lib/invoices";
import { SelectField } from "./select-field";
import { Dialog } from "./dialog";
import { InvoiceVatFields } from "./invoice-vat-fields";
import { vatRateInput } from "@/lib/vat";

type Editor = {
  id?: string;
  replacementOf?: string;
  version?: number;
  clientId: string;
  clientName: string;
  currencyCode: CurrencyCode;
  notes: string;
  lines: EditorLine[];
};

/**
 * Rebuild the editable fields from a saved draft, retaining the source entry
 * snapshots used for exact pricing.
 */
function fromInvoice(invoice: DraftInvoice): Editor {
  return {
    id: invoice.id,
    replacementOf: invoice.replacementOf,
    version: invoice.version,
    clientId: invoice.clientId,
    clientName: invoice.clientName,
    currencyCode: invoice.currencyCode,
    notes: invoice.notes,
    lines: invoice.lines.map((line) => ({
      id: line.id,
      key: line.id,
      description: line.description,
      quantity: line.quantity,
      unit: line.unit,
      unitRate: rateInput(line.unitRateMinor, invoice.currencyCode),
      vatRate: vatRateInput(line.vatRateBasisPoints),
      vatReason: line.vatReasonCode ?? "",
      vatReasonText: line.vatReasonText,
      sourceEntries: line.sourceEntries,
      entries: line.sourceEntries.map(({ id, updatedAt }) => ({
        id,
        updatedAt,
      })),
    })),
  };
}

/** Use the same input and price checks for an explicit save and an unsaved review. */
function validatedDraft(editor: Editor): DraftInput {
  const parsed = draftSchema.safeParse(editor);
  if (!parsed.success)
    throw new Error(
      parsed.error.issues[0]?.message || "Check the draft details.",
    );
  invoiceTotals(
    editor.lines.map((line) => calculateInvoiceLine(line, editor.currencyCode)),
  );
  return parsed.data;
}

/**
 * Dispatch an invoice request inside the unlocked browser. Surface a failed response
 * to the editor so its current values remain available.
 */
async function invoiceRequest(input: URLSearchParams | InvoiceEdit, signal?: AbortSignal) {
  const response = await (input instanceof URLSearchParams
    ? readLocal("invoices", input, signal)
    : writeLocal("invoices", input));
  if (response.status === 401) {
    window.location.assign("/signin");
    throw new Error("Please sign in.");
  }
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error || "Could not load or save invoices.");
  return result;
}

/**
 * Coordinate list, new and existing invoice routes. Keep editor changes separate from
 * the last saved baseline and from the document review.
 */
export function Invoices({
  clients,
  defaultCurrencyCode,
  mode,
  invoiceId,
  onChanged,
  onDirtyChange,
}: {
  clients: Client[];
  defaultCurrencyCode: CurrencyCode;
  mode: "list" | "new" | "edit";
  invoiceId?: string;
  onChanged: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const {
    t,
    errorText,
    dateLocale,
    formatRate,
    currencyOptions,
    number: numberValue,
  } = useLanguage();
  const router = useRouter();
  const [invoices, setInvoices] = useState<
    (DraftInvoice & { paid?: boolean })[]
  >([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState(() =>
    typeof window !== "undefined" && location.hash === "#invoice-checks"
      ? "tax"
      : "",
  );
  const [review, setReview] = useState<{
    invoice: DraftInvoice;
    context: ReviewContext;
    draft?: DraftInput;
  }>();
  const staged = useRef<ReturnType<typeof takeInvoiceEntries>>(undefined);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(1);
  const [listKey, setListKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<"load" | "save" | "review" | "delete" | "refresh">();
  const busy = pending !== undefined;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [baseline, setBaseline] = useState("");
  const [showPicker, setShowPicker] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [entriesError, setEntriesError] = useState("");
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [entriesKey, setEntriesKey] = useState(0);
  const [grouping, setGrouping] = useState<"PROJECT" | "ENTRY">("PROJECT");
  const [filterPeriod, setFilterPeriod] = useState(false);
  const [filterFrom, setFilterFrom] = useState(() => {
    const today = new Date();
    return localDate(new Date(today.getFullYear(), today.getMonth(), 1));
  });
  const [filterTo, setFilterTo] = useState(() => localDate(new Date()));
  const [deleteOpen, setDeleteOpen] = useState(false);
  const openRequest = useRef(0);
  const dirty = editor !== null && JSON.stringify(editor) !== baseline;

  async function refreshList() {
    setPending("refresh");
    try {
      if (await refreshDeliveries()) onChanged();
      setListKey((key) => key + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(undefined);
    }
  }

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (mode !== "list") return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timeout = setTimeout(
      () =>
        void invoiceRequest(
          new URLSearchParams({ page: String(page), q: query, status }),
          controller.signal,
        )
          .then((body) => {
            if (controller.signal.aborted) return;
            // A send can remove the last row from a filtered page. Keep
            // the remaining matches reachable even when the pager disappears.
            const lastPage = Math.max(1, Math.ceil(body.count / INVOICES_PER_PAGE));
            if (page > lastPage) {
              setPage(lastPage);
              return;
            }
            setInvoices(body.invoices);
            setCount(body.count);
          })
          .catch((e) => {
            if (!controller.signal.aborted) setError(e.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          }),
      query ? 200 : 0,
    );
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [page, listKey, mode, query, status]);
  useEffect(() => {
    if (mode === "edit" && invoiceId) void openInvoice(invoiceId);
    else if (mode === "new") newDraft();
    return () => {
      ++openRequest.current;
    };
  }, [mode, invoiceId]);
  const clientId = editor?.clientId,
    currencyCode = editor?.currencyCode;
  useEffect(() => {
    setCandidates([]);
    setSelected([]);
    setEntriesError("");
    if (!showPicker || !clientId) {
      setEntriesLoading(false);
      return;
    }
    const controller = new AbortController();
    const query = new URLSearchParams({ view: "entries", client: clientId });
    if (filterPeriod) {
      const from = new Date(filterFrom + "T00:00:00");
      const to = new Date(filterTo + "T00:00:00");
      if (
        !filterFrom ||
        !filterTo ||
        filterFrom > filterTo ||
        !Number.isFinite(from.getTime()) ||
        !Number.isFinite(to.getTime())
      ) {
        setEntriesError("Choose a valid date range.");
        setEntriesLoading(false);
        return;
      }
      to.setDate(to.getDate() + 1);
      query.set("from", from.toISOString());
      query.set("to", to.toISOString());
    }
    setEntriesLoading(true);
    invoiceRequest(query, controller.signal)
      .then((body) => setCandidates(body.entries))
      .catch((e) => {
        if (!controller.signal.aborted) setEntriesError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setEntriesLoading(false);
      });
    return () => controller.abort();
  }, [
    clientId,
    currencyCode,
    filterPeriod,
    filterFrom,
    filterTo,
    showPicker,
    entriesKey,
  ]);

  function discardAllowed() {
    return (
      !dirty || window.confirm(t("Discard unsaved invoice draft changes?"))
    );
  }
  function install(invoice: DraftInvoice) {
    const next = fromInvoice(invoice);
    setEditor(next);
    setBaseline(JSON.stringify(next));
    onDirtyChange(false);
    setSelected([]);
    setShowPicker(false);
    setFilterPeriod(false);
  }
  async function openInvoice(id: string) {
    const requestId = ++openRequest.current;
    setPending("load");
    setError("");
    setNotice("");
    try {
      const body = await invoiceRequest(new URLSearchParams({ id }));
      if (requestId === openRequest.current) {
        install(body.invoice);
        if (body.invoice.issued) setReview(body);
      }
    } catch (e) {
      if (requestId === openRequest.current) setError((e as Error).message);
    } finally {
      if (requestId === openRequest.current) setPending(undefined);
    }
  }

  /**
   * Recheck any time selection passed from the tracker. If an entry is missing,
   * already linked or in another currency, require a new selection.
   */
  function newDraft() {
    const next: Editor = {
      clientId: "",
      clientName: "",
      currencyCode: defaultCurrencyCode,
      notes: "",
      lines: [],
    };
    setEditor(next);
    setBaseline(JSON.stringify(next));
    setShowPicker(true);
    staged.current ??= takeInvoiceEntries();
    const selection = staged.current;
    if (selection) {
      const params = new URLSearchParams({
        view: "entries",
        client: selection.clientId,
      });
      selection.ids.forEach((id) => params.append("entry", id));
      const token = ++openRequest.current;
      setPending("load");
      invoiceRequest(params)
        .then(({ entries }: { entries: Candidate[] }) => {
          if (token !== openRequest.current) return;
          const client = clients.find((c) => c.id === selection.clientId);
          if (
            !client ||
            !entries.length ||
            entries.length !== selection.ids.length ||
            entries.some(
              (e) => e.invoiceId || e.currencyCode !== entries[0].currencyCode,
            )
          )
            throw new Error(
              "The selected time changed. Select the entries again.",
            );
          setEditor({
            ...next,
            clientId: client.id,
            clientName: client.name,
            currencyCode: entries[0].currencyCode,
            lines: linesFromEntries(entries, "ENTRY"),
          });
          setShowPicker(false);
        })
        .catch((e) => {
          if (token === openRequest.current) setError(e.message);
        })
        .finally(() => {
          if (token === openRequest.current) setPending(undefined);
        });
    }
    setFilterPeriod(false);
    setError("");
    setNotice("");
  }
  function change<K extends keyof Editor>(key: K, value: Editor[K]) {
    setEditor((current) => current && { ...current, [key]: value });
    setNotice("");
  }
  function changeLine(key: string, patch: Partial<EditorLine>) {
    if (editor)
      change(
        "lines",
        editor.lines.map((line) =>
          line.key === key ? { ...line, ...patch } : line,
        ),
      );
  }

  /**
   * Validate draft shape and totals before submitting. Install the returned version
   * as the new baseline and replace the creation URL after the first save.
   */
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!editor || busy) return;
    setError("");
    setNotice("");
    try {
      const draft = validatedDraft(editor);
      setPending("save");
      const body = await invoiceRequest({
        action: "save",
        ...draft,
      });
      install(body.invoice);
      if (mode === "new") router.replace(invoicePath(body.invoice.id));
      setListKey((key) => key + 1);
      setEntriesKey((key) => key + 1);
      setNotice("Draft saved. Linked time remains Billable.");
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(undefined);
    }
  }

  /**
   * Preview unsaved edits without replacing the editor baseline. For an untouched
   * saved draft, review its stored amounts so opening it cannot reprice it.
   */
  async function beginReview() {
    if (!editor || !editor.lines.length || busy) return;
    setPending("review");
    setError("");
    setNotice("");
    try {
      if (!editor.id || dirty) {
        const draft = validatedDraft(editor);
        const data = await invoiceRequest({ action: "preview", draft });
        setReview({ ...data, draft });
      } else {
        const data = await invoiceRequest(new URLSearchParams({ id: editor.id }));
        if (data.invoice.version !== editor.version && !data.invoice.issued)
          throw new Error("Reload the draft before saving.");
        setReview(data);
      }
      window.scrollTo(0, 0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(undefined);
    }
  }
  if (review)
    return (
      <InvoiceReview
        invoice={review.invoice}
        context={review.context}
        draft={review.draft}
        onBack={() => setReview(undefined)}
        onAdjusted={(data) => {
          setReview(data);
          onChanged();
        }}
        onIssued={(invoice) => {
          install(invoice);
          setReview({ invoice, context: review.context });
          if (mode === "new") router.replace(invoicePath(invoice.id));
          else void openInvoice(invoice.id);
          onChanged();
          window.scrollTo(0, 0);
        }}
      />
    );
  const addedIds = new Set(
    editor?.lines.flatMap((line) => line.entries.map((entry) => entry.id)) ||
      [],
  );
  const available = candidates.filter(
    (entry) =>
      !entry.invoiceId &&
      !addedIds.has(entry.id) &&
      entry.currencyCode === currencyCode,
  );
  const selectedAvailable = available.filter((entry) =>
    selected.includes(entry.id),
  );
  let total: number | null = null;
  let vatTotal: number | null = null;
  let grandTotal: number | null = null;
  const vatBreakdown = new Map<number, number>();
  let calculationError = "";
  if (editor) {
    try {
      total = invoiceSubtotal(
        editor.lines.map(
          (line) => calculateLine(line, editor.currencyCode).amountMinor,
        ),
      );
      const calculated = editor.lines.map((line) =>
        calculateInvoiceLine(line, editor.currencyCode),
      );
      const totals = invoiceTotals(calculated);
      vatTotal = totals.vatMinor;
      grandTotal = totals.totalMinor;
      if (vatTotal != null)
        for (const line of calculated) {
          const rate = line.vatRateBasisPoints!;
          vatBreakdown.set(
            rate,
            (vatBreakdown.get(rate) || 0) + line.vatAmountMinor!,
          );
        }
    } catch (e) {
      calculationError = (e as Error).message;
    }
  }
  return (
    <section className="invoices-section" aria-label={t("Invoices")}>
      {error && (
        <div className="error-message" role="alert">
          {errorText(error)}
        </div>
      )}
      {notice && (
        <p className="invoice-notice" role="status">
          {errorText(notice)}
        </p>
      )}
      {mode !== "list" && !editor ? (
        <div className="invoice-empty">
          {!error && <p role="status">{t("Loading invoice…")}</p>}
          <WorkspaceLink className="button secondary small" href="/invoices">
            {t("Back to invoices")}
          </WorkspaceLink>
        </div>
      ) : !editor ? (
        <>
          <div className="invoice-toolbar">
            <p>
              {t(count === 1 ? "{count} invoice" : "{count} invoices", {
                count,
              })}
            </p>
            <div className="invoice-actions">
              <button
                type="button"
                className="icon-button"
                aria-label={t("Refresh invoices")}
                disabled={busy || loading}
                onClick={() => void refreshList()}
              >
                <RefreshCw size={17} />
              </button>
              <WorkspaceLink className="button primary" href="/invoices/new">
                <Plus size={17} /> {t("New draft")}
              </WorkspaceLink>
            </div>
          </div>
          <div className="invoice-search">
            <input
              type="search"
              aria-label={t("Search by client or invoice number")}
              placeholder={t("Search by client or invoice number")}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
            <select
              aria-label={t("Invoice status")}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                if (
                  location.hash === "#invoice-checks" ||
                  e.target.value === "tax"
                )
                  history.replaceState(
                    history.state,
                    "",
                    e.target.value === "tax"
                      ? "#invoice-checks"
                      : location.pathname,
                  );
                setPage(1);
              }}
            >
              <option value="">{t("All invoices")}</option>
              <option value="draft">{t("Drafts")}</option>
              <option value="issued">{t("Issued")}</option>
              <option value="unrecorded">{t("No send recorded")}</option>
              <option value="sent">{t("Sent manually")}</option>
              <option value="email">{t("Sent by email")}</option>
              <option value="delayed">{t("Delayed")}</option>
              <option value="delivered">{t("Delivered")}</option>
              <option value="bounced">{t("Bounced")}</option>
              <option value="acknowledged">{t("Acknowledged by reply")}</option>
              <option value="pending">{t("Send status unknown")}</option>
              <option value="tax">{t("Invoice VAT checks")}</option>
              <option value="past">{t("Past due date")}</option>
            </select>
          </div>
          {loading ? (
            <p role="status">{t("Loading invoices…")}</p>
          ) : !invoices.length ? (
            <div className="invoice-empty">
              <ReceiptText size={30} />
              <h2>
                {t(
                  query || status ? "No matching invoices" : "No invoices yet",
                )}
              </h2>
              <p>
                {clients.length
                  ? t(
                      "Choose a client and add billable time or manual line items.",
                    )
                  : t("Add a client to start drafting invoices.")}
              </p>
            </div>
          ) : (
            <div className="invoice-list">
              <div className="invoice-columns">
                <span>
                  {t("Client")} · {t("Invoice number")}
                </span>
                <span>{t("Date")}</span>
                <span>{t("Status")}</span>
                <span>{t("Total including VAT")}</span>
              </div>
              {invoices.map((invoice) => {
                const issued = invoice.issued;
                const due = issued && !invoice.paid && !invoice.cancelled;
                const late = due && issued.due < berlinDay();
                return (
                  <article className="invoice-list-row" key={invoice.id}>
                    <div className="invoice-identity">
                      <h2>
                        <WorkspaceLink
                          className="invoice-title-button"
                          href={invoicePath(invoice.id)}
                        >
                          {issued?.buyer.name ?? invoice.clientName}
                        </WorkspaceLink>
                      </h2>
                      <details>
                        <summary>{issued?.number ?? t("Details")}</summary>
                        {issued && (
                          <p>
                            {t("Issued")} ·{" "}
                            {new Date(
                              issued.date + "T12:00",
                            ).toLocaleDateString(dateLocale)}
                          </p>
                        )}
                        {issued && !due && (
                          <p>
                            {t("Due date")} ·{" "}
                            {new Date(issued.due + "T12:00").toLocaleDateString(
                              dateLocale,
                            )}
                          </p>
                        )}
                        <p>
                          {t("Created")} ·{" "}
                          {new Date(invoice.createdAt).toLocaleString(
                            dateLocale,
                          )}
                        </p>
                        <p>
                          {t("Updated")} ·{" "}
                          {new Date(invoice.updatedAt).toLocaleString(
                            dateLocale,
                          )}
                        </p>
                      </details>
                      {issued && (
                        <InvoiceDelivery
                          compact
                          invoice={invoice}
                          document={issued}
                          clientEmail={
                            clients.find((client) => client.id === invoice.clientId)
                              ?.email ?? null
                          }
                          onSaved={() => {
                            setListKey((key) => key + 1);
                            onChanged();
                          }}
                        />
                      )}
                    </div>
                    <span className="invoice-relevant-date">
                      {t(due ? "Due date" : issued ? "Issued" : "Updated")} ·{" "}
                      {new Date(
                        issued
                          ? (due ? issued.due : issued.date) + "T12:00"
                          : invoice.updatedAt,
                      ).toLocaleDateString(dateLocale)}
                    </span>
                    <span
                      className={
                        invoice.paid
                          ? "bank-positive"
                          : late
                            ? "invoice-date-passed"
                            : "invoice-stage"
                      }
                    >
                      {t(
                        invoice.cancelled
                          ? "Cancelled"
                          : invoice.paid
                            ? "Paid"
                            : late
                              ? "Past due"
                              : issued
                                ? "Issued"
                                : "Draft",
                      )}
                    </span>
                    <div className="invoice-list-total">
                      <strong>
                        {formatRate(
                          invoice.totalMinor ?? invoice.subtotalMinor,
                          invoice.currencyCode,
                        )}
                      </strong>
                      {!!invoice.credit && (
                        <small className="warning-text">
                          {t("Credit to resolve")} ·{" "}
                          {formatRate(invoice.credit, invoice.currencyCode)}
                        </small>
                      )}
                      {invoice.outstanding != null && (
                        <small>
                          {t("Outstanding")} ·{" "}
                          {formatRate(
                            invoice.outstanding,
                            invoice.currencyCode,
                          )}
                        </small>
                      )}
                      {invoice.totalMinor == null && (
                        <small className="warning-text">{t("Before VAT · VAT not set")}</small>
                      )}
                    </div>
                    <div className="invoice-actions">
                      {invoice.issued && <QuickPdf invoice={invoice} />}
                      <WorkspaceLink
                        className="button secondary small"
                        href={invoicePath(invoice.id)}
                        aria-label={t(
                          invoice.issued
                            ? "Open invoice {name}"
                            : "Open draft {name}",
                          {
                            name: invoice.clientName,
                          },
                        )}
                      >
                        {t(invoice.issued ? "Open invoice" : "Open draft")}
                      </WorkspaceLink>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {count > INVOICES_PER_PAGE && (
            <div className="invoice-toolbar">
              <button
                className="button secondary small"
                disabled={page === 1 || loading}
                onClick={() => setPage((value) => value - 1)}
              >
                {t("Previous")}
              </button>
              <span>
                {t("Page {page} of {pages}", {
                  page,
                  pages: Math.ceil(count / INVOICES_PER_PAGE),
                })}
              </span>
              <button
                className="button secondary small"
                disabled={page * INVOICES_PER_PAGE >= count || loading}
                onClick={() => setPage((value) => value + 1)}
              >
                {t("Next")}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="invoice-toolbar">
            <WorkspaceLink className="button secondary small" href="/invoices">
              <ArrowLeft size={16} /> {t("Invoices")}
            </WorkspaceLink>
            <div className="invoice-actions">
              {editor.replacementOf && (
                <WorkspaceLink href={invoicePath(editor.replacementOf)}>
                  {t("Original invoice")}
                </WorkspaceLink>
              )}
              <span className="invoice-draft-badge">
                {t("Draft · not issued")}
              </span>
              {editor.id && (
                <>
                  <button
                    className="icon-button"
                    type="button"
                    title={t("Reload saved draft")}
                    aria-label={t("Reload saved draft")}
                    disabled={busy}
                    onClick={() => {
                      if (discardAllowed()) void openInvoice(editor.id!);
                    }}
                  >
                    <RefreshCw size={17} />
                  </button>
                  <button
                    className="icon-button danger"
                    type="button"
                    aria-label={t("Delete draft")}
                    disabled={busy}
                    onClick={() => setDeleteOpen(true)}
                  >
                    <Trash2 size={17} />
                  </button>
                </>
              )}
            </div>
          </div>
          <form className="invoice-editor" onSubmit={save}>
            <fieldset
              className="invoice-card invoice-heading-fields"
              disabled={busy}
            >
              <div className="form-two">
                <label>
                  {t("Client")}
                  <SelectField
                    aria-label={t("Invoice client")}
                    searchable
                    required
                    disabled={busy || !!editor.id || !!editor.lines.length}
                    value={editor.clientId}
                    placeholder={t("Select a client")}
                    options={clients.map((client) => ({
                      value: client.id,
                      label: `${client.name}${client.archived ? t(" (archived)") : ""}`,
                    }))}
                    onChange={(id) => {
                      const client = clients.find((item) => item.id === id);
                      if (client)
                        setEditor({
                          ...editor,
                          clientId: id,
                          clientName: client.name,
                          currencyCode: client.billingCurrency,
                        });
                    }}
                  />
                </label>
                <label>
                  {t("Currency")}
                  <SelectField
                    aria-label={t("Invoice currency")}
                    searchable
                    disabled={busy || !!editor.id || !!editor.lines.length}
                    value={editor.currencyCode}
                    options={currencyOptions}
                    onChange={(value) =>
                      change("currencyCode", value as CurrencyCode)
                    }
                  />
                </label>
              </div>
              {!editor.id && !!editor.lines.length && (
                <p className="field-note">
                  {t("Remove all lines to change the client or currency.")}
                </p>
              )}
            </fieldset>
            <section
              className="invoice-card invoice-time-picker"
              aria-label={t("Billable time")}
            >
              <div className="invoice-toolbar">
                <h2>{t("Billable time")}</h2>
                <button
                  type="button"
                  className="button secondary small"
                  disabled={busy || !editor.clientId}
                  onClick={() => setShowPicker((value) => !value)}
                >
                  {showPicker ? t("Hide entries") : t("Add tracked time")}
                </button>
              </div>
              {showPicker && (
                <>
                  <p className="field-note">
                    {t("Completed Billable entries for this client.")}
                  </p>
                  {!editor.clientId ? (
                    <p>{t("Select a client to find time entries.")}</p>
                  ) : (
                    <>
                      <label className="invoice-select-all">
                        <input
                          type="checkbox"
                          checked={filterPeriod}
                          disabled={busy}
                          onChange={(e) => setFilterPeriod(e.target.checked)}
                        />
                        {t("Filter by period")}
                      </label>
                      {filterPeriod && (
                        <div className="invoice-period-filter">
                          <div className="form-two">
                            <label>
                              {t("From")}
                              <input
                                type="date"
                                aria-label={t("Billable time from")}
                                disabled={busy}
                                value={filterFrom}
                                onChange={(e) => setFilterFrom(e.target.value)}
                              />
                            </label>
                            <label>
                              {t("To")}
                              <input
                                type="date"
                                aria-label={t("Billable time to")}
                                disabled={busy}
                                value={filterTo}
                                onChange={(e) => setFilterTo(e.target.value)}
                              />
                            </label>
                          </div>
                          <p className="field-note">
                            {t(
                              "Filters entry start dates in your device timezone.",
                            )}
                          </p>
                        </div>
                      )}
                      <div className="invoice-toolbar">
                        <label className="invoice-select-all">
                          <input
                            type="checkbox"
                            disabled={
                              busy || !available.length || entriesLoading
                            }
                            checked={
                              available.length > 0 &&
                              selectedAvailable.length === available.length
                            }
                            onChange={(e) =>
                              setSelected(
                                e.target.checked
                                  ? available.map((entry) => entry.id)
                                  : [],
                              )
                            }
                          />{" "}
                          {t("Select available ({count})", {
                            count: available.length,
                          })}
                        </label>
                        <button
                          className="icon-button"
                          type="button"
                          aria-label={t("Refresh available time")}
                          disabled={busy || entriesLoading}
                          onClick={() => setEntriesKey((key) => key + 1)}
                        >
                          <RefreshCw size={16} />
                        </button>
                      </div>
                      {entriesError && (
                        <p className="error-message" role="alert">
                          {errorText(entriesError)}
                        </p>
                      )}
                      {entriesLoading ? (
                        <p role="status">{t("Loading billable time…")}</p>
                      ) : !candidates.length && !entriesError ? (
                        <p>
                          {filterPeriod
                            ? t(
                                "No completed Billable entries in this date range.",
                              )
                            : t(
                                "No completed Billable entries for this client.",
                              )}
                        </p>
                      ) : (
                        <div className="invoice-candidates">
                          {candidates.map((entry) => {
                            const unavailable = entry.invoiceId
                              ? t("Already in a draft")
                              : addedIds.has(entry.id)
                                ? t("Added to this draft")
                                : entry.currencyCode !== editor.currencyCode
                                  ? t("Uses {currency}", {
                                      currency: entry.currencyCode,
                                    })
                                  : "";
                            return (
                              <label
                                className={`invoice-candidate ${unavailable ? "unavailable" : ""}`}
                                key={entry.id}
                              >
                                <input
                                  type="checkbox"
                                  aria-label={t("Include {description}", {
                                    description: entry.description,
                                  })}
                                  disabled={busy || !!unavailable}
                                  checked={
                                    selected.includes(entry.id) && !unavailable
                                  }
                                  onChange={(e) =>
                                    setSelected((ids) =>
                                      e.target.checked
                                        ? [...ids, entry.id]
                                        : ids.filter((id) => id !== entry.id),
                                    )
                                  }
                                />
                                <span className="invoice-candidate-work">
                                  <strong>{entry.description}</strong>
                                  <small>
                                    {entry.projectName} ·{" "}
                                    {new Date(
                                      entry.startedAt,
                                    ).toLocaleDateString(dateLocale)}
                                  </small>
                                </span>
                                <span className="invoice-candidate-numbers">
                                  <span>
                                    {formatDuration(entry.durationSeconds)}
                                  </span>
                                  <small className={entry.hourlyRateMinor == null ? "warning-text" : undefined}>
                                    {entry.hourlyRateMinor == null
                                      ? t("Rate required")
                                      : t("{rate} / hour", {
                                          rate: formatRate(
                                            entry.hourlyRateMinor,
                                            entry.currencyCode,
                                          ),
                                        })}
                                  </small>
                                </span>
                                {unavailable && (
                                  <span className="invoice-entry-flag">
                                    {unavailable}
                                  </span>
                                )}
                              </label>
                            );
                          })}
                        </div>
                      )}
                      <div className="invoice-add-time">
                        <label>
                          {t("Line grouping")}
                          <SelectField
                            aria-label={t("Line grouping")}
                            value={grouping}
                            disabled={busy}
                            options={[
                              {
                                value: "PROJECT",
                                label: t("Group by project"),
                              },
                              {
                                value: "ENTRY",
                                label: t("Individual time entries"),
                              },
                            ]}
                            onChange={(value) =>
                              setGrouping(value as "PROJECT" | "ENTRY")
                            }
                          />
                        </label>
                        <button
                          className="button secondary"
                          type="button"
                          disabled={busy || !selectedAvailable.length}
                          onClick={() => {
                            change("lines", [
                              ...editor.lines,
                              ...linesFromEntries(selectedAvailable, grouping),
                            ]);
                            setSelected([]);
                            setShowPicker(false);
                          }}
                        >
                          {t("Add selected ({count})", {
                            count: selectedAvailable.length,
                          })}
                        </button>
                      </div>
                    </>
                  )}
                </>
              )}
            </section>
            <section className="invoice-card" aria-label={t("Invoice lines")}>
              <div className="invoice-toolbar">
                <h2>{t("Invoice lines")}</h2>
                <button
                  className="button secondary small"
                  type="button"
                  disabled={busy || !editor.clientId}
                  onClick={() =>
                    change("lines", [
                      ...editor.lines,
                      {
                        key: crypto.randomUUID(),
                        description: "",
                        quantity: "1",
                        unit: "ITEM",
                        unitRate: "",
                        vatRate: "",
                        vatReason: "",
                        vatReasonText: "",
                        entries: [],
                        sourceEntries: [],
                      },
                    ])
                  }
                >
                  <Plus size={16} /> {t("Add manual line")}
                </button>
              </div>
              {!editor.lines.length && (
                <p>
                  {t(
                    "Add tracked time or a manual line to preview this draft.",
                  )}
                </p>
              )}
              <div className="invoice-lines">
                {editor.lines.map((line, index) => {
                  let amount: number | null = null;
                  try {
                    amount = calculateLine(
                      line,
                      editor.currencyCode,
                    ).amountMinor;
                  } catch {}
                  const tracked = line.sourceEntries.reduce(
                    (sum, entry) => sum + entry.durationSeconds,
                    0,
                  );
                  return (
                    <fieldset
                      className="invoice-line"
                      disabled={busy}
                      key={line.key}
                    >
                      <legend>
                        {t("Line {number}", { number: index + 1 })}
                      </legend>
                      <label className="invoice-line-description">
                        {t("Description")}
                        <textarea
                          aria-label={t("Line {number} description", {
                            number: index + 1,
                          })}
                          required
                          maxLength={2000}
                          rows={2}
                          value={line.description}
                          onChange={(e) =>
                            changeLine(line.key, {
                              description: e.target.value,
                            })
                          }
                        />
                      </label>
                      <label>
                        {t("Quantity")}
                        <input
                          aria-label={t("Line {number} quantity", {
                            number: index + 1,
                          })}
                          inputMode="decimal"
                          required
                          maxLength={20}
                          value={line.quantity}
                          onChange={(e) =>
                            changeLine(line.key, { quantity: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        {t("Unit")}
                        <SelectField
                          aria-label={t("Line {number} unit", {
                            number: index + 1,
                          })}
                          disabled={busy || !!line.entries.length}
                          value={line.unit}
                          options={[
                            { value: "HOUR", label: t("Hours") },
                            { value: "ITEM", label: t("Items") },
                          ]}
                          onChange={(value) =>
                            changeLine(line.key, {
                              unit: value as "HOUR" | "ITEM",
                            })
                          }
                        />
                      </label>
                      <label>
                        {t("Rate ({currency})", {
                          currency: editor.currencyCode,
                        })}
                        <input
                          aria-label={t("Line {number} rate", {
                            number: index + 1,
                          })}
                          inputMode="decimal"
                          required
                          maxLength={20}
                          value={line.unitRate}
                          onChange={(e) =>
                            changeLine(line.key, { unitRate: e.target.value })
                          }
                        />
                      </label>
                      <div className="invoice-line-amount">
                        <span>{t("Net amount")}</span>
                        <output
                          aria-label={t("Line {number} amount", {
                            number: index + 1,
                          })}
                        >
                          {amount == null
                            ? "—"
                            : formatRate(amount, editor.currencyCode)}
                        </output>
                      </div>
                      <button
                        type="button"
                        className="icon-button danger invoice-remove-line"
                        aria-label={t("Remove line {number}", {
                          number: index + 1,
                        })}
                        onClick={() =>
                          change(
                            "lines",
                            editor.lines.filter(
                              (item) => item.key !== line.key,
                            ),
                          )
                        }
                      >
                        <Trash2 size={17} />
                      </button>
                      <InvoiceVatFields
                        line={line}
                        number={index + 1}
                        disabled={busy}
                        onChange={(patch) => changeLine(line.key, patch)}
                      />
                      {!!line.sourceEntries.length && (
                        <details className="invoice-line-sources">
                          <summary>
                            {t(
                              line.sourceEntries.length === 1
                                ? "{count} linked entry · {time} tracked"
                                : "{count} linked entries · {time} tracked",
                              {
                                count: line.sourceEntries.length,
                                time: formatDuration(tracked),
                              },
                            )}
                          </summary>
                          <ul>
                            {line.sourceEntries.map((entry) => (
                              <li key={entry.id}>
                                <span>{entry.description}</span>
                                <small>
                                  {entry.projectName} ·{" "}
                                  {new Date(entry.startedAt).toLocaleDateString(
                                    dateLocale,
                                  )}{" "}
                                  · {formatDuration(entry.durationSeconds)}
                                </small>
                              </li>
                            ))}
                          </ul>
                          <p className="field-note">
                            {t(
                              "Unchanged quantities use the exact tracked seconds for calculation. Removing this line releases its time when you save.",
                            )}
                          </p>
                        </details>
                      )}
                    </fieldset>
                  );
                })}
              </div>
            </section>
            <div className="invoice-bottom">
              <label>
                {t("Notes (optional)")}
                <textarea
                  disabled={busy}
                  maxLength={2000}
                  rows={3}
                  value={editor.notes}
                  onChange={(e) => change("notes", e.target.value)}
                />
              </label>
              <div className="invoice-summary">
                <span>
                  {t("Net subtotal ({currency})", {
                    currency: editor.currencyCode,
                  })}
                </span>
                <output className="invoice-net-total">
                  {total == null ? "—" : formatRate(total, editor.currencyCode)}
                </output>
                {vatTotal == null ? (
                  <p className="warning-text">{t("VAT is not set on all lines.")}</p>
                ) : (
                  [...vatBreakdown].map(([rate, amount]) => (
                    <div className="invoice-tax-total" key={rate}>
                      <span>
                        {t("VAT {rate}%", { rate: numberValue(rate / 100) })}
                      </span>
                      <span>{formatRate(amount, editor.currencyCode)}</span>
                    </div>
                  ))
                )}
                <span>
                  {t("Total ({currency})", { currency: editor.currencyCode })}
                </span>
                <strong aria-live="polite">
                  {grandTotal == null
                    ? "—"
                    : formatRate(grandTotal, editor.currencyCode)}
                </strong>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy || !editor.lines.length}
                  onClick={beginReview}
                >
                  {pending === "review" ? t("Loading…") : t("Review & issue")}
                </button>
                {calculationError && (
                  <p className="invoice-calculation-note">
                    {errorText(calculationError)}
                  </p>
                )}
                <button
                  type="submit"
                  className="button primary"
                  disabled={busy || !editor.lines.length || !dirty}
                >
                  {pending === "save" ? t("Saving…") : t("Save draft")}
                </button>
              </div>
            </div>
          </form>
        </>
      )}
      {deleteOpen && editor?.id && (
        <Dialog
          title={t("Delete draft?")}
          onClose={() => {
            if (!busy) setDeleteOpen(false);
          }}
        >
          <p className="delete-text">
            {t(
              "Delete the draft for {name}? Its linked time will become available for another draft and will remain Billable.",
              { name: editor.clientName },
            )}
          </p>
          <div className="modal-footer">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setDeleteOpen(false)}
            >
              {t("Cancel")}
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={async () => {
                setPending("delete");
                setError("");
                try {
                  await invoiceRequest({
                    action: "delete",
                    id: editor.id,
                    version: editor.version,
                  });
                  setDeleteOpen(false);
                  setEditor(null);
                  setShowPicker(false);
                  onDirtyChange(false);
                  setListKey((key) => key + 1);
                  setPage(1);
                  setNotice(
                    "Draft deleted. Its linked time is available again.",
                  );
                  onChanged();
                  router.replace("/invoices");
                } catch (e) {
                  setDeleteOpen(false);
                  setError((e as Error).message);
                } finally {
                  setPending(undefined);
                }
              }}
            >
              {busy ? t("Deleting…") : t("Delete draft")}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
