/**
 * @file Reporting overview and tax review queue over the unlocked ledger.
 * src/lib/tax-overview.ts supplies the figures. See docs/accounting.md for supported
 * years, worksheet mappings and known limitations.
 */

"use client";

import { useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { statementParty } from "@/lib/bank";
import {
  ArrowRight,
  CalendarDays,
  CalendarRange,
  ChartNoAxesCombined,
  ChevronDown,
  ClipboardList,
  Info,
  Pencil,
  TriangleAlert,
} from "lucide-react";
import {
  summary,
  type Field,
  type TaxReview,
  type TaxSource,
} from "@/lib/accounting";
import {
  annualBalance,
  invoiceChecks,
  invoiceCheckPath,
  taxOverview,
  transactionReviewItems,
  type TaxFields,
} from "@/lib/tax-overview";
import { reportingRules, rulesForYear } from "@/lib/tax-rules";
import { taxSettingsOn } from "@/lib/profile-history";
import { berlinDay } from "@/lib/invoice-number";
import { bankClassificationPath, profilePaths, taxReviewPath, taxViewPath } from "@/lib/routes";
import type { Finance } from "@/lib/ledger";
import type { Message } from "@/lib/i18n";
import { useFinanceDialogs } from "./finance-dialogs";
import { reviewMessage } from "./finance-controls";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";
import { formatVatPeriod } from "@/lib/vat-period";
import { WorkspaceTabs } from "./workspace-tabs";
import { WorkspaceLink } from "./navigation";

type OpenRecord = (record: TaxSource) => void;
type Report = ReturnType<typeof taxOverview>;

function ReviewCount({ count }: { count: number }) {
  const { t } = useLanguage();
  return (
    <>
      {t(
        count === 1
          ? "1 item requires tax review"
          : "{count} items require tax review",
        { count },
      )}
    </>
  );
}

function InvoiceCheck({ count }: { count: number }) {
  const { t } = useLanguage();
  return t(
    count === 1
      ? "Check VAT timing for 1 outstanding invoice."
      : "Check VAT timing for {count} outstanding invoices.",
    { count },
  );
}

/**
 * Show pending tax work alongside separate invoice checks. A caller that already
 * computed the pending count can reuse it here.
 */
export function TaxNotice({
  data,
  compact = false,
  pendingCount,
}: {
  data: Finance;
  compact?: boolean;
  pendingCount?: number;
}) {
  const { t } = useLanguage();
  const { count, checks } = useMemo(
    () => ({
      count: pendingCount ?? summary(data, "").pending.length,
      checks: invoiceChecks(data),
    }),
    [data, pendingCount],
  );
  const invoices = checks.length,
    invoiceHref = invoiceCheckPath(checks);
  if (compact)
    return (
      <>
        {!!count && (
          <WorkspaceLink
            className="expense-link all-review"
            href={taxReviewPath}
          >
            {t(count === 1 ? "1 tax item" : "All {count} tax items", { count })}
          </WorkspaceLink>
        )}
        {!count && !!invoices && (
          <WorkspaceLink
            className="expense-link invoice-check"
            href={invoiceHref}
          >
            {t(
              invoices === 1 ? "Review 1 invoice" : "Review {count} invoices",
              { count: invoices },
            )}
          </WorkspaceLink>
        )}
      </>
    );
  if (!count)
    return invoices ? (
      <WorkspaceLink className="tax-notice invoice-check" href={invoiceHref}>
        <Info size={17} aria-hidden />
        <span>
          <InvoiceCheck count={invoices} />{" "}
          <strong>{t("View invoices")}</strong>
        </span>
        <ArrowRight size={16} aria-hidden />
      </WorkspaceLink>
    ) : null;
  return (
    <WorkspaceLink
      className="tax-notice"
      href={taxReviewPath}
    >
      <TriangleAlert size={17} aria-hidden />
      <span>
        <ReviewCount count={count} /> · <strong>{t("View details")}</strong>
      </span>
      <ArrowRight size={16} aria-hidden />
    </WorkspaceLink>
  );
}

const forms = {
  EÜR: {
    title: "Income tax",
    Icon: ChartNoAxesCombined,
    prepare: "Prepare EÜR",
    name: "Anlage EÜR",
    help: reportingRules.help.EÜR,
  },
  UStVA: {
    title: "VAT returns",
    Icon: CalendarDays,
    prepare: "Prepare VAT return",
    name: "UStVA",
    help: reportingRules.help.UStVA,
  },
  "USt 2 A": {
    title: "Annual VAT return",
    Icon: CalendarRange,
    prepare: "Prepare annual VAT return",
    name: "USt 2 A",
    help: reportingRules.help["USt 2 A"],
  },
} as const;

/**
 * Let the user trace each worksheet field back to its dated contributions. The
 * frequency can be resolved per day when settings changed during the year.
 */
function TaxCard({
  frequency,
  form,
  fields,
  open,
  vat,
  selector,
  children,
}: {
  frequency: Finance["vatFrequency"] | ((day: string) => Finance["vatFrequency"]);
  form: Field["form"];
  fields: TaxFields;
  open: OpenRecord;
  vat?: NonNullable<Report["annual"]>["totals"];
  selector?: ReactNode;
  children: ReactNode;
}) {
  const { t, formatRate, formatDay, dateLocale } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const { title, prepare, Icon, name, help } = forms[form];
  const detailsId = useId();
  return (
    <section className="home-card tax-card" aria-label={t(title)}>
      <header className="home-card-heading">
        <h2>
          <Icon size={20} aria-hidden />
          {t(title)}
        </h2>
        {selector}
        <button
          className="button secondary small"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => setExpanded(!expanded)}
        >
          {t(prepare)} <ChevronDown size={16} aria-hidden />
        </button>
      </header>
      {children}
      <div id={detailsId} hidden={!expanded} className="tax-details">
        {expanded && (
          <>
            <h3>
              {t("Detailed calculations")} · {name}
            </h3>
            {vat && (
              <p>
                {t(
                  "VAT on sales uses whole euros of taxable turnover at each rate. The estimate adds {sales} on sales and {reverse} under reverse charge, then deducts {input} of input VAT.",
                  {
                    sales: formatRate(vat.sales, "EUR"),
                    reverse: formatRate(vat.reverse, "EUR"),
                    input: formatRate(vat.input, "EUR"),
                  },
                )}
              </p>
            )}
            {form === "EÜR" && fields.length > 0 && (
              <p>
                {t(
                  "Profit includes VAT received and paid. Private withdrawals and owner contributions have no effect on profit.",
                )}
              </p>
            )}
            <p>
              {t(
                "Confirmed amounts before form rounding. Select a line to see the records behind it. Nothing is submitted to ELSTER.",
              )}
            </p>
            {!fields.length && <p>{t("No reviewed amounts yet.")}</p>}
            {fields.map((f) => (
              <details className="tax-field" key={f.field}>
                <summary>
                  <span>
                    {t(reportingRules.fieldDescription(f))}
                    <small>
                      {name} · {t("Line {line}", { line: f.line })} ·{" "}
                      <span>{t("Kz {field}", { field: f.field })}</span>
                    </small>
                  </span>
                  <strong>{formatRate(f.amount, "EUR")}</strong>
                </summary>
                {f.contributions.map((c, index) => (
                  <button
                    key={index}
                    className="tax-contribution"
                    onClick={() => open(c)}
                  >
                    <span>
                      {c.label} {c.difference && t("Exchange difference")}
                    </span>
                    <span>
                      {form === "EÜR" ? formatDay(c.date) : formatVatPeriod(c.date, typeof frequency === "function" ? frequency(c.date) : frequency, dateLocale)}
                      {" · "}{formatRate(c.amount, "EUR")}
                    </span>
                    <ArrowRight size={15} aria-hidden />
                  </button>
                ))}
              </details>
            ))}
            <a
              className="expense-link"
              target="_blank"
              rel="noreferrer"
              href={
                "https://www.elster.de/eportal/helpGlobal?themaGlobal=" + help
              }
            >
              {t("ELSTER guidance for {form}", { form: name })}
            </a>
          </>
        )}
      </div>
    </section>
  );
}

/** Keep unavailable worksheet values visibly distinct from a calculated zero. */
function Figure({ label, value }: { label: Message; value?: number | null }) {
  const { t, formatRate } = useLanguage();
  return (
    <div>
      <dt>{t(label)}</dt>
      <dd>{value == null ? "—" : formatRate(value, "EUR")}</dd>
    </div>
  );
}

function Period({
  value,
  choose,
}: {
  value: string;
  choose: (period: string) => void;
}) {
  const { t, dateLocale } = useLanguage();
  return (
    <select
      aria-label={t("VAT period")}
      value={value}
      onChange={(ev) => choose(ev.target.value)}
    >
      <optgroup label={t("Quarterly")}>
        {[1, 2, 3, 4].map((q) => (
          <option key={q} value={"Q" + q}>
            {t("Quarter {number}", { number: q })}
          </option>
        ))}
      </optgroup>
      <optgroup label={t("Monthly")}>
        {Array.from({ length: 12 }, (_, i) => (
          <option key={i} value={String(i + 1).padStart(2, "0")}>
            {new Date(reportingRules.year, i, 1).toLocaleDateString(dateLocale, {
              month: "long",
            })}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

/**
 * Use the sign of net VAT to choose payable or refundable. Display its magnitude and
 * keep the collected amount separate from the estimate.
 */
function PeriodFigures({ period }: { period: NonNullable<Report["period"]> }) {
  const { t, formatRate } = useLanguage();
  const { totals, collected } = period;
  return (
    <>
      <dl className="tax-figures">
        <Figure
          label={totals && totals.net < 0 ? "VAT refundable" : "VAT payable"}
          value={totals && Math.abs(totals.net)}
        />
      </dl>
      {!totals && <p>{t("No confirmed VAT entries for this period.")}</p>}
      {(totals || !!collected) && (
        <details className="tax-arithmetic">
          <summary>{t("VAT calculation")}</summary>
          <dl className="tax-figures">
            <Figure
              label={"VAT collected"}
              value={totals || collected ? collected : null}
            />
            {!!totals?.reverse && (
              <Figure label={"Reverse charge VAT"} value={totals.reverse} />
            )}
            <Figure label={"Deductible input VAT"} value={totals?.input} />
          </dl>
          {totals && collected !== totals.sales && (
            <p>
              {t(
                "VAT on reported sales is {amount}. It can differ from VAT collected because of dates, exchange rates or rounding.",
                { amount: formatRate(totals.sales, "EUR") },
              )}
            </p>
          )}
        </details>
      )}
    </>
  );
}

/**
 * Use the entered advance amount only for this view's annual balance estimate. This
 * input does not create a tax payment in the ledger.
 */
function AnnualFigures({ report }: { report: Report }) {
  const { t, formatRate } = useLanguage();
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const { declared, balance } = annualBalance(report, text);
  const totals = report.annual?.totals;
  const invalid = !!text.trim() && declared === null;
  return (
    <>
      <dl className="tax-figures">
        <Figure
          label={
            totals && totals.net < 0
              ? "Annual refund before advances"
              : "Annual VAT before advances"
          }
          value={totals && Math.abs(totals.net)}
        />
        <div>
          <dt>{t("VAT advance declarations")}</dt>
          <dd>
            <button
              className="expense-link"
              onClick={() => setEditing(!editing)}
              aria-label={
                declared === null
                  ? undefined
                  : t("Edit advance declarations of {amount}", {
                      amount: formatRate(declared, "EUR"),
                    })
              }
              aria-expanded={editing}
              aria-controls="tax-advances"
            >
              {declared === null
                ? t("Enter total")
                : formatRate(declared, "EUR")}
              <Pencil size={14} aria-hidden />
            </button>
          </dd>
        </div>
        <Figure
          label={
            balance !== null && balance < 0
              ? "Estimated refund"
              : "Outstanding balance"
          }
          value={balance === null ? null : Math.abs(balance)}
        />
      </dl>
      <div id="tax-advances" hidden={!editing}>
        <label>
          {t("Declared or assessed advances (EUR)")}
          <input
            autoComplete="off"
            value={text}
            aria-invalid={invalid}
            aria-describedby="advance-note"
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <p id="advance-note">
          {t(
            "Include special advances and subtract declared refunds. Use a minus sign for a net refund. Enter zero only if confirmed. This amount stays on this page until you leave.",
          )}
        </p>
        {invalid && (
          <p role="alert">
            {t("Enter a euro amount such as 1,234.56 or -1,234.56.")}
          </p>
        )}
      </div>
      {!totals ? (
        <p>{t("No confirmed VAT entries for this year.")}</p>
      ) : (
        balance === null && (
          <p>
            {t(
              report.incomplete
                ? "The balance is unavailable while records are missing or under review."
                : "Enter the declared total to estimate the balance. Bank payments alone cannot establish it.",
            )}
          </p>
        )
      )}
    </>
  );
}

const reviewGroups = {
  evidence: "Check expense evidence",
  confirm: "Review and confirm",
  separate: "Review separately",
} as const;

type Group = keyof typeof reviewGroups;

// Keep the original explanations and count every source only once. Resolve
// explicit reporting limitations before suggesting a missing receipt as a fix.
const separateReasons = new Set<Message>([
  "No verified rules for this tax year.",
  "Check the tax treatment.",
  "Automatic reporting is unavailable for this currency or transaction. Record it here and report it separately.",
  "Foreign purchases are for reconciliation only. EUR valuations cannot enable reporting.",
  "Automatic GBP reporting requires one VAT treatment on a regular VAT invoice settled in EUR.",
  "Review the year-end allocation for recurring payments.",
  "Check advance payments separately.",
  "Check the reason for no VAT. Freiberio can’t complete tax review for imports or other special cases.",
  "Check the foreign VAT on the invoice. Freiberio can’t include purchases with foreign VAT in the tax preview.",
  "Check the reverse charge treatment. Freiberio can’t include domestic reverse charge purchases in the tax preview.",
  "Check the income tax deduction limit in advanced settings. Restricted deductions require separate reporting.",
  "Check partial input VAT entitlement.",
  "Check the expense category. Freiberio can’t include this category in the tax preview.",
  "Review the sale, tax period and valuations separately.",
]);

/**
 * Give each record one queue group. A reporting limitation takes priority over
 * missing evidence and routine confirmation.
 */
function groupFor(item: TaxReview): Group {
  if (item.reasons.some((reason) => separateReasons.has(reason)))
    return "separate";
  return item.reasons.includes("Missing evidence") ||
    item.reasons.includes("Confirm that you kept the fee statement or add evidence.") ? "evidence" : "confirm";
}

function ReviewGroup({
  group,
  items,
  open,
  expanded,
}: {
  group: Group;
  items: TaxReview[];
  open: OpenRecord;
  expanded: boolean;
}) {
  const { t, formatDay } = useLanguage();
  const [limit, setLimit] = useState(25);
  return (
    <details className="review-group" id={"review-" + group} open={expanded}>
      <summary>
        {t(reviewGroups[group])} ({items.length})
      </summary>
      {items.slice(0, limit).map((item) => (
        <button
          className="tax-review-row"
          key={item.kind + item.id}
          onClick={() => open(item)}
        >
          <span>
            <strong>
              {item.label || t(item.kind === "expense" ? "Expense" : "Bank")}
            </strong>
            <small> · {formatDay(item.date)}</small>
            {item.reasons.map((reason) => (
              <span key={reason}>{t(reviewMessage(reason))}</span>
            ))}
          </span>
          <span>
            {t(item.kind === "expense" ? "Edit expense" : "Open transaction")}{" "}
            <ArrowRight size={16} aria-hidden />
          </span>
        </button>
      ))}
      {items.length > limit && (
        <button
          className="button small secondary"
          onClick={() => setLimit(limit + 25)}
        >
          {t("Show more")}
        </button>
      )}
    </details>
  );
}

function ReviewList({
  items,
  open,
  groupId,
  invoices,
  invoiceHref,
}: {
  items: TaxReview[];
  open: OpenRecord;
  groupId?: string;
  invoices: number;
  invoiceHref: string;
}) {
  const { t } = useLanguage();
  const groups = (Object.keys(reviewGroups) as Group[])
    .map((group) => ({
      group,
      rows: items.filter((i) => groupFor(i) === group),
    }))
    .filter(({ rows }) => rows.length);
  return (
    <section id="review" tabIndex={-1} className="home-card tax-review">
      <header className="home-card-heading">
        <h2>
          <ClipboardList size={20} aria-hidden />
          {t("Tax review")} ({items.length})
          <TermHelp term="review" />
        </h2>
      </header>
      {!!invoices && (
        <WorkspaceLink
          href={invoiceHref}
          className="expense-link invoice-check"
        >
          <InvoiceCheck count={invoices} /> {t("View invoices")}
        </WorkspaceLink>
      )}
      {!items.length && <p>{t("No saved records are waiting for tax review.")}</p>}
      {groups.map(({ group, rows }, index) => (
        <ReviewGroup
          group={group}
          key={group}
          items={rows}
          open={open}
          expanded={groups.some((g) => "review-" + g.group === groupId) ? groupId === "review-" + group : index === 0}
        />
      ))}
    </section>
  );
}

/**
 * Select the report year and VAT period from the URL. A transaction link narrows the
 * review queue to the relevant sources, which can span multiple records.
 */
export function Taxes({
  data,
  refresh,
  review,
  resetFilters,
}: {
  resetFilters: React.Ref<() => void>;
  data: Finance;
  refresh: () => Promise<void>;
  review: boolean;
}) {
  const { t, formatCurrency, formatDay } = useLanguage();
  const router = useRouter();
  const params = useSearchParams();
  const [fragment, setFragment] = useState(() => window.location.hash.slice(1));
  useImperativeHandle(resetFilters, () => () => setFragment(""), []);
  const { open, dialog, feedback } = useFinanceDialogs(data, refresh);
  // Save only view preferences on this history entry. Recompute the records
  // from the unlocked snapshot each time the user returns.
  const [view] = useState(
    () =>
      window.history.state?.taxView as
        | {
            scroll: number;
            groups: string[];
          }
        | undefined,
  );

  /**
   * Before following an invoice link, attach open groups and scroll position to this
   * history entry so Back can restore the queue.
   */
  function rememberView(event: React.MouseEvent) {
    if (
      !(event.target instanceof Element) ||
      !event.target.closest('a[href^="/invoices"]')
    )
      return;
    const groups = Array.from(
      document.querySelectorAll(".review-group[open]"),
      (el) => el.id,
    );
    history.replaceState(
      {
        ...history.state,
        taxView: {
          groups,
          scroll: window.scrollY,
        },
      },
      "",
    );
  }
  const today = berlinDay();
  const requestedYear = params.get("year");
  const year = requestedYear && /^\d{4}$/.test(requestedYear) ? Number(requestedYear) : reportingRules.year;
  const reference = today.startsWith(year + "-") ? today : year + "-12-31";
  const month = reference.slice(5, 7);
  const { vatStatus, vatFrequency } = taxSettingsOn(data, reference);
  const requestedPeriod = params.get("period") ?? "";
  const period = /^(?:0[1-9]|1[0-2]|Q[1-4])$/.test(requestedPeriod)
    ? requestedPeriod
    : vatFrequency === "MONTHLY" ? month : "Q" + Math.ceil(+month / 3);
  const report = useMemo(() => taxOverview(data, period, year), [data, period, year]);
  const { income, annual, pending, unmatchedSales, invoiceHref } = report;
  const years = report.years.includes(year) ? report.years : [...report.years, year].sort((a, b) => b - a);
  const allYears = review && (!requestedYear || params.get("scope") === "all");
  const supported = !!rulesForYear(year);
  const relevant = useMemo(() => pending.filter((item) => item.years.includes(year)), [pending, year]);
  const bankCount = report.toClassify.filter((row) => row.date.slice(0, 4) === String(year)).length;
  const transactionId = review && fragment.startsWith("transaction-")
    ? fragment.slice("transaction-".length) : undefined;
  const transaction = transactionId ? data.rows.find((row) => row.id === transactionId) : undefined;
  const items = useMemo(() => {
    if (transactionId !== undefined) return transactionReviewItems(data, pending, transactionId);
    return allYears ? pending : relevant;
  }, [data, pending, relevant, allYears, transactionId]);
  const overviewHref = taxViewPath(false, String(year), period);
  const reviewHref = taxViewPath(true, String(year), period, allYears);
  const outstandingTasks = (
    <>
      {bankCount > 0 && (
        <WorkspaceLink href={bankClassificationPath(String(year))}>
          {t(bankCount === 1 ? "Classify 1 bank transaction" : "Classify {count} bank transactions", { count: bankCount })}
        </WorkspaceLink>
      )}
      {relevant.length > 0 && (
        <WorkspaceLink href={reviewHref}>
          <ReviewCount count={relevant.length} />
        </WorkspaceLink>
      )}
    </>
  );
  function setScope(value: string) {
    history.replaceState(null, "", taxViewPath(review, value === "all" ? String(year) : value, period, value === "all"));
    setFragment("");
  }
  function choose(value: string) {
    history.replaceState(null, "", taxViewPath(false, String(year), value));
  }
  useEffect(() => {
    function follow() {
      const target = location.hash.slice(1);
      if (target === "review-bank") {
        router.replace(bankClassificationPath(new URLSearchParams(location.search).get("year")));
        return;
      }
      const legacyGroup = Object.keys(reviewGroups).some((g) => target === "review-" + g);
      if (!review && (target === "review" || legacyGroup)) {
        router.replace(taxReviewPath + location.search + (legacyGroup ? "#" + target : ""));
      } else setFragment(target);
    }
    follow();
    window.addEventListener("hashchange", follow);
    window.addEventListener("popstate", follow);
    return () => {
      window.removeEventListener("hashchange", follow);
      window.removeEventListener("popstate", follow);
    };
  }, [review, router]);

  // Open a unique pending record once. With a split, let the user choose the bill
  // or bank classification. Closing or saving the drawer must not reopen it.
  const visited = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (visited.current === transactionId) return;
    visited.current = transactionId;
    if (transaction && items.length === 1) open(items[0]);
  }, [transactionId, transaction, items, open]);
  useEffect(() => {
    if (!view) {
      if (review && Object.keys(reviewGroups).some((g) => fragment === "review-" + g)) {
        const target = document.getElementById(fragment);
        target?.querySelector("summary")?.focus({ preventScroll: true });
        target?.scrollIntoView();
      }
      return;
    }
    const frame = requestAnimationFrame(() => {
      for (const group of document.querySelectorAll<HTMLDetailsElement>(".review-group"))
        group.open = view.groups.includes(group.id);
      window.scrollTo(0, view.scroll);
    });
    return () => cancelAnimationFrame(frame);
  }, [view, review, fragment]);
  return (
    <>
      <div className="page-heading tax-heading">
        <h1>{t("Taxes")}</h1>
        <label>
          {t("Tax year")}
          <select
            value={allYears ? "all" : String(year)}
            onChange={(event) => setScope(event.target.value)}
          >
            {review && <option value="all">{t("All years")}</option>}
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
      </div>
      <WorkspaceTabs label={t("Taxes")} current={review ? reviewHref : overviewHref} links={[
        { label: "Overview", href: overviewHref },
        { label: "Tax review", href: reviewHref },
      ]} />
      <div className="bank-content taxes" onClickCapture={rememberView}>
        {review ? (
          <>
            {transactionId !== undefined && (
              <div className="home-card tax-transaction">
                <div>
                  <strong>{transaction ? statementParty(transaction.description, transaction.counterparty) : t("Transaction unavailable")}</strong>
                  {transaction && <p>{formatDay(transaction.date)} · {formatCurrency(transaction.amountMinor, transaction.currencyCode)}</p>}
                </div>
                <button className="button small secondary" onClick={() => setScope("all")}>
                  {t("Show all review records")}
                </button>
              </div>
            )}
            <ReviewList
              invoices={transactionId === undefined && (supported || allYears) ? report.invoiceChecks : 0}
              invoiceHref={invoiceHref}
              items={items}
              open={open}
              groupId={fragment}
            />
          </>
        ) : (
          <>
            {data.ledger.adjustments?.map((a) => (
              <WorkspaceLink
                className="tax-notice"
                key={a.id}
                href={
                  "/invoices/" +
                  encodeURIComponent(a.originalId) +
                  "#adjust-" +
                  a.id
                }
              >
                {a.number} · {a.originalNumber} · {a.date} ·{" "}
                {t(
                  "Review the original and adjustment periods separately. No automatic VAT correction.",
                )}
              </WorkspaceLink>
            ))}
            {!supported ? (
              <div className="tax-notice tax-outstanding">
                <TriangleAlert size={18} aria-hidden />
                <div>
                  {t(
                    "Calculations are only available for {year}. Review records for other years separately.",
                    { year: reportingRules.year },
                  )}
                  {outstandingTasks}
                </div>
              </div>
            ) : (
              <>
                <div className="tax-caption">
                  <p>
                    {t("Estimates from confirmed records across all accounts.")}
                  </p>
                  {report.incomplete && (
                    <div className="tax-notice tax-outstanding">
                      <TriangleAlert size={17} aria-hidden />
                      <div>
                        <strong>{t("Totals are incomplete.")}</strong>
                        {outstandingTasks}
                        {unmatchedSales && (
                          <WorkspaceLink href={invoiceHref}>
                            <InvoiceCheck count={report.invoiceChecks} /> {t("View invoices")}
                          </WorkspaceLink>
                        )}
                      </div>
                    </div>
                  )}
                  {vatStatus === "NOT_SET" && (
                    <p>
                      <WorkspaceLink href={profilePaths.tax}>
                        {t("Set your VAT status in your business profile.")}
                      </WorkspaceLink>
                    </p>
                  )}
                </div>
                <TaxCard frequency={vatFrequency} form="EÜR" fields={income.fields} open={open}>
                  <dl className="tax-figures">
                    <Figure
                      label={"Business profit"}
                      value={income.totals?.profit}
                    />
                  </dl>
                  {income.totals && (
                    <details className="tax-arithmetic">
                      <summary>{t("Income and expenses")}</summary>
                      <dl className="tax-figures">
                        <Figure
                          label={"Total business income"}
                          value={income.totals?.income}
                        />
                        <Figure
                          label={"Total deductible expenses"}
                          value={income.totals?.expenses}
                        />
                      </dl>
                    </details>
                  )}
                  {!income.totals && (
                    <p>
                      {t("No confirmed business income or expenses for this year.")}
                    </p>
                  )}
                </TaxCard>
                {report.period && (
                  <TaxCard
                    frequency={period.startsWith("Q") ? "QUARTERLY" : "MONTHLY"}
                    form="UStVA"
                    fields={report.period.fields}
                    vat={report.period.totals}
                    open={open}
                    selector={<Period value={period} choose={choose} />}
                  >
                    <PeriodFigures period={report.period} />
                  </TaxCard>
                )}
                {annual && (
                  <TaxCard
                    frequency={(day) => taxSettingsOn(data, day).vatFrequency}
                    form="USt 2 A"
                    fields={annual.fields}
                    vat={annual.totals}
                    open={open}
                  >
                    <AnnualFigures report={report} />
                  </TaxCard>
                )}
              </>
            )}
          </>
        )}
      </div>
      {dialog}
      {feedback}
    </>
  );
}
