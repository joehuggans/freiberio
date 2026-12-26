/**
 * @file Manual entry and live timer controls in WorkspaceApp. src/lib/manual-time.ts
 * resolves local intervals. The vault persists start and stop operations.
 */

"use client";

import { useLanguage } from "@/components/language-provider";
import type { WorkspaceEdit } from "@/lib/vault/local";
import { useEffect, useRef, useState } from "react";
import { CalendarDays, CirclePlus, Clock3, List, Square } from "lucide-react";
import {
  type Entry,
  type Project,
  type Status,
  statusLabels,
  formatDuration,
  localDate,
  localInput,
} from "@/lib/types";
import { manualInterval, suggestedEndDate } from "@/lib/manual-time";
import { TimerStartDialog } from "./timer-start-dialog";
import { FutureEndWarning } from "./future-end-warning";
import { SelectField } from "./select-field";

type Dates = { date: string; start: string; endDate: string; end: string };
export type TimeEntryMode = "manual" | "timer";

/**
 * Keep the working description, project and date fields across input modes and clear
 * submitted values only after a successful save.
 */
export function TimeEntryBar({
  projects,
  mode,
  onModeChange,
  running,
  runningSeconds,
  busy,
  onSave,
}: {
  projects: Project[];
  mode: TimeEntryMode;
  onModeChange: (mode: TimeEntryMode) => void;
  running?: Entry | null;
  runningSeconds: number;
  busy: boolean;
  onSave: (body: WorkspaceEdit) => Promise<boolean>;
}) {
  const { t, errorText, dateLocale } = useLanguage();
  const [description, setDescription] = useState("");
  const [projectId, setProjectId] = useState("");
  const [status, setStatus] = useState<Status>("UNBILLED");
  const [dates, setDates] = useState<Dates>({
    date: "",
    start: "",
    endDate: "",
    end: "",
  });
  const [timerStart, setTimerStart] = useState<string | null>(null);
  const [startOpen, setStartOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [error, setError] = useState("");
  const customEndDate = useRef(false);
  const submitting = useRef(false);
  const dateControl = useRef<HTMLDivElement>(null);
  const dateButton = useRef<HTMLButtonElement>(null);
  const descriptionInput = useRef<HTMLInputElement>(null);
  const live = mode === "timer" && !!running;
  const billingStatus = live ? running.status : status;

  useEffect(() => {
    const end = new Date();
    end.setSeconds(0, 0);
    const start = new Date(end.getTime() - 3600000);
    setDates({
      date: localDate(start),
      start: localInput(start).slice(11, 16),
      endDate: localDate(end),
      end: localInput(end).slice(11, 16),
    });
  }, []);
  useEffect(() => {
    if (!dateOpen) return;
    const outside = (event: PointerEvent) => {
      if (!dateControl.current?.contains(event.target as Node))
        setDateOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDateOpen(false);
        dateButton.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [dateOpen]);

  function changeMode(next: TimeEntryMode) {
    onModeChange(next);
    setDateOpen(false);
    setError("");
  }

  /** Suggest an overnight end date until the user supplies an explicit one. */
  function changeDates(change: Partial<Dates>) {
    setError("");
    setDates((previous) => {
      const next = { ...previous, ...change };
      if (!customEndDate.current)
        next.endDate = suggestedEndDate(next.date, next.start, next.end);
      return next;
    });
  }
  let interval: ReturnType<typeof manualInterval> | undefined;
  try {
    interval = manualInterval(
      dates.date,
      dates.start,
      dates.endDate,
      dates.end,
    );
  } catch {}
  const today = dates.date ? localDate(new Date()) : "";
  const dateLabel =
    dates.date === today
      ? t("Today")
      : dates.date
        ? new Date(`${dates.date}T12:00:00`).toLocaleDateString(dateLocale, {
            day: "numeric",
            month: "short",
          })
        : t("Date");
  const otherDay = dates.date && dates.endDate && dates.date !== dates.endDate;

  /**
   * Stop an existing timer by ID or validate the active mode's fields for a new
   * entry. The in-flight ref guards against two submissions before a render.
   */
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || submitting.current) return;
    setError("");
    submitting.current = true;
    try {
      if (live && running) {
        await onSave({ action: "stop", id: running.id });
        return;
      }
      if (!description.trim())
        throw new Error("Add a description of your work.");
      const entry = { description: description.trim(), projectId, status };
      let body: WorkspaceEdit;
      if (mode === "manual") {
        const { startedAt, endedAt } = manualInterval(
          dates.date,
          dates.start,
          dates.endDate,
          dates.end,
        );
        body = { action: "manual", ...entry, startedAt, endedAt };
      } else {
        body = { action: "start", ...entry };
        if (timerStart) body.startedAt = timerStart;
      }
      if (await onSave(body)) {
        if (mode === "timer") setTimerStart(null);
        setDescription("");
        if (mode === "manual") descriptionInput.current?.focus();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the entry times.");
    } finally {
      submitting.current = false;
    }
  }

  return (
    <section className="entry-composer" aria-label={t("Add time")}>
      <form
        className={`entry-bar ${mode === "timer" ? "entry-bar-timer" : ""} ${live ? "entry-bar-live" : ""}`}
        onSubmit={submit}
        onChange={() => setError("")}
      >
        {live ? (
          <div className="entry-bar-description running-description">
            <span className="running-dot" />
            <strong>{running.description}</strong>
          </div>
        ) : (
          <input
            ref={descriptionInput}
            className="entry-bar-description"
            aria-label={t("Work description")}
            placeholder={
              mode === "manual"
                ? t("What have you worked on?")
                : t("What are you working on?")
            }
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            required
            maxLength={2000}
            disabled={busy}
          />
        )}
        <div className="entry-bar-project">
          <CirclePlus size={17} aria-hidden="true" />
          {live ? (
            <span
              title={`${running.project.name} · ${running.project.client.name}`}
            >
              {running.project.name}
            </span>
          ) : (
            <SelectField
              aria-label={t("Project for time entry")}
              value={projectId}
              required
              searchable
              singleLine
              maxMenuWidth={360}
              placeholder={t("Project")}
              disabled={busy || !projects.length}
              onChange={(projectId) => {
                setProjectId(projectId);
                setStatus(
                  projects.find((project) => project.id === projectId)
                    ?.billable === false
                    ? "NON_BILLABLE"
                    : "UNBILLED",
                );
              }}
              options={projects.map((project) => ({
                value: project.id,
                label: `${project.name} · ${project.client.name}`,
              }))}
            />
          )}
        </div>
        <SelectField
          className={`entry-bar-billing ${billingStatus !== "NON_BILLABLE" ? "selected" : ""}`}
          singleLine
          maxMenuWidth={360}
          aria-label={t("Billing status for time entry")}
          value={billingStatus}
          disabled={busy}
          onChange={async (value) => {
            const next = value as Status;
            if (live) {
              if (
                await onSave({
                  action: "set-status",
                  ids: [running.id],
                  status: next,
                })
              )
                setStatus(next);
            } else {
              setStatus(next);
            }
          }}
          options={(["UNBILLED", "NON_BILLABLE", "BILLED"] as const).map(
            (value) => ({
              value,
              label: t(statusLabels[value]),
            }),
          )}
        />
        {mode === "manual" ? (
          <>
            <div className="entry-bar-times">
              <input
                type="time"
                step="60"
                aria-label={t("Start time")}
                value={dates.start}
                onChange={(event) => changeDates({ start: event.target.value })}
                required
                disabled={busy}
              />
              <span aria-hidden="true">–</span>
              <input
                type="time"
                step="60"
                aria-label={t("End time")}
                value={dates.end}
                onChange={(event) => changeDates({ end: event.target.value })}
                required
                disabled={busy}
              />
            </div>
            <div className="entry-bar-date" ref={dateControl}>
              <button
                type="button"
                ref={dateButton}
                className="entry-date-button"
                aria-label={t("Choose entry dates")}
                aria-expanded={dateOpen}
                aria-controls="entry-date-picker"
                disabled={busy}
                onClick={() => setDateOpen((value) => !value)}
              >
                <CalendarDays size={17} aria-hidden="true" />
                <span>{dateLabel}</span>
              </button>
              {dateOpen && (
                <div
                  className="entry-date-popover"
                  id="entry-date-picker"
                  role="dialog"
                  aria-label={t("Entry dates")}
                >
                  <label>
                    {t("Start date")}
                    <input
                      type="date"
                      autoFocus
                      value={dates.date}
                      max={today}
                      onChange={(event) =>
                        changeDates({ date: event.target.value })
                      }
                      required
                    />
                  </label>
                  <label>
                    {t("End date")}
                    <input
                      type="date"
                      value={dates.endDate}
                      onChange={(event) => {
                        customEndDate.current = true;
                        changeDates({ endDate: event.target.value });
                      }}
                      required
                    />
                  </label>
                  <p>{t("Times use your device’s timezone.")}</p>
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() => {
                      setDateOpen(false);
                      dateButton.current?.focus();
                    }}
                  >
                    {t("Done")}
                  </button>
                </div>
              )}
            </div>
          </>
        ) : (
          <button
            type="button"
            className="entry-bar-started text-button"
            aria-label={t("Edit timer start")}
            disabled={busy}
            onClick={() => setStartOpen(true)}
          >
            {live || timerStart
              ? t("Start time: {time}", {
                  time: new Date(live ? running.startedAt : timerStart!).toLocaleString(
                    dateLocale,
                    { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
                  ),
                })
              : t("Start time: Now")}
          </button>
        )}
        <output
          className="entry-bar-duration"
          aria-label={live ? t("Elapsed time") : t("Entry duration")}
        >
          {live
            ? formatDuration(runningSeconds)
            : mode === "manual"
              ? interval
                ? formatDuration(interval.seconds)
                : "--:--:--"
              : timerStart
                ? formatDuration((Date.now() - Date.parse(timerStart)) / 1000)
                : "00:00:00"}
        </output>
        <button
          className={`button primary entry-bar-submit ${live ? "stop-button" : ""}`}
          disabled={busy || (!live && (!projects.length || !dates.date))}
        >
          {live && <Square size={12} fill="currentColor" aria-hidden="true" />}
          {busy
            ? t("Saving…")
            : live
              ? t("Stop")
              : mode === "manual"
                ? t("Add")
                : t("Start")}
        </button>
        <div
          className="entry-bar-modes"
          role="group"
          aria-label={t("Time entry mode")}
        >
          <button
            type="button"
            aria-label={t("Timer mode")}
            title={t("Timer mode")}
            aria-pressed={mode === "timer"}
            disabled={busy}
            onClick={() => changeMode("timer")}
          >
            <Clock3 size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={t("Manual entry mode")}
            title={t("Manual entry mode")}
            aria-pressed={mode === "manual"}
            disabled={busy}
            onClick={() => changeMode("manual")}
          >
            <List size={16} aria-hidden="true" />
          </button>
        </div>
      </form>
      {startOpen && (
        <TimerStartDialog
          key={live ? running.id : "new"}
          startedAt={live ? running.startedAt : timerStart}
          running={live}
          busy={busy}
          onClose={() => setStartOpen(false)}
          onApply={async (startedAt) => {
            if (live) {
              // Only a new timer offers the null “Use current time” choice.
              if (!await onSave({ action: "set-start", id: running.id, startedAt: startedAt! })) return false;
            } else {
              setTimerStart(startedAt);
            }
            setStartOpen(false);
            return true;
          }}
        />
      )}
      {mode === "manual" && otherDay && (
        <p className="entry-bar-note">
          {t("Ends {date} at {time}.", {
            date: new Date(`${dates.endDate}T12:00:00`).toLocaleDateString(
              dateLocale,
              {
                weekday: "short",
                day: "numeric",
                month: "short",
                year: "numeric",
              },
            ),
            time: dates.end,
          })}
        </p>
      )}
      {mode === "manual" && <FutureEndWarning end={interval?.endedAt} />}
      {mode === "manual" && running && (
        <button
          className="text-button entry-running-notice"
          onClick={() => changeMode("timer")}
        >
          <span className="running-dot" />
          {t("Timer running · {time} · Return to timer", {
            time: formatDuration(runningSeconds),
          })}
        </button>
      )}
      {error && (
        <p className="error-message entry-bar-error" role="alert">
          {errorText(error)}
        </p>
      )}
    </section>
  );
}
