import { localDate, localInput } from "./types";
import { duration } from "./validation";

export function suggestedEndDate(date: string, start: string, end: string) {
  if (!date || !start || !end || end >= start) return date;
  const next = new Date(`${date}T12:00:00`);
  next.setDate(next.getDate() + 1);
  return Number.isFinite(next.getTime()) ? localDate(next) : date;
}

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
