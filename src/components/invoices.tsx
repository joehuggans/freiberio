"use client";
import { useRouter } from "next/navigation";
import { invoicePath } from "@/lib/routes";
import { WorkspaceLink } from "./navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Plus, ReceiptText, RefreshCw, Trash2 } from "lucide-react";
import type { Client } from "@/lib/types";
import { formatDuration, localDate } from "@/lib/types";
import {
  currencyOptions,
  formatRate,
  rateInput,
  type CurrencyCode,
} from "@/lib/billing";
import {
  calculateLine,
  calculateInvoiceLine,
  invoiceTotals,
  draftSchema,
  invoiceSubtotal,
  linesFromEntries,
  type Candidate,
  type DraftInvoice,
  type DraftSummary,
  type EditorLine,
} from "@/lib/invoices";
import { SelectField } from "./select-field";
import { Dialog } from "./dialog";
import { InvoiceVatFields } from "./invoice-vat-fields";
import { vatRateInput } from "@/lib/vat";

type Editor = {
  id?: string;
  version?: number;
  clientId: string;
  clientName: string;
  currencyCode: CurrencyCode;
  notes: string;
  lines: EditorLine[];
};
function fromInvoice(invoice: DraftInvoice): Editor {
  return {
    id: invoice.id,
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
async function api(path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(path, {
    cache: "no-store",
    signal,
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (response.status === 401) {
    window.location.assign("/signin");
    throw new Error("Please sign in.");
  }
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error || "Could not load or save invoices.");
  return result;
}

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
  const router = useRouter();
  const [invoices, setInvoices] = useState<DraftSummary[]>([]);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(1);
  const [listKey, setListKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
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

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (mode !== "list") return;
    const controller = new AbortController();
    setLoading(true);
    api(`/api/invoices?page=${page}`, undefined, controller.signal)
      .then((body) => {
        setInvoices(body.invoices);
        setCount(body.count);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, listKey, mode]);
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
    api("/api/invoices?" + query, undefined, controller.signal)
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
    return !dirty || window.confirm("Discard unsaved invoice draft changes?");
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
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await api("/api/invoices?id=" + encodeURIComponent(id));
      if (requestId === openRequest.current) install(body.invoice);
    } catch (e) {
      if (requestId === openRequest.current) setError((e as Error).message);
    } finally {
      if (requestId === openRequest.current) setBusy(false);
    }
  }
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
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!editor || busy) return;
    setError("");
    setNotice("");
    try {
      const parsed = draftSchema.safeParse(editor);
      if (!parsed.success)
        throw new Error(
          parsed.error.issues[0]?.message || "Check the draft details.",
        );
      invoiceTotals(
        editor.lines.map((line) =>
          calculateInvoiceLine(line, editor.currencyCode),
        ),
      );
      setBusy(true);
      const body = await api("/api/invoices", {
        action: "save",
        ...parsed.data,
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
      setBusy(false);
    }
  }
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
    <section className="invoices-section" aria-label="Invoice drafts">
      {error && (
        <div className="error-message" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <p className="invoice-notice" role="status">
          {notice}
        </p>
      )}
      {mode !== "list" && !editor ? (
        <div className="invoice-empty">
          {!error && <p role="status">Loading draft…</p>}
          <WorkspaceLink className="button secondary small" href="/invoices">
            Back to invoices
          </WorkspaceLink>
        </div>
      ) : !editor ? (
        <>
          <div className="invoice-toolbar">
            <p>
              {count} {count === 1 ? "draft" : "drafts"}
            </p>
            <div className="invoice-actions">
              <button
                type="button"
                className="icon-button"
                aria-label="Refresh drafts"
                disabled={busy || loading}
                onClick={() => setListKey((key) => key + 1)}
              >
                <RefreshCw size={17} />
              </button>
              <WorkspaceLink className="button primary" href="/invoices/new">
                <Plus size={17} /> New draft
              </WorkspaceLink>
            </div>
          </div>
          {loading ? (
            <p role="status">Loading drafts…</p>
          ) : !invoices.length ? (
            <div className="invoice-empty">
              <ReceiptText size={30} />
              <h2>No invoice drafts yet</h2>
              <p>
                {clients.length
                  ? "Choose a client and add billable time or manual line items."
                  : "Add a client to start drafting invoices."}
              </p>
            </div>
          ) : (
            <div className="invoice-list">
              {invoices.map((invoice) => (
                <article className="invoice-list-row" key={invoice.id}>
                  <div>
                    <span className="invoice-draft-badge">Draft</span>
                    <h2>
                      <WorkspaceLink
                        className="invoice-title-button"
                        href={invoicePath(invoice.id)}
                      >
                        {invoice.clientName}
                      </WorkspaceLink>
                    </h2>
                    <p>
                      Created {new Date(invoice.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="invoice-list-total">
                    <strong>
                      {formatRate(
                        invoice.totalMinor ?? invoice.subtotalMinor,
                        invoice.currencyCode,
                      )}
                    </strong>
                    <small>
                      {invoice.totalMinor == null
                        ? "Before VAT · VAT not set"
                        : "Including VAT"}
                    </small>
                    <span>
                      Updated {new Date(invoice.updatedAt).toLocaleDateString()}
                    </span>
                  </div>
                  <WorkspaceLink
                    className="button secondary small"
                    href={invoicePath(invoice.id)}
                    aria-label={`Open draft ${invoice.title}`}
                  >
                    Open draft
                  </WorkspaceLink>
                </article>
              ))}
            </div>
          )}
          {count > 25 && (
            <div className="invoice-toolbar">
              <button
                className="button secondary small"
                disabled={page === 1 || loading}
                onClick={() => setPage((value) => value - 1)}
              >
                Previous
              </button>
              <span>
                Page {page} of {Math.ceil(count / 25)}
              </span>
              <button
                className="button secondary small"
                disabled={page * 25 >= count || loading}
                onClick={() => setPage((value) => value + 1)}
              >
                Next
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="invoice-toolbar">
            <WorkspaceLink className="button secondary small" href="/invoices">
              <ArrowLeft size={16} /> Drafts
            </WorkspaceLink>
            <div className="invoice-actions">
              <span className="invoice-draft-badge">Draft · not issued</span>
              {editor.id && (
                <>
                  <button
                    className="icon-button"
                    type="button"
                    title="Reload saved draft"
                    aria-label="Reload saved draft"
                    disabled={busy}
                    onClick={() => {
                      if (discardAllowed()) void openInvoice(editor.id!);
                    }}
                  >
                    <RefreshCw size={17} />
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label="Delete draft"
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
                  Client
                  <SelectField
                    aria-label="Invoice client"
                    searchable
                    required
                    disabled={busy || !!editor.id || !!editor.lines.length}
                    value={editor.clientId}
                    placeholder="Select a client"
                    options={clients.map((client) => ({
                      value: client.id,
                      label: `${client.name}${client.archived ? " (archived)" : ""}`,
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
                  Currency
                  <SelectField
                    aria-label="Invoice currency"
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
                  Remove all lines to change the client or currency.
                </p>
              )}
            </fieldset>
            <section
              className="invoice-card invoice-time-picker"
              aria-label="Billable time"
            >
              <div className="invoice-toolbar">
                <h2>Billable time</h2>
                <button
                  type="button"
                  className="button secondary small"
                  disabled={busy || !editor.clientId}
                  onClick={() => setShowPicker((value) => !value)}
                >
                  {showPicker ? "Hide entries" : "Add tracked time"}
                </button>
              </div>
              {showPicker && (
                <>
                  <p className="field-note">
                    Completed Billable entries for this client.
                  </p>
                  {!editor.clientId ? (
                    <p>Select a client to find time entries.</p>
                  ) : (
                    <>
                      <label className="invoice-select-all">
                        <input
                          type="checkbox"
                          checked={filterPeriod}
                          disabled={busy}
                          onChange={(e) => setFilterPeriod(e.target.checked)}
                        />
                        Filter by period
                      </label>
                      {filterPeriod && (
                        <div className="invoice-period-filter">
                          <div className="form-two">
                            <label>
                              From
                              <input
                                type="date"
                                aria-label="Billable time from"
                                disabled={busy}
                                value={filterFrom}
                                onChange={(e) => setFilterFrom(e.target.value)}
                              />
                            </label>
                            <label>
                              To
                              <input
                                type="date"
                                aria-label="Billable time to"
                                disabled={busy}
                                value={filterTo}
                                onChange={(e) => setFilterTo(e.target.value)}
                              />
                            </label>
                          </div>
                          <p className="field-note">
                            Filters entry start dates in your device timezone.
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
                          Select available ({available.length})
                        </label>
                        <button
                          className="icon-button"
                          type="button"
                          aria-label="Refresh available time"
                          disabled={busy || entriesLoading}
                          onClick={() => setEntriesKey((key) => key + 1)}
                        >
                          <RefreshCw size={16} />
                        </button>
                      </div>
                      {entriesError && (
                        <p className="error-message" role="alert">
                          {entriesError}
                        </p>
                      )}
                      {entriesLoading ? (
                        <p role="status">Loading billable time…</p>
                      ) : !candidates.length && !entriesError ? (
                        <p>
                          {filterPeriod
                            ? "No completed Billable entries in this date range."
                            : "No completed Billable entries for this client."}
                        </p>
                      ) : (
                        <div className="invoice-candidates">
                          {candidates.map((entry) => {
                            const unavailable = entry.invoiceId
                              ? "Already in a draft"
                              : addedIds.has(entry.id)
                                ? "Added to this draft"
                                : entry.currencyCode !== editor.currencyCode
                                  ? `Uses ${entry.currencyCode}`
                                  : "";
                            return (
                              <label
                                className={`invoice-candidate ${unavailable ? "unavailable" : ""}`}
                                key={entry.id}
                              >
                                <input
                                  type="checkbox"
                                  aria-label={`Include ${entry.description}`}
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
                                    ).toLocaleDateString()}
                                  </small>
                                </span>
                                <span className="invoice-candidate-numbers">
                                  <span>
                                    {formatDuration(entry.durationSeconds)}
                                  </span>
                                  <small>
                                    {entry.hourlyRateMinor == null
                                      ? "Rate required"
                                      : `${formatRate(entry.hourlyRateMinor, entry.currencyCode)} / hour`}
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
                          Line grouping
                          <SelectField
                            aria-label="Line grouping"
                            value={grouping}
                            disabled={busy}
                            options={[
                              { value: "PROJECT", label: "Group by project" },
                              {
                                value: "ENTRY",
                                label: "Individual time entries",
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
                          Add selected ({selectedAvailable.length})
                        </button>
                      </div>
                    </>
                  )}
                </>
              )}
            </section>
            <section className="invoice-card" aria-label="Invoice lines">
              <div className="invoice-toolbar">
                <h2>Invoice lines</h2>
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
                  <Plus size={16} /> Add manual line
                </button>
              </div>
              {!editor.lines.length && (
                <p>Add tracked time or a manual line to preview this draft.</p>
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
                      <legend>Line {index + 1}</legend>
                      <label className="invoice-line-description">
                        Description
                        <textarea
                          aria-label={`Line ${index + 1} description`}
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
                        Quantity
                        <input
                          aria-label={`Line ${index + 1} quantity`}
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
                        Unit
                        <SelectField
                          aria-label={`Line ${index + 1} unit`}
                          disabled={busy || !!line.entries.length}
                          value={line.unit}
                          options={[
                            { value: "HOUR", label: "Hours" },
                            { value: "ITEM", label: "Items" },
                          ]}
                          onChange={(value) =>
                            changeLine(line.key, {
                              unit: value as "HOUR" | "ITEM",
                            })
                          }
                        />
                      </label>
                      <label>
                        Rate ({editor.currencyCode})
                        <input
                          aria-label={`Line ${index + 1} rate`}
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
                        <span>Net amount</span>
                        <output aria-label={`Line ${index + 1} amount`}>
                          {amount == null
                            ? "—"
                            : formatRate(amount, editor.currencyCode)}
                        </output>
                      </div>
                      <button
                        type="button"
                        className="icon-button invoice-remove-line"
                        aria-label={`Remove line ${index + 1}`}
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
                            {line.sourceEntries.length} linked{" "}
                            {line.sourceEntries.length === 1
                              ? "entry"
                              : "entries"}{" "}
                            · {formatDuration(tracked)} tracked
                          </summary>
                          <ul>
                            {line.sourceEntries.map((entry) => (
                              <li key={entry.id}>
                                <span>{entry.description}</span>
                                <small>
                                  {entry.projectName} ·{" "}
                                  {new Date(
                                    entry.startedAt,
                                  ).toLocaleDateString()}{" "}
                                  · {formatDuration(entry.durationSeconds)}
                                </small>
                              </li>
                            ))}
                          </ul>
                          <p className="field-note">
                            Unchanged quantities use the exact tracked seconds
                            for calculation. Removing this line releases its
                            time when you save.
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
                Notes (optional)
                <textarea
                  disabled={busy}
                  maxLength={2000}
                  rows={3}
                  value={editor.notes}
                  onChange={(e) => change("notes", e.target.value)}
                />
              </label>
              <div className="invoice-summary">
                <span>Net subtotal ({editor.currencyCode})</span>
                <output className="invoice-net-total">
                  {total == null ? "—" : formatRate(total, editor.currencyCode)}
                </output>
                {vatTotal == null ? (
                  <p>VAT is not set on all lines.</p>
                ) : (
                  [...vatBreakdown].map(([rate, amount]) => (
                    <div className="invoice-tax-total" key={rate}>
                      <span>VAT {vatRateInput(rate)}%</span>
                      <span>{formatRate(amount, editor.currencyCode)}</span>
                    </div>
                  ))
                )}
                <span>Total ({editor.currencyCode})</span>
                <strong aria-live="polite">
                  {grandTotal == null
                    ? "—"
                    : formatRate(grandTotal, editor.currencyCode)}
                </strong>
                <p>This draft cannot be issued or sent yet.</p>
                {calculationError && (
                  <p className="invoice-calculation-note">{calculationError}</p>
                )}
                <button
                  type="submit"
                  className="button primary"
                  disabled={busy || !editor.lines.length || !dirty}
                >
                  {busy ? "Saving…" : "Save draft"}
                </button>
              </div>
            </div>
          </form>
        </>
      )}
      {deleteOpen && editor?.id && (
        <Dialog
          title="Delete draft?"
          onClose={() => {
            if (!busy) setDeleteOpen(false);
          }}
        >
          <p className="delete-text">
            Delete the draft for {editor.clientName}? Its linked time will
            become available for another draft and will remain Billable.
          </p>
          <div className="modal-footer">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setDeleteOpen(false)}
            >
              Cancel
            </button>
            <button
              className="button primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await api("/api/invoices", {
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
                  setBusy(false);
                }
              }}
            >
              {busy ? "Deleting…" : "Delete draft"}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
