/**
 * @file Select a VAT period using dated profile settings. src/lib/vat-period.ts
 * supplies the period boundaries. Foreign-currency values may still need a specific
 * month.
 */

"use client";

import { taxSettingsOn } from "@/lib/profile-history";

import { useId } from "react";
import type { Finance } from "@/lib/ledger";
import { formatVatPeriod, vatPeriod, vatPeriodOptions } from "@/lib/vat-period";
import { useLanguage } from "./language-provider";
import { TermHelp } from "./term-help";

/**
 * Resolve frequency on each candidate day. Preserve the distinction between two
 * valuation months inside the same quarterly or annual period.
 */
export function VatPeriodField({
  settings, value, original, suggestion, reference, source, payment, showMonth, disabled, onChange,
}: {
  settings: Finance;
  value: string | null;
  original: string | null;
  suggestion: string | null;
  reference: string;
  source: "purchase" | "invoice" | "bank";
  payment?: string;
  showMonth?: boolean;
  disabled?: boolean;
  onChange: (day: string) => void;
}) {
  const id = useId();
  const { t, dateLocale } = useLanguage();
  const frequencyOn = (day: string) => taxSettingsOn(settings, day).vatFrequency;
  const frequency = frequencyOn(value || suggestion || reference);
  const key = (day: string) => vatPeriod(day, frequencyOn(day));
  const label = (day: string) => formatVatPeriod(day, frequencyOn(day), dateLocale);
  const month = (day: string) => formatVatPeriod(day, "MONTHLY", dateLocale);
  const step = frequency === "YEARLY" ? 12 : frequency === "QUARTERLY" ? 3 : 1;
  const options = vatPeriodOptions(settings, reference, value, [original, suggestion, payment]);
  const samePeriod = suggestion && value && key(suggestion) === key(value);
  // A quarter or year can contain two different valuation months.
  const differentMonth = samePeriod && source !== "bank" &&
    suggestion.slice(0, 7) !== value.slice(0, 7);
  const differs = suggestion && (!samePeriod || differentMonth);
  const showPayment = step > 1 && payment && value && key(value) === key(payment) &&
    payment.slice(0, 7) !== value.slice(0, 7) &&
    payment.slice(0, 7) !== suggestion?.slice(0, 7);
  return (
    <div className="vat-period-field">
      <div className="method-label">
        <label htmlFor={id}>{t("VAT reporting period")}</label>
        <TermHelp term={source === "purchase" ? "vatExpense" : "vatIncome"} />
      </div>
      <select
        id={id}
        disabled={disabled}
        value={value ? key(value) : ""}
        aria-describedby={id + "-hint"}
        onChange={(event) => onChange(options.get(event.target.value)!)}
      >
        {!value && <option value="" disabled>{t("Select…")}</option>}
        {[...options.values()].map((day) => <option key={day} value={key(day)}>{label(day)}</option>)}
      </select>
      <small id={id + "-hint"}>
        {frequency === "NOT_SET" && <span>{t("Showing months until you set your VAT frequency in Business profile.")}</span>}
        {step > 1 && (showMonth || differentMonth) && value && <span>{t("VAT month · {month}", { month: month(value) })}</span>}
        {suggestion && !differs && !disabled && (
          <span>{t(source === "purchase" ? "Based on the expense details." :
            source === "invoice" ? "Based on the service date." : "Based on the bank transaction date.")}</span>
        )}
      </small>
      {differs && !disabled && (
        <button type="button" className="expense-link" onClick={() => onChange(suggestion)}>
          {t("Use suggested period · {period}", { period: differentMonth ? month(suggestion) : label(suggestion) })}
        </button>
      )}
      {showPayment && !disabled && (
        <button type="button" className="expense-link" onClick={() => onChange(payment)}>
          {t("Use payment month · {month}", { month: month(payment) })}
        </button>
      )}
    </div>
  );
}
