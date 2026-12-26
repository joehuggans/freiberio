/**
 * @file Optional progress display for headed annual browser runs. Labels describe the
 * simulated practice and business clock. Assertions stay in annual-browser.ts.
 */

import type { Locale } from "../../src/lib/i18n";
import type { Step as Label } from "./practice";

const labels: Record<Label, [string, string]> = {
  "empty workspace": ["Create empty workspace", "Leeren Arbeitsbereich anlegen"],
  "open-practice": ["Set up practice and projects", "Büro und Projekte einrichten"],
  "change-address": ["Update practice address", "Geschäftsadresse ändern"],
  purchase: ["Record a purchase", "Einkauf erfassen"],
  "start timer": ["Start timer", "Zeiterfassung starten"],
  "stop timer": ["Stop timer", "Zeiterfassung beenden"],
  "draft-invoice": ["Draft invoice from recorded hours", "Rechnung aus erfassten Stunden erstellen"],
  "issue-invoice": ["Review and issue invoice", "Rechnung prüfen und ausstellen"],
  "receive-payment": ["Receive invoice payment", "Rechnungszahlung erhalten"],
  transfer: ["Transfer funds", "Geld überweisen"],
  "classify-transfers": ["Classify transfers", "Überweisungen zuordnen"],
  "pay-tax": ["Pay tax", "Steuer bezahlen"],
  "import-statement": ["Import bank statement", "Kontoauszug importieren"],
  "confirm-expenses": ["Attach receipts and confirm expenses", "Belege anhängen und Ausgaben bestätigen"],
  "classify-taxes": ["Classify tax payments", "Steuerzahlungen zuordnen"],
  "match-payment": ["Allocate bank credit to invoice", "Zahlung der Rechnung zuordnen"],
  "confirm-fee": ["Review conversion fee and evidence", "Umrechnungsgebühr und Nachweis prüfen"],
  "confirm-sale": ["Confirm sale and VAT period", "Umsatz und Voranmeldungszeitraum bestätigen"],
  "restore-backup": ["Restore encrypted backup", "Verschlüsselte Sicherung wiederherstellen"],
  "close-month": ["Close month", "Monat abschließen"],
  "review-year": ["Review the previous year", "Vorjahr prüfen"],
};

export function viewer(locale: Locale, name: string, year: number) {
  const de = locale === "de";
  const root = document.getElementById("root")!;
  const style = document.createElement("style");
  style.textContent = [
    "body {margin:0} #root {padding: 20px; max-width: 1280px; margin:auto}",
    "#timeline {position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:24px;padding:16px 3%;background:#163738;color:white;font:16px system-ui}",
    "#timeline time {font-variant-numeric:tabular-nums;color:#96f4d0} #timeline strong {margin-right:auto}",
    "#events {margin:48px auto;max-width:680px;list-style:none;padding:0 24px;font:16px system-ui}",
    "#events li {padding:12px;border-bottom:1px solid var(--line);opacity:.7}",
    "#events li:first-child {font-weight:600;opacity:1} #root:not(:empty) + #events {display:none}",
  ].join("\n");
  document.head.append(style);
  const title = document.createElement("strong");
  title.textContent = document.title = (de ? "Jahrestest" : "Annual test") + " · " + name + " " + year;
  const timeline = document.createElement("div");
  timeline.id = "timeline";
  const time = document.createElement("time");
  const task = document.createElement("span");
  timeline.append(title, time, task);
  root.before(timeline);
  const events = document.createElement("ol");
  events.id = "events";
  root.after(events);
  const format = new Intl.DateTimeFormat(de ? "de-DE" : "en-GB", {
    timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short",
  });
  return async (utc: number, event: Label) => {
    task.textContent = labels[event][de ? 1 : 0];
    time.textContent = format.format(utc);
    const item = document.createElement("li");
    item.textContent = time.textContent + "  ·  " + task.textContent;
    events.prepend(item);
    if (events.childElementCount > 10) events.lastElementChild!.remove();
    window.scrollTo(0, 0);
    await new Promise((resolve) => setTimeout(resolve, 350));
  };
}
