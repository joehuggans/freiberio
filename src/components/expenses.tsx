/**
 * @file Expense list and asset register over the unlocked ledger. Join bills to
 * payments and evidence by ID. The shared finance dialogs own edits.
 */

"use client";

import { useSearchParams } from "next/navigation";
import { workspacePaths } from "@/lib/routes";
import { BookkeepingTabs, assetRegisterPath } from "./workspace-tabs";
import { useState, useMemo } from "react";
import {
  Plus,
  ChevronDown,
  Wallet,
  CheckCheck,
  SlidersHorizontal,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import type { CurrencyCode } from "@/lib/billing";
import { statementParty } from "@/lib/bank";
import { berlinDay } from "@/lib/invoice-number";
import { expenseCategories } from "@/lib/expense-categories";
import {
  assetSchedule,
  impact,
  expensePreview,
  conversionFees,
  currentConfirmation,
  supported,
} from "@/lib/accounting";
import {
  indexLedger,
  evidence,
  receiptOptional,
  feeStatementIndex,
  newExpense,
  progress,
  type Finance,
} from "@/lib/ledger";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";

import { CategoryPicker } from "./category-picker";
import { reviewMessage } from "./finance-controls";
import { useFinanceDialogs } from "./finance-dialogs";
import { TaxNotice } from "./taxes";

const initial = {
  q: "",
  supplier: "",
  start: "",
  end: "",
  category: "",
  paid: "",
  matching: "",
  evidence: "",
  review: "",
};
const filters = {
  paid: [
    "Payment status",
    "Unpaid",
    "Partially paid",
    "Paid",
    "Paid but unreconciled",
  ],
  matching: [
    "Matching status",
    "Unmatched",
    "Partially matched",
    "Fully matched",
  ],
  evidence: [
    "Supporting documents",
    "Receipt uploaded",
    "Evidence stored externally",
    "Linked bank statement",
    "Fee statement kept separately",
    "Receipt optional",
    "Missing evidence",
    "Missing uploads",
  ],
  review: ["Review status", "Confirmed", "Needs review"],
} as const;

/**
 * Calculate payment progress and tax readiness separately. Clear the selection after
 * drawer actions so bulk review uses the refreshed records.
 */
export function Expenses({
  data,
  refresh,
}: {
  data: Finance;
  refresh: () => Promise<void>;
}) {
  const { t, formatDay: date, formatRate } = useLanguage();
  const [expanded, expand] = useState<string>();
  const assets = useSearchParams().get("view") === "assets";
  const [filter, setFilter] = useState(initial);
  const [filtersOpen, showFilters] = useState(false);
  const filterCount = Object.entries(filter).filter(
    ([k, v]) => k !== "q" && v,
  ).length;
  const [sort, setSort] = useState("date"),
    [asc, ascending] = useState(false);
  const [selected, select] = useState<string[]>([]),
    [page, setPage] = useState(0);
  const { actions, edit, dialog, feedback } = useFinanceDialogs(
    data,
    refresh,
    () => select([]),
  );
  const b = data.ledger;
  const indexLedgerData = useMemo(() => indexLedger(b), [b]);
  const fees = useMemo(() => conversionFees(data), [data]);
  const statementFor = useMemo(() => feeStatementIndex(data), [data]);
  const statements = useMemo(() => new Map(data.rows.map((row) => [row.id, row])), [data.rows]);
  const records = useMemo(
    () =>
      b.expenses.map((e) => {
        const d = indexLedgerData.draft(e);
        const p = progress(d.payments, e.total);
        const statement = statementFor(d);
        const linked = d.payments.flatMap((payment) => payment.links)
          .map((match) => statements.get(match.bankId))
          .filter((row) => row !== undefined);
        const original = linked.find((row) =>
          e.supplier === (row.counterparty || row.description).slice(0, 250),
        );
        const supplier = original ? statementParty(original.description, original.counterparty) : e.supplier;
        return {
          supplier,
          descriptions: [...new Set(linked.map((row) => row.description))],
          e: { ...e, confirmed: currentConfirmation(d) },
          d,
          p,
          preview: expensePreview(d, fees.get(e.id), statement),
          proof: evidence(e, statement),
          optional: receiptOptional(e, statement),
          labels: [
            ...new Set(
              e.items.map((i) => t(expenseCategories[i.category].label)),
            ),
          ].join(", "),
        };
      }),
    [b, t, indexLedgerData, fees, statements, statementFor],
  );
  function change(p: Partial<typeof initial>) {
    setFilter({ ...filter, ...p });
    setPage(0);
    select([]);
  }
  const rows = records
    .filter(
      ({ e, p, proof, optional, labels, supplier, descriptions }) =>
        (!filter.q ||
          [labels, supplier, e.supplier, e.reference, e.notes, ...descriptions]
            .join(" ")
            .toLowerCase()
            .includes(filter.q.toLowerCase())) &&
        (!filter.supplier || filter.supplier === supplier) &&
        (!filter.start || e.date >= filter.start) &&
        (!filter.end || e.date <= filter.end) &&
        (!filter.category ||
          e.items.some((i) => i.category === filter.category)) &&
        (!filter.paid ||
          (filter.paid === "Paid but unreconciled"
            ? p.status === "Paid" && p.open > 0
            : p.status === filter.paid)) &&
        (!filter.matching || filter.matching === p.matching) &&
        (!filter.evidence ||
          (filter.evidence === "Missing uploads"
            ? !e.documents.length && !optional
            : filter.evidence === proof)) &&
        (!filter.review || e.confirmed === (filter.review === "Confirmed")),
    )
    .sort(
      (a, b) =>
        (asc ? 1 : -1) *
        (sort === "amount"
          ? a.e.currency.localeCompare(b.e.currency) || a.e.total - b.e.total
          : sort === "supplier"
            ? a.supplier.localeCompare(b.supplier)
            : a.e.date.localeCompare(b.e.date)),
    );
  const totals = new Map<CurrencyCode, { bill: number; due: number }>();
  for (const { e, p } of rows) {
    const value = totals.get(e.currency) ?? { bill: 0, due: 0 };
    value.bill += e.total;
    value.due += p.remaining;
    totals.set(e.currency, value);
  }
  const eligible = rows
    .filter((r) => !r.e.confirmed && !r.preview.reasons.length)
    .map((x) => x.e.id);
  const missing = records.filter((r) => r.proof === "Missing evidence").length;
  const review = records.filter((r) => !r.e.confirmed).length;
  const ids = selected.filter((id) => eligible.includes(id));
  const index = Math.max(0, Math.min(page, Math.ceil(rows.length / 25) - 1));
  return (
    <>
      <div className="page-heading expenses-heading">
        <h1>{t("Bookkeeping")}</h1>
        <div className="new-expense-action">
          <button
            type="button"
            className="button primary"
            onClick={() =>
              edit({
                data,
                draft: {
                  expense: newExpense(data.status, berlinDay()),
                  assets: [],
                  payments: [],
                },
              })
            }
          >
            <Plus size={16} />
            {t("New expense")}
          </button>
          <TermHelp term="expense" />
        </div>
      </div>
      <BookkeepingTabs current={assets ? assetRegisterPath : workspacePaths.expenses} expenses={records.length} assets={b.assets.length} />
      <div className="bank-content expenses-page">
        {assets ? (
          <section className="home-card bank-list">
            <h2>{t("Asset register")}</h2>
            <p>{t("Schedules outside verified years are projections.")}</p>
            {!b.assets.length && (
              <p className="empty-state">{t("No assets yet.")}</p>
            )}
            {b.assets.map((a) => {
              const r = records.find((r) =>
                r.e.items.some((i) => i.id === a.itemId),
              )!;
              const item = r.e.items.find((i) => i.id === a.itemId)!;
              const cost = impact(item, r.e.status).cost;
              const m = (n: number) => formatRate(n, r.e.currency);
              return (
                <details key={a.id} className="finance-item">
                  <summary>
                    {a.name || t(expenseCategories[item.category].label)} ·{" "}
                    {date(a.date)} · {m(cost)} ·{" "}
                    {t(r.e.confirmed ? "Confirmed" : "Needs review")}
                  </summary>
                  {assetSchedule(a, cost).map((l) => (
                    <div className="finance-total" key={l.year}>
                      <strong>
                        {l.year}{" "}
                        {!supported(l.year + "-01-01") && t("Projection")}
                      </strong>
                      <span>
                        {t("Depreciation")} {m(l.amount)}
                      </span>
                      <span>
                        {t("Book value")} {m(l.remaining)}
                      </span>
                    </div>
                  ))}
                  <button
                    className="button small secondary"
                    onClick={() => edit({ data, draft: r.d })}
                  >
                    {t("Edit expense")}
                  </button>
                </details>
              );
            })}
          </section>
        ) : (
          <>
            <div className="expense-counts">
              <button
                type="button"
                className="expense-link"
                aria-pressed={filter.review === "Needs review"}
                onClick={() =>
                  change({
                    ...initial,
                    review:
                      filter.review === "Needs review" ? "" : "Needs review",
                  })
                }
              >
                {t(
                  review === 1
                    ? "1 expense to review"
                    : "{count} expenses to review",
                  { count: review },
                )}
              </button>
              <button
                type="button"
                className="expense-link"
                aria-pressed={filter.evidence === "Missing evidence"}
                onClick={() =>
                  change({
                    ...initial,
                    evidence:
                      filter.evidence === "Missing evidence"
                        ? ""
                        : "Missing evidence",
                  })
                }
              >
                {t("Missing evidence")} ({missing})
              </button>
              <TaxNotice data={data} compact />
            </div>
            {!records.length ? (
              <section className="home-card bank-empty">
                <div className="bank-symbol">
                  <Wallet />
                </div>
                <h2>{t("Record your first expense")}</h2>
                <p>
                  {t(
                    "Add a bill, record a cash payment or match a bank transaction later.",
                  )}
                </p>
              </section>
            ) : (
              <section className="home-card bank-list finance-stack">
                <div className="expense-search">
                  <input
                    type="search"
                    aria-label={t("Search expenses")}
                    placeholder={t("Search expenses")}
                    value={filter.q}
                    onChange={(ev) => change({ q: ev.target.value })}
                  />
                  <button
                    className="button secondary"
                    onClick={() => showFilters(!filtersOpen)}
                    aria-controls="expense-filters"
                    aria-expanded={filtersOpen}
                  >
                    <SlidersHorizontal size={16} aria-hidden />
                    {t("Filters")}
                    {filterCount > 0 && " (" + filterCount + ")"}
                  </button>
                </div>
                <div
                  className="finance-grid"
                  id="expense-filters"
                  hidden={!filtersOpen}
                >
                  <select
                    aria-label={t("Supplier")}
                    value={filter.supplier}
                    onChange={(ev) => change({ supplier: ev.target.value })}
                  >
                    <option value="">{t("All suppliers")}</option>
                    {[...new Set(records.map((r) => r.supplier))]
                      .sort()
                      .map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                  </select>
                  <CategoryPicker
                    expenses={b.expenses}
                    supplier={filter.supplier}
                    all
                    value={filter.category}
                    set={(category) => change({ category })}
                  />
                  {Object.entries(filters).map(([k, options]) => (
                    <select
                      key={k}
                      aria-label={t(options[0])}
                      value={filter[k as keyof typeof filters]}
                      onChange={(ev) => change({ [k]: ev.target.value })}
                    >
                      {options.map((v, i) => (
                        <option value={i ? v : ""} key={v}>
                          {t(v)}
                        </option>
                      ))}
                    </select>
                  ))}
                  <label>
                    {t("From")}
                    <input
                      type="date"
                      value={filter.start}
                      onChange={(ev) => change({ start: ev.target.value })}
                    />
                  </label>
                  <label>
                    {t("To")}
                    <input
                      type="date"
                      value={filter.end}
                      onChange={(ev) => change({ end: ev.target.value })}
                    />
                  </label>
                </div>
                <div className="finance-actions expense-sort">
                  <details className="expense-summary">
                    <summary>
                      {t("Summary")} ({rows.length})
                    </summary>
                    {(["bill", "due"] as const).map((key) => (
                      <div className="finance-total" key={key}>
                        <span>
                          {t(
                            key === "bill"
                              ? "Total expenses"
                              : "Outstanding payments",
                          )}
                          <TermHelp term={key === "bill" ? "expense" : "payment"} />
                        </span>
                        {[...totals].map(([currency, value]) => (
                          <strong key={currency}>
                            {formatRate(value[key], currency)}
                          </strong>
                        ))}
                        {!rows.length && "—"}
                      </div>
                    ))}
                  </details>
                  {(filterCount > 0 || filter.q) && (
                    <button
                      className="button small secondary"
                      onClick={() => change(initial)}
                    >
                      {t("Clear filters")}
                    </button>
                  )}
                  <div>
                    <select
                      value={sort}
                      aria-label={t("Sort by")}
                      onChange={(ev) => {
                        setSort(ev.target.value);
                        ascending(ev.target.value === "supplier");
                        setPage(0);
                      }}
                    >
                      <option value="date">{t("Date")}</option>
                      <option value="supplier">{t("Supplier")}</option>
                      <option value="amount">{t("Gross")}</option>
                    </select>
                    <button
                      type="button"
                      className="button secondary small"
                      aria-label={t(asc ? "Sort descending" : "Sort ascending")}
                      onClick={() => {
                        ascending(!asc);
                        setPage(0);
                      }}
                    >
                      {asc ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
                    </button>
                  </div>
                </div>
                {!!eligible.length && (
                  <div className="finance-actions">
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={ids.length === eligible.length}
                        onChange={(ev) =>
                          select(ev.target.checked ? eligible : [])
                        }
                      />
                      {t("Select eligible expenses")}
                    </label>
                    {!!ids.length && (
                      <button
                        className="button small primary"
                        disabled={actions.busy}
                        onClick={() =>
                          actions.save({
                            action: "confirm",
                            revision: b.revision,
                            ids,
                          })
                        }
                      >
                        <CheckCheck size={16} />
                        {t("Confirm selected")} ({ids.length})
                      </button>
                    )}
                  </div>
                )}
                {!rows.length && t("No matches found")}
                <div>
                  <div className="expense-head">
                    <span>{t("Supplier and category")}</span>
                    <span>{t("Date")}</span>
                    <span>{t("Status")}</span>
                    <span>{t("Amount")}</span>
                  </div>
                  {rows
                    .slice(index * 25, index * 25 + 25)
                    .map(({ e, d, p, labels, proof, preview, supplier, descriptions }) => {
                      const section =
                        proof === "Missing evidence"
                          ? "receipt"
                          : p.open > 0
                            ? "payment"
                            : !e.confirmed
                              ? "review"
                              : undefined;
                      const details = expanded === e.id;
                      return (
                        <article className="expense-row" key={e.id}>
                          <div className="expense-primary">
                            {eligible.includes(e.id) && (
                              <input
                                type="checkbox"
                                checked={ids.includes(e.id)}
                                aria-label={supplier}
                                onChange={(ev) =>
                                  select(
                                    ev.target.checked
                                      ? [...ids, e.id]
                                      : ids.filter((x) => x !== e.id),
                                  )
                                }
                              />
                            )}
                            <button
                              className="expense-toggle"
                              aria-label={t("Details for {name}", {
                                name: supplier,
                              })}
                              aria-expanded={details}
                              onClick={() => expand(details ? undefined : e.id)}
                            >
                              <ChevronDown size={16} aria-hidden />
                            </button>
                            <div>
                              <button
                                className="expense-link"
                                onClick={() => edit({ data, draft: d })}
                              >
                                {supplier}
                              </button>
                              <small>{labels}</small>
                            </div>
                          </div>
                          <time dateTime={e.date}>{date(e.date)}</time>
                          <div className="expense-state">
                            <span>
                              {p.remaining > 0
                                ? t("{amount} due", {
                                    amount: formatRate(p.remaining, e.currency),
                                  })
                                : t(p.status)}
                            </span>
                            {section && (
                              <button
                                className="expense-link"
                                onClick={() =>
                                  edit({ data, draft: d, section })
                                }
                              >
                                {t(
                                  section === "receipt"
                                    ? "Add invoice or receipt"
                                    : section === "payment"
                                      ? "Match payment"
                                      : "Review tax",
                                )}
                              </button>
                            )}
                          </div>
                          <strong>{formatRate(e.total, e.currency)}</strong>
                          {details && (
                            <div className="expense-issues">
                              {descriptions.map((description) => (
                                <span key={description}>{t("Statement description")} · {description}</span>
                              ))}
                              <span>
                                {t("Payment status")} · {t(p.status)}
                                {p.open > 0 &&
                                  " · " +
                                    t("{amount} unmatched", {
                                      amount: formatRate(p.open, e.currency),
                                    })}
                                <TermHelp term="payment" />
                              </span>
                              <span>
                                {t("Matching status")} · {t(p.matching)}
                                <TermHelp term="matching" />
                              </span>
                              <span>{t(proof)}<TermHelp term="receipt" /></span>
                              <span>
                                {t("Tax review")} ·{" "}
                                {t(e.confirmed ? "Confirmed" : "Needs review")}
                                <TermHelp term="review" />
                              </span>
                              {preview.reasons.map((reason) => (
                                <span className="posting-warning" key={reason}>
                                  {t(reviewMessage(reason))}
                                </span>
                              ))}
                              {d.expense.confirmed && !e.confirmed && (
                                <span className="posting-warning">
                                  {t(
                                    "Calculation rules changed. Review and confirm again.",
                                  )}
                                </span>
                              )}
                              <button
                                className="expense-link"
                                onClick={() => edit({ data, draft: d })}
                              >
                                {t("Edit expense")}
                              </button>
                              {d.payments.some((p) => p.method === "conversion") ? (
                                <span>{t("Reverse the bank conversion to change this fee or its payment.")}</span>
                              ) : (
                                <button
                                  type="button"
                                  className="expense-link"
                                  disabled={actions.busy}
                                  onClick={() => edit({ data, draft: d, section: "delete" })}
                                >
                                  {t("Delete expense")}
                                </button>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}
                </div>
                {rows.length > 25 && (
                  <div className="pagination">
                    <button
                      className="button secondary"
                      disabled={!index}
                      onClick={() => setPage(index - 1)}
                    >
                      {t("Previous")}
                    </button>
                    {index + 1}/{Math.ceil(rows.length / 25)}
                    <button
                      className="button secondary"
                      disabled={(index + 1) * 25 >= rows.length}
                      onClick={() => setPage(index + 1)}
                    >
                      {t("Next")}
                    </button>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
      {dialog}
      {feedback}
    </>
  );
}
