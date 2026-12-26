/**
 * @file Home reads local aggregates via workspaceRequest. Time estimates come from
 * src/lib/dashboard.ts and upcoming dates from src/lib/tax-reminders.ts.
 */

"use client";

import { workspaceRequest } from "@/lib/vault/client";
import { useLanguage } from "@/components/language-provider";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  ClipboardList,
  Landmark,
  CalendarDays,
  Clock3,
  ExternalLink,
  Plus,
  ReceiptText,
  TrendingUp,
} from "lucide-react";
import { vatFrequencyOptions } from "@/lib/billing";
import { dashboardPeriod, type DashboardData } from "@/lib/dashboard";
import { bankClassificationPath, invoicePath, profilePaths, taxReviewPath, workspacePaths } from "@/lib/routes";
import { WorkspaceLink } from "./navigation";

/**
 * Refresh the overview on focus, cross-tab storage changes and a timer so totals and
 * calendar labels can roll over while the page stays open.
 */
export function HomeDashboard({
  name,
  refreshKey,
}: {
  name: string;
  refreshKey: number;
}) {
  const { t, errorText, dateLocale, formatRate, hours } = useLanguage();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [period, setPeriod] = useState<"month" | "year">("month");
  const [labels, setLabels] = useState({
    month: t("This month"),
    year: t("This year"),
    zone: t("your local timezone"),
  });

  useEffect(() => {
    let active = true;
    let controller: AbortController | undefined;
    async function refresh() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      const now = new Date();
      try {
        const response = await workspaceRequest(
          `/api/dashboard?${new URLSearchParams(dashboardPeriod(now))}`,
          {
            cache: "no-store",
            signal: request.signal,
          },
        );
        if (response.status === 401) {
          window.location.assign("/signin");
          return;
        }
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        if (!active || request.signal.aborted) return;
        setData(body);
        setLabels({
          month: now.toLocaleDateString(dateLocale, {
            month: "long",
            year: "numeric",
          }),
          year: String(now.getFullYear()),
          zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
        setError("");
      } catch (error) {
        if (active && !request.signal.aborted)
          setError(
            error instanceof Error
              ? error.message
              : "Could not load your home overview.",
          );
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 60_000);
    const onRefresh = () => void refresh();
    window.addEventListener("focus", onRefresh);
    window.addEventListener("storage", onRefresh);
    return () => {
      active = false;
      controller?.abort();
      clearInterval(timer);
      window.removeEventListener("focus", onRefresh);
      window.removeEventListener("storage", onRefresh);
    };
  }, [refreshKey, attempt, dateLocale]);

  const firstName = name.trim().split(/\s+/, 1)[0];
  const summary = data?.[period];
  return (
    <div className="home-dashboard">
      <header className="home-welcome">
        <h1>
          {firstName
            ? t("Welcome back, {name}.", { name: firstName })
            : t("Welcome back.")}
        </h1>
        <WorkspaceLink className="button primary" href={workspacePaths.tracker}>
          <Clock3 size={18} aria-hidden="true" /> {t("Track time")}
        </WorkspaceLink>
      </header>

      {error && (
        <div className="error-message home-error" role="alert">
          <span>
            {errorText(error)}
            {data ? t(" The figures below may be out of date.") : ""}
          </span>
          <button
            type="button"
            className="button small secondary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            {t("Retry")}
          </button>
        </div>
      )}
      {!data && !error && (
        <p className="home-loading" role="status">
          {t("Loading your overview…")}
        </p>
      )}

      {data && summary && (
        <>
          {(data.bankToClassify > 0 || data.taxToReview > 0) && (
            <nav className="home-tasks" aria-label={t("Needs attention")}>
              {data.bankToClassify > 0 && (
                <WorkspaceLink href={bankClassificationPath()}>
                  <Landmark size={17} aria-hidden />
                  {t(data.bankToClassify === 1 ? "Classify 1 bank transaction" : "Classify {count} bank transactions", { count: data.bankToClassify })}
                  <ArrowRight size={16} aria-hidden />
                </WorkspaceLink>
              )}
              {data.taxToReview > 0 && (
                <WorkspaceLink href={taxReviewPath}>
                  <ClipboardList size={17} aria-hidden />
                  {t(data.taxToReview === 1 ? "Review 1 record for tax" : "Review {count} records for tax", { count: data.taxToReview })}
                  <ArrowRight size={16} aria-hidden />
                </WorkspaceLink>
              )}
            </nav>
          )}
          <div className="home-overview-grid">
            <section
              className="home-card home-earnings"
              aria-labelledby="earnings-title"
            >
              <header className="home-card-heading">
                <h2 id="earnings-title">
                  <TrendingUp size={19} aria-hidden="true" />{" "}
                  {t("Estimated earnings")}
                </h2>
                <div
                  className="home-period-switch"
                  role="group"
                  aria-label={t("Earnings period")}
                >
                  {(["month", "year"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={period === value}
                      onClick={() => setPeriod(value)}
                    >
                      {t(value === "month" ? "This month" : "This year")}
                    </button>
                  ))}
                </div>
              </header>
              <p className="home-period-label">
                {labels[period]} {t("· before VAT")}
              </p>
              <div className="home-amounts" aria-live="polite">
                {summary.earnings.length ? (
                  summary.earnings.map(({ currencyCode, amountMinor }) => (
                    <strong key={currencyCode}>
                      {formatRate(amountMinor, currencyCode)}
                    </strong>
                  ))
                ) : (
                  <strong className="home-no-earnings">
                    {summary.missingRateSeconds
                      ? t("Add hourly rates")
                      : t("No billable work yet")}
                  </strong>
                )}
              </div>
              <p className="home-muted">
                {t("{time} of completed billable work", {
                  time: hours(summary.billableSeconds),
                })}
              </p>
              {summary.missingRateSeconds > 0 && (
                <p className="home-rate-notice">
                  {t("{time} has no matching hourly rate and is excluded.", {
                    time: hours(summary.missingRateSeconds),
                  })}{" "}
                  <WorkspaceLink href={workspacePaths.projects}>
                    {t("Review project rates")}{" "}
                    <ArrowRight size={14} aria-hidden="true" />
                  </WorkspaceLink>
                </p>
              )}
              <p className="home-card-note">
                {t("Estimated from tracked time at current rates, before VAT.")}{" "}
                {t("Completed billable and billed time is rounded per project.")}
              </p>
            </section>

            <section className="home-card" aria-labelledby="work-title">
              <header className="home-card-heading">
                <h2 id="work-title">
                  <Clock3 size={19} aria-hidden="true" /> {t("Your work")}
                </h2>
                <WorkspaceLink
                  className="home-text-link"
                  href={workspacePaths.reports}
                >
                  {t("Reports")} <ArrowRight size={15} aria-hidden="true" />
                </WorkspaceLink>
              </header>
              <dl className="home-work-stats">
                <div>
                  <dt>
                    {t("Ready to invoice")}{" "}
                    <small>{t("All dates · not in a draft")}</small>
                  </dt>
                  <dd>{hours(data.readyToInvoice.seconds)}</dd>
                </div>
                <div>
                  <dt>{t("Tracked this month")}</dt>
                  <dd>{hours(data.month.trackedSeconds)}</dd>
                </div>
                <div>
                  <dt>{t("Billable this month")}</dt>
                  <dd>{hours(data.month.billableSeconds)}</dd>
                </div>
              </dl>
              <p className="home-card-note">
                {t(
                  "Completed entries only. Month and year totals use the entry’s start date in {zone}.",
                  { zone: labels.zone },
                )}
              </p>
            </section>
          </div>

          <div className="home-detail-grid">
            <section className={data.draftCount ? "home-card" : "home-card home-no-drafts"} aria-labelledby="drafts-title">
              <header className="home-card-heading">
                <h2 id="drafts-title">
                  <ReceiptText size={19} aria-hidden="true" />{" "}
                  {t("Draft invoices")}{" "}
                  <span className="count-badge">{data.draftCount}</span>
                </h2>
                <WorkspaceLink
                  className="home-text-link"
                  href={workspacePaths.invoices}
                >
                  {t("View all")} <ArrowRight size={15} aria-hidden="true" />
                </WorkspaceLink>
              </header>
              {data.drafts.length ? (
                <>
                  <div className="home-draft-totals">
                    <span>{t("All drafts · before VAT")}</span>
                    {data.draftTotals.map(({ currencyCode, subtotalMinor }) => (
                      <strong key={currencyCode}>
                        {formatRate(subtotalMinor, currencyCode)}
                      </strong>
                    ))}
                  </div>
                  <details className="home-guidance">
                    <summary>{t("Recent drafts")}</summary>
                    <ul className="home-draft-list">
                      {data.drafts.map((draft) => (
                        <li key={draft.id}>
                          <WorkspaceLink href={invoicePath(draft.id)}>
                            <span className="home-draft-client">
                              <strong>{draft.clientName}</strong>
                              <small>
                                {t("Updated")}{" "}
                                {new Date(draft.updatedAt).toLocaleDateString(
                                  dateLocale,
                                  { day: "numeric", month: "short" },
                                )}
                                {draft.totalMinor == null
                                  ? t(" · VAT incomplete")
                                  : ""}
                              </small>
                            </span>
                            <span className="home-draft-amount">
                              {formatRate(
                                draft.subtotalMinor,
                                draft.currencyCode,
                              )}
                              <small>{t("before VAT")}</small>
                            </span>
                            <ArrowRight size={16} aria-hidden="true" />
                          </WorkspaceLink>
                        </li>
                      ))}
                    </ul>
                    <p className="home-card-note">
                      {t(
                        data.drafts.length < data.draftCount
                          ? "Your 5 most recently updated drafts. Draft amounts are provisional and aren’t payments received."
                          : "Your saved drafts. Draft amounts are provisional and aren’t payments received.",
                      )}
                    </p>
                  </details>
                </>
              ) : (
                <div className="home-muted">
                  {data.readyToInvoice.count > 0 && (
                    <p>
                      {t(
                        data.readyToInvoice.count === 1
                          ? "{count} billable time entry is ready to add to an invoice."
                          : "{count} billable time entries are ready to add to an invoice.",
                        { count: data.readyToInvoice.count },
                      )}
                    </p>
                  )}
                </div>
              )}
              <WorkspaceLink
                className="button secondary home-new-draft"
                href="/invoices/new"
              >
                <Plus size={17} aria-hidden="true" /> {t("New draft invoice")}
              </WorkspaceLink>
            </section>

            <section className="home-card" aria-labelledby="tax-title">
              <header className="home-card-heading">
                <h2 id="tax-title">
                  <CalendarDays size={19} aria-hidden="true" />{" "}
                  {t("Tax date reminders")}
                </h2>
              </header>
              <ul className="home-tax-list">
                {data.taxReminders.map((reminder) => (
                  <li key={reminder.id}>
                    <div className="home-tax-date">
                      <time dateTime={reminder.date}>
                        {new Date(reminder.date + "T00:00:00Z").toLocaleDateString(
                          dateLocale,
                          { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" },
                        )}
                      </time>
                      {reminder.daysUntil <= 7 && (
                        <span className="home-due">{t(reminder.daysUntil === 0 ? "Due today" : "Due soon")}</span>
                      )}
                    </div>
                    <div>
                      <h3>{reminder.title}</h3>
                      <p>{reminder.detail}</p>
                      <a
                        className="home-text-link"
                        href={reminder.source}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={t(
                          "Official guidance for {title} (German, opens in a new tab)",
                          { title: reminder.title },
                        )}
                      >
                        {t("Official guidance")} <ExternalLink size={13} aria-hidden="true" />
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="home-muted">
                {data.vatFrequency === "NOT_SET" ? (
                  <>
                    <WorkspaceLink
                      href={profilePaths.tax}
                      className="home-text-link"
                    >
                      {t("Set your VAT frequency")}
                    </WorkspaceLink>{" "}
                    {t("to include VAT reminders.")}
                  </>
                ) : (
                  <WorkspaceLink
                    href={profilePaths.tax}
                    className="home-text-link"
                  >
                    {t("VAT frequency: {frequency}", {
                      frequency: t(
                        vatFrequencyOptions.find(
                          (option) => option.value === data.vatFrequency,
                        )!.label,
                      ),
                    })}
                  </WorkspaceLink>
                )}
              </p>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
