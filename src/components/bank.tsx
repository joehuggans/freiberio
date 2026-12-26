/**
 * @file Statement list and entry point for import, matching and batch review. Filters
 * select visible rows. Reconciliation and tax status use the full unlocked ledger.
 * See docs/CODEBASE_READING_GUIDE.md.
 */

"use client";

import { lazy, Suspense, useImperativeHandle, useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  CircleDashed,
  FileSpreadsheet,
  Landmark,
  Upload,
  ListChecks,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { summary } from "@/lib/accounting";
import { BookkeepingTabs } from "./workspace-tabs";
import { workspacePaths } from "@/lib/routes";
import { ActionMenu } from "./action-menu";
import { BankRow, type InvoicePayment } from "./bank-row";
import { allocationIndex } from "./bank-split";
import { currencyDigits } from "@/lib/billing";
import { bankTotals } from "@/lib/bank";
import {
  bankBalances,
  directTypes,
  values,
  evidence,
  feeStatementIndex,
  type Expense,
  type Finance,
} from "@/lib/ledger";
import { type Actions } from "./finance-controls";
import { useFinanceDialogs } from "./finance-dialogs";
import { TaxNotice } from "./taxes";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";

const Profiles = lazy(() =>
  import("./import-profiles").then((m) => ({ default: m.Profiles })),
);
const ImportHistory = lazy(() => import("./import-history"));
const StatementImport = lazy(() => import("./statement-import"));

export type BankActions = Actions;

/**
 * Combine URL filters from tax links with local search and paging. After a CSV save,
 * clear restrictive filters so the newly imported rows can be found.
 */
export function Bank({
  data,
  refresh,
  resetFilters,
}: {
  resetFilters: React.Ref<() => void>;
  data: Finance;
  refresh: () => Promise<void>;
}) {
  const { rows: transactions, ledger: b } = data;
  const { t, dateLocale, formatRate } = useLanguage();
  const [receipt, setReceipt] =
    useState<import("@/lib/ledger").BankSaveResult>();
  const [importing, setImporting] = useState<"csv" | "profiles" | "history">();
  const { actions, dialog, feedback, openBank, startBatch } = useFinanceDialogs(
    data,
    refresh,
    (saved, result) => {
      if (saved) setReceipt(result);
      if (saved && importing === "csv")
        change({ account: "", category: "", month: "", search: "" });
      setImporting(undefined);
    },
  );
  const { busy } = actions;
  const searchParams = useSearchParams();
  const category = searchParams.get("category") ?? "";
  const requestedYear = searchParams.get("year") ?? "";
  const [fields, setFilter] = useState({ search: "", account: "", month: "" });
  // A year link must also follow forward/back navigation on the Bank page.
  const month = /^\d{4}$/.test(requestedYear) ? requestedYear : fields.month;
  const filter = useMemo(() => ({ ...fields, category, month }), [fields, category, month]);
  const taxPending = useMemo(() => summary(data, "").pending, [data]);
  const [sort, setSort] = useState("latest");
  const [expanded, setExpanded] = useState<string>();
  const [page, setPage] = useState(0);
  useImperativeHandle(resetFilters, () => () => {
    setFilter({ search: "", account: "", month: "" });
    setExpanded(undefined);
    setPage(0);
  }, []);
  const accounts = data.accounts ?? [];
  const months = useMemo(
    () =>
      [...new Set(transactions?.map((row) => row.date.slice(0, 7)))]
        .sort()
        .reverse(),
    [transactions],
  );
  const states = useMemo(() => {
    const used = bankBalances(b);
    const { index, expenses, linksByRow } = allocationIndex(b, t);
    const statementFor = feeStatementIndex(data);
    const proof = new Map(b.expenses.map((e) => [e.id, evidence(e, statementFor(index.draft(e)))]));
    const pendingExpenses = new Set(
      taxPending.filter((item) => item.kind === "expense").map((item) => item.id),
    );
    const reviewMatches = new Set(
      taxPending.filter((item) => item.kind === "bank").map((item) => item.id),
    );
    const feeIds = new Map(
      b.conversions.map((c) => [c.paymentId, c.feeExpense]),
    );
    const missingMatches = new Set(
      b.matches
        .filter((m) =>
          proof.get(feeIds.get(m.paymentId) ?? index.targets.get(m.paymentId)?.target ?? "") === "Missing evidence",
        )
        .map((m) => m.bankId),
    );
    for (const match of b.matches) {
      const target = index.targets.get(match.paymentId);
      const feeId = feeIds.get(match.paymentId);
      if ((target?.kind === "expense" && pendingExpenses.has(target.target)) ||
          (feeId && pendingExpenses.has(feeId))) reviewMatches.add(match.bankId);
    }
    const invoices = new Map(data.invoices.map((i) => [i.id, i]));
    const salesByRow = new Map<string, InvoicePayment[]>();
    const payments = new Map(b.payments.map((p) => [p.id, p]));
    const feesByRow = new Map<string, Expense>();
    for (const match of b.matches) {
      const target = index.targets.get(match.paymentId)!;
      if (target.kind === "invoice") {
        const sales = salesByRow.get(match.bankId) ?? [];
        sales.push({
          invoice: invoices.get(target.target)!,
          payment: payments.get(match.paymentId)!,
        });
        salesByRow.set(match.bankId, sales);
        const feeId = feeIds.get(match.paymentId);
        if (feeId) feesByRow.set(match.bankId, expenses.get(feeId)!);
      }
    }
    const direct = new Map(b.classifications.map((c) => [c.bankId, c]));
    return new Map(
      transactions.map((row) => {
        const amount = used.get(row.id) ?? 0;
        const c = direct.get(row.id);
        const remaining = Math.abs(row.amountMinor) - amount;
        const mixed = !!c && amount > c.amount;
        const label = mixed
          ? t("Business and personal")
          : c
            ? t(directTypes[c.kind])
            : amount
              ? t(row.amountMinor < 0 ? "Business expense" :
                salesByRow.get(row.id)?.[0]?.invoice.external ? "Invoice issued elsewhere" : "Issued invoice")
              : t("Unclassified");
        return [
          row.id,
          {
            label,
            direct: c,
            sales: salesByRow.get(row.id) ?? [],
            fee: feesByRow.get(row.id),
            proof,
            links: linksByRow.get(row.id) ?? [],
            remaining,
            mixed,
            amount,
            code:
              c?.kind ??
              (amount
                ? row.amountMinor < 0
                  ? "expense"
                  : "income"
                : "unclassified"),
            missing:
              missingMatches.has(row.id) ||
              (!!c &&
                [
                  "tax",
                  "small",
                  "standard",
                  "reduced",
                  "eu",
                  "domestic",
                  "export",
                ].includes(c.kind) &&
                !c.reference),
            review: reviewMatches.has(row.id),
            reference: c?.reference,
          },
        ];
      }),
    );
  }, [b, transactions, t, data, taxPending]);
  const rows = useMemo(() => {
    const query = filter.search.trim().toLowerCase();
    const size = (row: Finance["rows"][number]) =>
      Math.abs(row.amountMinor) / 10 ** currencyDigits(row.currencyCode);
    return (transactions ?? [])
      .filter(
        (row) =>
          (!filter.account || row.accountId === filter.account) &&
          (!filter.category ||
            (filter.category === "unfinished"
              ? states.get(row.id)!.remaining > 0
              : filter.category === "missing"
              ? states.get(row.id)?.missing
              : filter.category === "partial"
                ? !!states.get(row.id)?.amount &&
                  !!states.get(row.id)?.remaining
                : filter.category === "matched"
                  ? !states.get(row.id)?.remaining
                  : filter.category === "review"
                    ? states.get(row.id)?.review
                    : (filter.category === "income" &&
                        [
                          "standard",
                          "reduced",
                          "eu",
                          "domestic",
                          "export",
                          "small",
                        ].includes(states.get(row.id)!.code)) ||
                      (filter.category === "expense" &&
                        states.get(row.id)?.mixed) ||
                      states.get(row.id)?.code === filter.category)) &&
          row.date.startsWith(filter.month) &&
          (!query ||
            [
              row.description,
              row.externalId,
              row.reference ?? "",
              row.counterparty ?? "",
              states.get(row.id)?.label ?? "",
              states.get(row.id)?.reference ?? "",
              ...(states
                .get(row.id)
                ?.sales.flatMap(({ invoice }) => [
                  invoice.number,
                  invoice.client,
                ]) ?? []),
              states.get(row.id)?.fee?.reference ?? "",
              states.get(row.id)?.fee?.supplier ?? "",
              ...states
                .get(row.id)!
                .links.flatMap(({ expense, categories }) => [
                  expense.reference,
                  expense.supplier,
                  ...categories,
                ]),
            ].some((value) => value.toLowerCase().includes(query))),
      )
      .sort((a, b) =>
        sort === "oldest"
          ? a.date.localeCompare(b.date)
          : sort === "amount"
            ? size(b) - size(a)
            : b.date.localeCompare(a.date),
      );
  }, [transactions, filter, states, sort]);
  const outstanding = useMemo(
    () => rows.filter((r) => states.get(r.id)!.remaining > 0).map((r) => r.id),
    [rows, states],
  );
  const totals = useMemo(() => bankTotals(rows), [rows]);
  const unclassified = useMemo(
    () => rows.filter((row) => !states.get(row.id)?.amount).length,
    [rows, states],
  );
  const [showTotals, toggleTotals] = useState(false);
  const [showFilters, toggleFilters] = useState(false);
  const active = [filter.account, filter.category, filter.month].filter(
    Boolean,
  ).length;
  const pageSize = 25;
  const currentPage = Math.min(
    page,
    Math.max(0, Math.ceil(rows.length / pageSize) - 1),
  );
  function change(values: Partial<typeof filter>) {
    setPage(0);
    const { category: nextCategory, ...rest } = values;
    if (nextCategory !== undefined || rest.month !== undefined) {
      const url = new URL(window.location.href);
      if (nextCategory !== undefined) {
        if (nextCategory) url.searchParams.set("category", nextCategory);
        else url.searchParams.delete("category");
      }
      if (rest.month !== undefined) {
        if (rest.month.length === 4) {
          url.searchParams.set("year", rest.month);
          rest.month = "";
        } else url.searchParams.delete("year");
      }
      window.history.replaceState(null, "", url);
    }
    setFilter((previous) => ({ ...previous, ...rest }));
  }
  const importButton = (
    <div className="finance-actions bank-import-actions">
      <button
        className="button secondary small"
        disabled={busy}
        onClick={() => setImporting("history")}
      >
        {t("Import history")}
      </button>
      <button
        className="button secondary small"
        disabled={busy}
        onClick={() => setImporting("profiles")}
      >
        {t("Manage import profiles")}
      </button>
      <button
        className="button primary"
        disabled={!transactions || busy}
        onClick={() => setImporting("csv")}
      >
        <Upload size={17} aria-hidden />
        {t("Import CSV")}
      </button>
      <ActionMenu
        className="button secondary small bank-import-more"
        label={t("More")}
        showLabel
        disabled={busy}
        items={[
          { label: t("Import history"), run: () => setImporting("history") },
          { label: t("Manage import profiles"), run: () => setImporting("profiles") },
        ]}
      />
    </div>
  );
  return (
    <>
      <div className="page-heading bank-heading">
        <h1>{t("Bookkeeping")}</h1>
        {!!transactions?.length && importButton}
      </div>
      <BookkeepingTabs current={workspacePaths.bank} expenses={b.expenses.length} assets={b.assets.length} />
      {receipt?.imported != null && (
        <p role="status">
          {t("Imported {added} · skipped {skipped} · disputed {disputed}", {
            added: receipt.imported,
            skipped: receipt.skipped!,
            disputed: receipt.disputed!,
          })}
        </p>
      )}
      <TaxNotice data={data} pendingCount={taxPending.length} />
      {!transactions ? (
        <p role="status">{t("Loading…")}</p>
      ) : !transactions.length ? (
        <section className="home-card home-earnings bank-empty">
          <div className="bank-symbol">
            <Landmark size={32} aria-hidden />
          </div>
          <h2>{t("Import your first bank statement")}</h2>
          <p>
            {t(
              "Choose a CSV from your bank, match the columns and review the transactions before importing.",
            )}
          </p>
          {importButton}
          <small>
            <FileSpreadsheet size={16} aria-hidden />
            {t(
              "Your CSV stays in this browser. Transactions are saved encrypted.",
            )}
          </small>
        </section>
      ) : (
        <div
          className="bank-content bank-work"
          data-filters={showFilters}
          data-summary={showTotals}
        >
          <div className="bank-toggles">
            <button
              className="button secondary small"
              aria-controls="bank-summary"
              aria-expanded={showTotals}
              onClick={() => toggleTotals(!showTotals)}
            >
              {t("Summary")}
            </button>
            <button
              className="button secondary small"
              aria-controls="bank-filters bank-order"
              aria-expanded={showFilters}
              onClick={() => toggleFilters(!showFilters)}
            >
              {t("Filters")} ({active})
            </button>
          </div>
          <div id="bank-summary" className="bank-summary">
            {(["incoming", "outgoing"] as const).map((key) => {
              const Icon = key === "incoming" ? ArrowDownLeft : ArrowUpRight;
              return (
                <div key={key} className="home-card">
                  <h2>
                    <Icon size={19} aria-hidden />
                    {t(key === "incoming" ? "Money in" : "Money out")}
                  </h2>
                  <div>
                    {totals.length ? (
                      totals.map((total) => (
                        <strong key={total.currencyCode}>
                          {formatRate(total[key], total.currencyCode)}
                        </strong>
                      ))
                    ) : (
                      <strong>—</strong>
                    )}
                  </div>
                </div>
              );
            })}
            <div className="home-card home-earnings">
              <h2>
                <CircleDashed size={19} aria-hidden />
                {t("Needs classification")}
              </h2>
              <strong>{outstanding.length}</strong>
            </div>
          </div>
          <section className="home-card bank-list">
            <header className="home-card-heading">
              <h2>
                <Landmark size={19} aria-hidden />
                {t("Transactions")} ({rows.length})
                <TermHelp term="transaction" />
              </h2>
              <small>{t("Totals reflect the current filters.")}</small>
            </header>
            <div className="bank-filters">
              <input
                type="search"
                aria-label={t("Search transactions")}
                placeholder={t("Search transactions")}
                value={filter.search}
                onChange={(e) => change({ search: e.target.value })}
              />
              <div id="bank-filters">
                <select
                  aria-label={t("Bank account")}
                  value={filter.account}
                  onChange={(e) => change({ account: e.target.value })}
                >
                  <option value="">{t("All accounts")}</option>
                  {accounts.map(({ name, id }) => (
                    <option key={id} value={id}>
                      {name} · {id.slice(0, 8)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t("Filter by category")}
                  value={filter.category}
                  onChange={(e) => change({ category: e.target.value })}
                >
                  <option value="">{t("All categories")}</option>
                  <option value="unfinished">{t("Needs classification")}</option>
                  <option value="review">{t("Awaiting tax review")}</option>
                  <option value="missing">{t("Missing evidence")}</option>
                  <option value="partial">{t("Partially allocated")}</option>
                  <option value="matched">{t("Fully matched")}</option>
                  <option value="unclassified">{t("Unclassified")}</option>
                  <option value="expense">{t("Business expense")}</option>
                  <option value="income">{t("Business income")}</option>
                  {values(directTypes).map((v) => (
                    <option key={v} value={v}>
                      {t(directTypes[v])}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t("Booking month")}
                  value={filter.month}
                  onChange={(e) => change({ month: e.target.value })}
                >
                  <option value="">{t("All months")}</option>
                  {[...new Set(months.map((month) => month.slice(0, 4)))].map((year) => (
                    <option key={year} value={year}>{t("All of {year}", { year })}</option>
                  ))}
                  {months.map((month) => (
                    <option value={month} key={month}>
                      {new Date(month + "-01").toLocaleDateString(dateLocale, {
                        timeZone: "UTC",
                        month: "long",
                        year: "numeric",
                      })}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="bank-tools finance-total">
              <div id="bank-order" className="finance-actions">
                <select
                  aria-label={t("Sort by")}
                  value={sort}
                  onChange={(ev) => {
                    setPage(0);
                    setSort(ev.target.value);
                  }}
                >
                  <option value="latest">{t("Newest first")}</option>
                  <option value="oldest">{t("Oldest first")}</option>
                  <option value="amount">{t("Largest amount first")}</option>
                </select>
                {Object.values(filter).some(Boolean) && (
                  <button
                    className="button small secondary"
                    onClick={() =>
                      change({
                        account: "",
                        category: "",
                        month: "",
                        search: "",
                      })
                    }
                  >
                    {t("Clear filters")}
                  </button>
                )}
              </div>
              {outstanding.length > 0 && (
                <div className="finance-actions">
                  <small>
                    {t(
                      "{total} to finish · {open} unclassified, {partial} partial",
                      {
                        total: outstanding.length,
                        open: unclassified,
                        partial: outstanding.length - unclassified,
                      },
                    )}
                  </small>
                  <button
                    className="button small secondary"
                    disabled={busy}
                    onClick={() => startBatch(outstanding)}
                  >
                    <ListChecks size={17} aria-hidden />
                    {t("Start classifying")}
                  </button>
                </div>
              )}
            </div>
            {!rows.length && (
              <p className="empty-state">{t("No matches found")}</p>
            )}
            {rows.length > 0 && (
              <table className="bank-table" aria-label={t("Bank transactions")}>
                <thead>
                  <tr>
                    <th scope="col">{t("Counterparty")}</th>
                    <th
                      scope="col"
                      aria-sort={
                        sort === "latest"
                          ? "descending"
                          : sort === "oldest"
                            ? "ascending"
                            : "none"
                      }
                    >
                      <button
                        type="button"
                        title={t(
                          sort === "latest" ? "Oldest first" : "Newest first",
                        )}
                        onClick={() => {
                          setPage(0);
                          setSort(sort === "latest" ? "oldest" : "latest");
                        }}
                      >
                        {t("Date")}
                        {sort === "oldest" ? (
                          <ArrowUp size={15} aria-hidden />
                        ) : (
                          <ArrowDown size={15} aria-hidden />
                        )}
                      </button>
                    </th>
                    <th scope="col">{t("Classification")}</th>
                    <th
                      scope="col"
                      aria-sort={sort === "amount" ? "descending" : undefined}
                    >
                      {t("Total amount")}
                    </th>
                  </tr>
                </thead>
                {rows
                  .slice(currentPage * pageSize, (currentPage + 1) * pageSize)
                  .map((row) => (
                    <BankRow
                      key={row.id}
                      data={data}
                      row={row}
                      state={states.get(row.id)!}
                      actions={actions}
                      openBank={openBank}
                      expanded={expanded === row.id}
                      toggle={() =>
                        setExpanded(expanded === row.id ? undefined : row.id)
                      }
                    />
                  ))}
              </table>
            )}
            {rows.length > pageSize && (
              <div className="pagination">
                <button
                  className="button small secondary"
                  disabled={!currentPage}
                  onClick={() => setPage(currentPage - 1)}
                >
                  {t("Previous")}
                </button>
                {currentPage + 1} / {Math.ceil(rows.length / pageSize)}
                <button
                  className="button small secondary"
                  disabled={(currentPage + 1) * pageSize >= rows.length}
                  onClick={() => setPage(currentPage + 1)}
                >
                  {t("Next")}
                </button>
              </div>
            )}
          </section>
        </div>
      )}
      {importing && (
        <Suspense fallback={<p role="status">{t("Loading…")}</p>}>
          {importing === "history" ? (
            <ImportHistory actions={actions} data={data} />
          ) : importing === "profiles" ? (
            <Profiles
              actions={actions}
              accounts={accounts}
              profiles={b.profiles ?? []}
              revision={b.revision}
            />
          ) : (
            <StatementImport
              profiles={b.profiles ?? []}
              actions={actions}
              transactions={transactions ?? []}
              accounts={accounts}
              revision={b.revision}
            />
          )}
        </Suspense>
      )}
      {dialog}
      {feedback}
    </>
  );
}
