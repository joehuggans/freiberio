/**
 * @file Choose a pending or running timer's start in local time. TimeEntryBar decides
 * whether to stage the change or update a running entry.
 */

"use client";

import { useRef, useState } from "react";
import { useLanguage } from "./language-provider";
import { Dialog } from "./dialog";
import { localInput, localDate } from "@/lib/types";
import { parseLocalTime } from "@/lib/manual-time";
import { timerStartSchema } from "@/lib/validation";

/**
 * Stage a local start time and leave the dialog open on validation or save failure.
 * The parent decides when a successful change can close it.
 */
export function TimerStartDialog({ startedAt, running, busy, onClose, onApply }: {
  startedAt: string | null;
  running: boolean;
  busy: boolean;
  onClose: () => void;
  onApply: (value: string | null) => Promise<boolean>;
}) {
  const { t, errorText } = useLanguage();
  const [initial] = useState(() => localInput(startedAt ?? new Date()).slice(0, 16));
  const [date, setDate] = useState(initial.slice(0, 10));
  const [time, setTime] = useState(initial.slice(11));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const disabled = busy || saving;

  /**
   * Pass null for the current-time option. For an explicit time, preserve an
   * unchanged instant and validate any replacement before calling onApply.
   */
  async function apply(now = false) {
    if (busy || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      // Preserve seconds when opening and applying an unchanged start time.
      const value = now ? null : `${date}T${time}` === initial && startedAt
        ? startedAt : parseLocalTime(date, time).toISOString();
      if (value) {
        const result = timerStartSchema.safeParse(value);
        if (!result.success) throw new Error(result.error.issues[0].message);
      }
      if (!await onApply(value)) throw new Error("Could not save the timer start time.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the entry times.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog title={t("Edit timer start")} onClose={() => { if (!disabled) onClose(); }}>
      <form onSubmit={(event) => { event.preventDefault(); void apply(); }}>
        <div className="form-two">
          <label>
            {t("Start date")}
            <input type="date" value={date} max={localDate(new Date())} required
              disabled={disabled} onChange={(event) => setDate(event.target.value)} />
          </label>
          <label>
            {t("Start time")}
            <input type="time" value={time} step="60" required disabled={disabled}
              onChange={(event) => setTime(event.target.value)} />
          </label>
        </div>
        <p className="field-note">{t("Times use your device’s timezone.")}</p>
        {error && <p className="error-message" role="alert">{errorText(error)}</p>}
        <footer className="modal-footer">
          {!running && <button type="button" className="button secondary" disabled={disabled}
            onClick={() => void apply(true)}>{t("Use current time")}</button>}
          <button type="button" className="button secondary" disabled={disabled} onClick={onClose}>{t("Cancel")}</button>
          <button className="button primary" disabled={disabled}>{disabled ? t("Saving…") : t("Apply")}</button>
        </footer>
      </form>
    </Dialog>
  );
}
