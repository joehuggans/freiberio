"use client";

import { useId } from "react";
import type { VatFrequency } from "@/lib/billing";
import { formatVatPeriod, periodDate, vatPeriod } from "@/lib/vat-period";
import { useLanguage } from "./language-provider";
import { TermHelp } from "./term-help";

export function VatPeriodField({
  frequency, value, original, suggestion, reference, source, payment, showMonth, disabled, onChange,
}: {
  frequency: VatFrequency;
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
  const key = (day: string) => vatPeriod(day, frequency);
  const label = (day: string) => formatVatPeriod(day, frequency, dateLocale);
  const month = (day: string) => formatVatPeriod(day, "MONTHLY", dateLocale);
  const years = new Set<number>();
  for (const day of [reference, value, original, suggestion, payment]) {
    if (!day) continue;
    const year = Number(day.slice(0, 4));
    for (const y of [year - 1, year, year + 1]) if (y > 0 && y <= 9999) years.add(y);
  }
  const step = frequency === "YEARLY" ? 12 : frequency === "QUARTERLY" ? 3 : 1;
  const options = Array.from(years).sort((a, b) => a - b).flatMap((year) =>
    Array.from({ length: 12 / step }, (_, i) =>
      String(year).padStart(4, "0") + "-" + String(1 + i * step).padStart(2, "0") + "-01",
    ),
  );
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
        onChange={(event) => onChange(periodDate(
          event.target.value, frequency, [original, suggestion, payment],
        ))}
      >
        {!value && <option value="" disabled>{t("Select…")}</option>}
        {options.map((day) => <option key={day} value={key(day)}>{label(day)}</option>)}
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
