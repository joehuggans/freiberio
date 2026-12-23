"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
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
  type TaxFields,
} from "@/lib/tax-overview";
import { fieldDescription, rules2026 } from "@/lib/rules-2026";
import { berlinDay } from "@/lib/invoice-number";
import { profilePaths, workspacePaths } from "@/lib/routes";
import type { Finance } from "@/lib/ledger";
import type { Message } from "@/lib/i18n";
import { useFinanceDialogs } from "./finance-dialogs";
import { reviewMessage } from "./finance-controls";
import { useLanguage } from "./language-provider";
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

export function TaxNotice({
  data,
  compact = false,
}: {
  data: Finance;
  compact?: boolean;
}) {
  const { t } = useLanguage();
  const { count, checks } = useMemo(
    () => ({
      count: summary(data, "").pending.length,
      checks: invoiceChecks(data),
    }),
    [data],
  );
  const invoices = checks.length,
    invoiceHref = invoiceCheckPath(checks);
  if (compact)
    return (
      <>
        {!!count && (
          <WorkspaceLink
            className="expense-link all-review"
            href={workspacePaths.taxes + "#review"}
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
      href={workspacePaths.taxes + "#review"}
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
    help: "help_euer_ufa_77_2026",
  },
  UStVA: {
    title: "VAT returns",
    Icon: CalendarDays,
    prepare: "Prepare VAT return",
    name: "UStVA",
    help: "help_ustva_2026",
  },
  "USt 2 A": {
    title: "Annual VAT return",
    Icon: CalendarRange,
    prepare: "Prepare annual VAT return",
    name: "USt 2 A",
    help: "help_ust_ufa_50_2026",
  },
} as const;

function TaxCard({
  form,
  fields,
  open,
  vat,
  selector,
  children,
}: {
  form: Field["form"];
  fields: TaxFields;
  open: OpenRecord;
  vat?: NonNullable<Report["annual"]>["totals"];
  selector?: ReactNode;
  children: ReactNode;
}) {
  const { t, formatRate, formatDay } = useLanguage();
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
                    {t(fieldDescription(f))}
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
                      {formatDay(c.date)} · {formatRate(c.amount, "EUR")}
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
            {new Date(rules2026.year, i, 1).toLocaleDateString(dateLocale, {
              month: "long",
            })}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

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
  bank: "Classify bank transactions",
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
  "Import, foreign VAT and domestic reverse charge purchases require separate reporting.",
  "Review the sale, tax period and valuations separately.",
]);
function groupFor(item: TaxReview): Group {
  if (item.reasons.some((reason) => separateReasons.has(reason)))
    return "separate";
  if (
    item.reasons.some(
      (r) =>
        r === "Allocate the remaining bank amount." ||
        r === "Classify the transaction or match it to a payment.",
    )
  )
    return "bank";
  return item.reasons.includes("Missing evidence") ? "evidence" : "confirm";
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
  filter,
  invoices,
  invoiceHref,
}: {
  items: TaxReview[];
  open: OpenRecord;
  filter?: ReactNode;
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
        </h2>
        {filter}
      </header>
      {!!invoices && (
        <WorkspaceLink
          href={invoiceHref}
          className="expense-link invoice-check"
        >
          <InvoiceCheck count={invoices} /> {t("View invoices")}
        </WorkspaceLink>
      )}
      {!items.length && !invoices && <p>{t("No outstanding review items.")}</p>}
      {groups.map(({ group, rows }, index) => (
        <ReviewGroup
          group={group}
          key={group}
          items={rows}
          open={open}
          expanded={index === 0}
        />
      ))}
    </section>
  );
}

export function Taxes({
  data,
  refresh,
}: {
  data: Finance;
  refresh: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const { open, dialog, feedback } = useFinanceDialogs(data, refresh);
  // Save only view preferences on this history entry. Recompute the records
  // from the unlocked snapshot each time the user returns.
  const [view] = useState(
    () =>
      window.history.state?.taxView as
        | {
            period: string;
            year: number;
            all: boolean;
            scroll: number;
            groups: string[];
          }
        | undefined,
  );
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
          year,
          period,
          all: allYears,
        },
      },
      "",
    );
  }
  const [period, choose] = useState(() => {
    if (view) return view.period;
    const today = berlinDay();
    const month = today.startsWith(String(rules2026.year))
      ? today.slice(5, 7)
      : "12";
    return data.vatFrequency === "MONTHLY"
      ? month
      : "Q" + Math.ceil(+month / 3);
  });
  const [selectedYear, setYear] = useState<number>(
    view?.year ?? rules2026.year,
  );
  const [allYears, setAllYears] = useState(view?.all ?? false);
  const report = useMemo(() => taxOverview(data, period), [data, period]);
  const { income, annual, pending, years, unmatchedSales, invoiceHref } =
    report;
  const year = years.includes(selectedYear) ? selectedYear : rules2026.year;
  const supported = year === rules2026.year;
  const relevant = useMemo(
    () => pending.filter((item) => item.years.includes(year)),
    [pending, year],
  );
  // The target mounts only after the encrypted workspace has been unlocked.
  useEffect(() => {
    let frame: number;
    function follow() {
      const id = location.hash.slice(1);
      if (
        id !== "review" &&
        !Object.keys(reviewGroups).some((group) => id === "review-" + group)
      )
        return;
      setAllYears(true);
      frame = requestAnimationFrame(() => {
        const target =
          document.getElementById(id) ?? document.getElementById("review");
        if (target instanceof HTMLDetailsElement) target.open = true;
        const first = target?.querySelector("details");
        if (first) first.open = true;
        (target?.querySelector("summary") ?? target)?.focus({
          preventScroll: true,
        });
        target?.scrollIntoView();
      });
    }
    if (view)
      frame = requestAnimationFrame(() => {
        for (const group of document.querySelectorAll<HTMLDetailsElement>(
          ".review-group",
        ))
          group.open = view.groups.includes(group.id);
        window.scrollTo(0, view.scroll);
      });
    else follow();
    window.addEventListener("hashchange", follow);
    return () => {
      window.removeEventListener("hashchange", follow);
      cancelAnimationFrame(frame);
    };
  }, [view]);
  return (
    <>
      <div className="page-heading tax-heading">
        <h1>{t("Taxes")}</h1>
        <label>
          {t("Tax year")}
          <select
            value={year}
            onChange={(event) => {
              setYear(Number(event.target.value));
              setAllYears(false);
            }}
          >
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="bank-content taxes" onClickCapture={rememberView}>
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
          <p className="tax-notice">
            <TriangleAlert size={18} aria-hidden />
            {t(
              "Calculations are only available for {year}. Review records for other years separately.",
              { year: rules2026.year },
            )}
          </p>
        ) : (
          <>
            <div className="tax-caption">
              <p>
                {t("Estimates from confirmed records across all accounts.")}
              </p>
              {report.incomplete && (
                <div className="tax-notice">
                  <TriangleAlert size={17} aria-hidden />
                  <span>
                    {t("Totals are incomplete.")}{" "}
                    {!!relevant.length && (
                      <a
                        href="#review"
                        onClick={(event) => {
                          event.preventDefault();
                          setAllYears(false);
                          requestAnimationFrame(() => {
                            const review = document.getElementById("review");
                            const first = review?.querySelector("details");
                            if (first) first.open = true;
                            review?.focus({ preventScroll: true });
                            review?.scrollIntoView();
                          });
                        }}
                      >
                        <ReviewCount count={relevant.length} />.
                      </a>
                    )}
                    {unmatchedSales && !relevant.length && (
                      <>
                        {" "}
                        <InvoiceCheck count={report.invoiceChecks} />{" "}
                        <WorkspaceLink href={invoiceHref}>
                          {t("View invoices")}
                        </WorkspaceLink>
                      </>
                    )}
                  </span>
                </div>
              )}
              {data.status === "NOT_SET" && (
                <p>
                  <WorkspaceLink href={profilePaths.tax}>
                    {t("Set your VAT status in your business profile.")}
                  </WorkspaceLink>
                </p>
              )}
            </div>
            <TaxCard form="EÜR" fields={income.fields} open={open}>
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
        <ReviewList
          invoices={supported || allYears ? report.invoiceChecks : 0}
          invoiceHref={invoiceHref}
          items={allYears ? pending : relevant}
          open={open}
          filter={
            years.length > 1 && (
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={allYears}
                  onChange={(ev) => setAllYears(ev.target.checked)}
                />
                {t("Show all years")}
              </label>
            )
          }
        />
      </div>
      {dialog}
      {feedback}
    </>
  );
}
