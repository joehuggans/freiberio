"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  Clock3,
  ExternalLink,
  Plus,
  ReceiptText,
  TrendingUp,
} from "lucide-react";
import { dashboardPeriod, type DashboardData } from "@/lib/dashboard";
import { formatRate } from "@/lib/billing";
import { hours } from "@/lib/types";
import { invoicePath, workspacePaths } from "@/lib/routes";
import { WorkspaceLink } from "./navigation";

export function HomeDashboard({
  name,
  refreshKey,
}: {
  name: string;
  refreshKey: number;
}) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [period, setPeriod] = useState<"month" | "year">("month");
  const [labels, setLabels] = useState({
    month: "This month",
    year: "This year",
    zone: "your local timezone",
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
        const response = await fetch(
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
          month: now.toLocaleDateString("en-GB", {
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
  }, [refreshKey, attempt]);

  const summary = data?.[period];
  return (
    <div className="home-dashboard">
      <header className="home-welcome">
        <div>
          <span className="home-eyebrow">YOUR WORKSPACE</span>
          <h1>Welcome back, {name.trim() || "there"}.</h1>
          <p>Your work and billing at a glance.</p>
        </div>
        <WorkspaceLink className="button primary" href={workspacePaths.tracker}>
          <Clock3 size={18} aria-hidden="true" /> Track time
        </WorkspaceLink>
      </header>

      {error && (
        <div className="error-message home-error" role="alert">
          <span>
            {error}
            {data ? " The figures below may be out of date." : ""}
          </span>
          <button
            type="button"
            className="button small secondary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry
          </button>
        </div>
      )}
      {!data && !error && (
        <p className="home-loading" role="status">
          Loading your overview…
        </p>
      )}

      {data && summary && (
        <>
          <div className="home-overview-grid">
            <section
              className="home-card home-earnings"
              aria-labelledby="earnings-title"
            >
              <header className="home-card-heading">
                <h2 id="earnings-title">
                  <TrendingUp size={19} aria-hidden="true" /> Estimated earnings
                </h2>
                <div
                  className="home-period-switch"
                  role="group"
                  aria-label="Earnings period"
                >
                  {(["month", "year"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={period === value}
                      onClick={() => setPeriod(value)}
                    >
                      This {value}
                    </button>
                  ))}
                </div>
              </header>
              <p className="home-period-label">{labels[period]} · before VAT</p>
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
                      ? "Add hourly rates"
                      : "No billable work yet"}
                  </strong>
                )}
              </div>
              <p className="home-muted">
                {hours(summary.billableSeconds)} of completed billable work
              </p>
              {summary.missingRateSeconds > 0 && (
                <p className="home-rate-notice">
                  {hours(summary.missingRateSeconds)} has no matching hourly
                  rate and is excluded.{" "}
                  <WorkspaceLink href={workspacePaths.projects}>
                    Review project rates{" "}
                    <ArrowRight size={14} aria-hidden="true" />
                  </WorkspaceLink>
                </p>
              )}
              <p className="home-card-note">
                Completed Billable and Billed time at current hourly rates,
                rounded per project. This is an estimate; payments received
                aren’t tracked yet.
              </p>
            </section>

            <section className="home-card" aria-labelledby="work-title">
              <header className="home-card-heading">
                <h2 id="work-title">
                  <Clock3 size={19} aria-hidden="true" /> Your work
                </h2>
                <WorkspaceLink
                  className="home-text-link"
                  href={workspacePaths.reports}
                >
                  Reports <ArrowRight size={15} aria-hidden="true" />
                </WorkspaceLink>
              </header>
              <dl className="home-work-stats">
                <div>
                  <dt>Tracked this month</dt>
                  <dd>{hours(data.month.trackedSeconds)}</dd>
                </div>
                <div>
                  <dt>Billable this month</dt>
                  <dd>{hours(data.month.billableSeconds)}</dd>
                </div>
                <div>
                  <dt>
                    Ready to invoice <small>All dates · not in a draft</small>
                  </dt>
                  <dd>{hours(data.readyToInvoice.seconds)}</dd>
                </div>
              </dl>
              <p className="home-card-note">
                Completed entries only. Month and year totals use the entry’s
                start date in {labels.zone}.
              </p>
            </section>
          </div>

          <div className="home-detail-grid">
            <section className="home-card" aria-labelledby="drafts-title">
              <header className="home-card-heading">
                <h2 id="drafts-title">
                  <ReceiptText size={19} aria-hidden="true" /> Draft invoices{" "}
                  <span className="count-badge">{data.draftCount}</span>
                </h2>
                <WorkspaceLink
                  className="home-text-link"
                  href={workspacePaths.invoices}
                >
                  View all <ArrowRight size={15} aria-hidden="true" />
                </WorkspaceLink>
              </header>
              {data.drafts.length ? (
                <>
                  <div className="home-draft-totals">
                    <span>All drafts · before VAT</span>
                    {data.draftTotals.map(({ currencyCode, subtotalMinor }) => (
                      <strong key={currencyCode}>
                        {formatRate(subtotalMinor, currencyCode)}
                      </strong>
                    ))}
                  </div>
                  <ul className="home-draft-list">
                    {data.drafts.map((draft) => (
                      <li key={draft.id}>
                        <WorkspaceLink href={invoicePath(draft.id)}>
                          <span className="home-draft-client">
                            <strong>{draft.clientName}</strong>
                            <small>
                              Updated{" "}
                              {new Date(draft.updatedAt).toLocaleDateString(
                                "en-GB",
                                { day: "numeric", month: "short" },
                              )}
                              {draft.totalMinor == null
                                ? " · VAT incomplete"
                                : ""}
                            </small>
                          </span>
                          <span className="home-draft-amount">
                            {formatRate(
                              draft.subtotalMinor,
                              draft.currencyCode,
                            )}
                            <small>before VAT</small>
                          </span>
                          <ArrowRight size={16} aria-hidden="true" />
                        </WorkspaceLink>
                      </li>
                    ))}
                  </ul>
                  <p className="home-card-note">
                    Your{" "}
                    {data.drafts.length < data.draftCount
                      ? "5 most recently updated"
                      : "saved"}{" "}
                    drafts. Draft amounts are provisional and aren’t payments
                    received.
                  </p>
                </>
              ) : (
                <div className="home-empty">
                  <ReceiptText size={30} aria-hidden="true" />
                  <h3>No drafts waiting</h3>
                  <p>
                    {data.readyToInvoice.count
                      ? `${data.readyToInvoice.count} billable time ${data.readyToInvoice.count === 1 ? "entry is" : "entries are"} ready to add to an invoice.`
                      : "Turn your billable work into an invoice when you’re ready."}
                  </p>
                </div>
              )}
              <WorkspaceLink
                className="button secondary home-new-draft"
                href="/invoices/new"
              >
                <Plus size={17} aria-hidden="true" /> New draft invoice
              </WorkspaceLink>
            </section>

            <section className="home-card" aria-labelledby="tax-title">
              <header className="home-card-heading">
                <h2 id="tax-title">
                  <CalendarDays size={19} aria-hidden="true" /> Tax date
                  reminders
                </h2>
              </header>
              <p className="home-muted">
                The next standard date for VAT and income tax.
              </p>
              <p className="home-muted">
                {data.vatFrequency === "NOT_SET" ? (
                  <>
                    <WorkspaceLink
                      href="/business-profile"
                      className="home-text-link"
                    >
                      Set your VAT frequency
                    </WorkspaceLink>{" "}
                    to include VAT reminders.
                  </>
                ) : (
                  <WorkspaceLink
                    href="/business-profile"
                    className="home-text-link"
                  >
                    VAT frequency: {data.vatFrequency.toLowerCase()}
                  </WorkspaceLink>
                )}
              </p>
              <ul className="home-tax-list">
                {data.taxReminders.map((reminder) => (
                  <li key={reminder.id}>
                    <time dateTime={reminder.date}>
                      {new Date(
                        `${reminder.date}T00:00:00Z`,
                      ).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                        timeZone: "UTC",
                      })}
                    </time>
                    <h3>{reminder.title}</h3>
                    <p>{reminder.detail}</p>
                    <a
                      className="home-text-link"
                      href={reminder.source}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Official guidance for ${reminder.title} (German, opens in a new tab)`}
                    >
                      Official guidance{" "}
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
              <p className="home-card-note">
                Weekends and nationwide holidays are accounted for. Regional
                holidays and individual notices can change dates. A{" "}
                <a
                  href="https://www.gesetze-im-internet.de/ustdv_1980/__46.html"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Dauerfristverlängerung
                </a>{" "}
                shifts VAT advance deadlines by one month. These are general
                reminders, not a record of what you’ve filed or paid.
              </p>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
