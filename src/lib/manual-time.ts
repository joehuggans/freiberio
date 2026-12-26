/**
 * @file Convert the time editor's local calendar fields to stored instants.
 * validation.ts checks elapsed seconds. Invoice service dates use their own Berlin
 * calendar.
 */

import { localDate, localInput } from "./types";
import { duration } from "./validation";

/**
 * Suggest an overnight entry only when the end clock is earlier. Advance the calendar
 * date at local noon to avoid adding a fixed 24 hours across a clock change.
 */
export function suggestedEndDate(date: string, start: string, end: string) {
  if (!date || !start || !end || end >= start) return date;
  const next = new Date(`${date}T12:00:00`);
  next.setDate(next.getDate() + 1);
  return Number.isFinite(next.getTime()) ? localDate(next) : date;
}

/**
 * Return UTC timestamps and elapsed seconds, rejecting invalid wall times and
 * intervals outside the tracker limits.
 */
export function manualInterval(
  date: string,
  start: string,
  endDate: string,
  end: string,
  now = new Date(),
) {
  const startedAt = parseLocalTime(date, start);
  const endedAt = parseLocalTime(endDate, end);
  return {
    startedAt: startedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    seconds: duration(startedAt, endedAt, now),
  };
}

/**
 * Round-trip the local fields to reject silently normalised dates and skipped hours.
 * Repeated hours use the runtime's default offset.
 */
export function parseLocalTime(day: string, time: string) {
  const value = `${day}T${time}`;
  const parsed = new Date(value);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ||
    !Number.isFinite(parsed.getTime()) ||
    localInput(parsed).slice(0, 16) !== value
  ) {
    throw new Error("Choose a valid local date and time.");
  }
  return parsed;
}
