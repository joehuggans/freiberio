/**
 * @file Edit settlement evidence for one invoice payment. Bank rates explain the
 * credit. Separate tax valuations are handled in finance-controls.tsx and
 * src/lib/exchange.ts.
 */

"use client";

import type { BankTransaction } from "@/lib/bank";
import type { CurrencyCode } from "@/lib/billing";
import { rateSchema, settlement, euros, type Valuation } from "@/lib/exchange";
import type { Conversion } from "@/lib/ledger";
import { Money } from "./finance-controls";
import { useLanguage } from "./language-provider";
import type { ConversionDraft, conversionTerms } from "@/lib/payment-conversion";

/**
 * Label the rate by source and show the currency direction. Shorten calculated rates
 * for display only, leaving the underlying quote intact.
 */
export function BankRate({ rate, method, from, to }: {
  rate: string;
  method: Conversion["rateMethod"];
  from: CurrencyCode;
  to: CurrencyCode;
}) {
  const { t, dateLocale } = useLanguage();
  const calculated = method === "calculated";
  const value = Number(rate).toLocaleString(dateLocale, {
    maximumFractionDigits: calculated && Number(rate) >= 0.01 ? 6 : 12,
  });
  return (
    <div className="finance-total payment-rate">
      <span>{t(calculated ? "Calculated rate" : method === "statement" ? "Statement rate" : "Exchange rate")}</span>
      <strong>1 {from} {calculated ? "≈" : "="} {value} {to}</strong>
    </div>
  );
}

/**
 * Collect fee evidence and any manual rate source while retaining the user's inputs
 * for each fee currency.
 */
export function ConversionFields({ row, invoice, paymentDate, draft, change, terms, mismatch }: {
  row: BankTransaction;
  invoice: { total: number; currency: CurrencyCode };
  paymentDate: string;
  draft: ConversionDraft;
  change: (draft: ConversionDraft) => void;
  terms: ReturnType<typeof conversionTerms>;
  mismatch: boolean;
}) {
  const { t, formatDay } = useLanguage();
  const { unit, fee, ready, unknown, rate, method } = terms;
  const statedFee = !!row.fee?.amount;
  const validRate = rateSchema.safeParse(rate).success;
  const excessive = unit === invoice.currency && invoice.total > 0 && fee >= invoice.total;
  const currencySelected = draft.feeChoice === "known";
  const update = (patch: Partial<ConversionDraft>) => change({ ...draft, ...patch });
  return (
    <div className="payment-conversion">
      <div className="finance-grid">
        <label className="conversion-choice">
          {t("Conversion fee")}
          <select
            required
            disabled={statedFee}
            value={draft.feeChoice}
            onChange={(e) => update({
              feeChoice: e.target.value as ConversionDraft["feeChoice"], invalidFee: false,
            })}
          >
            <option value="" disabled>{t("Select…")}</option>
            <option value="known">{t("Known fee")}</option>
            <option value="none">{t("No separate fee")}</option>
            <option value="unknown">{t("Fee unknown")}</option>
          </select>
        </label>
        {currencySelected && (
          <label>
            {t("Fee currency")}
            <select disabled={statedFee} value={unit}
              onChange={(e) => update({ currency: e.target.value as CurrencyCode, invalidFee: false })}>
              {[invoice.currency, row.currencyCode].map((currency) => (
                <option key={currency} value={currency}>{currency}</option>
              ))}
            </select>
          </label>
        )}
        {currencySelected && (
          <Money
            key={unit}
            label={t("Fee amount")}
            currency={unit}
            optional
            value={draft.fees[unit] ?? null}
            disabled={statedFee}
            set={(amount) => update({
              fees: { ...draft.fees, [unit]: amount ?? undefined }, invalidFee: false,
            })}
            onValidityChange={(ok) => {
              if (!ok) update({ invalidFee: true });
            }}
          />
        )}
      </div>
      {!draft.feeChoice && (
        <small>{t("Check the conversion receipt for a fee in either currency.")}</small>
      )}
      {unknown && (
        <small>{t("The invoice stays matched. You can enter the fee later without importing another account.")}</small>
      )}
      {statedFee && <small>{t("Fee from the bank statement")}</small>}
      {currencySelected && !draft.invalidFee && draft.fees[unit] === 0 && (
        <small className="posting-warning" role="alert">
          {t("Enter a positive fee or choose “No separate fee”.")}
        </small>
      )}
      {excessive && <small className="posting-warning">{t("The fee must be less than the invoice amount.")}</small>}
      {!unknown && validRate && (
        <BankRate rate={rate} method={method} from={invoice.currency} to={row.currencyCode} />
      )}
      {method === "calculated" && ready && !excessive && invoice.total > 0 && (
        validRate ? <small>{t("Calculated for one invoice paid in full. Check the rate against your conversion receipt.")}</small>
          : <small className="posting-warning">{t("Unable to calculate an exact match. Check the amounts or enter the bank rate in Advanced conversion settings.")}</small>
      )}
      {unknown && !validRate && invoice.total > 0 && (
        <small className="posting-warning">{t("Check the amount and rate.")}</small>
      )}
      {mismatch && !excessive && method === "statement" && (
        <small className="posting-warning" role="alert">
          {t("The statement rate doesn’t match these amounts. Check the fee or enter a corrected rate in Advanced conversion settings.")}
        </small>
      )}
      <details className="finance-advanced">
        <summary>{t("Advanced conversion settings")}</summary>
        <div className="finance-grid">
          <label>
            {t("Conversion date")}
            <input type="date" required min={paymentDate} value={draft.date}
              onChange={(e) => update({ date: e.target.value })} />
          </label>
          {!unknown && !draft.manual && (
            <div className="payment-source">
              <small>{t("Rate source")}</small>
              <span>{method === "statement" ? row.account : t("Invoice and bank transaction")}</span>
            </div>
          )}
        </div>
        {!unknown && <label className="inline-check">
          <input type="checkbox" checked={draft.manual}
            onChange={(e) => update({ manual: e.target.checked })} />
          {t("Enter the bank’s exchange rate manually")}
        </label>}
        {!unknown && draft.manual && (
          <>
            <div className="finance-grid">
              <label>
                {t("Exchange rate")} · {row.currencyCode}/{invoice.currency}
                <input required inputMode="decimal" value={draft.rate} aria-invalid={!!draft.rate && !validRate}
                  onChange={(e) => update({ rate: e.target.value.trim().replace(",", ".") })} />
              </label>
              <label>
                {t("Rate source")}
                <input required maxLength={250} value={draft.source}
                  onChange={(e) => update({ source: e.target.value })} />
              </label>
            </div>
            <small>{t("Enter where you found the rate, such as a bank statement or conversion receipt.")}</small>
          </>
        )}
      </details>
      {paymentDate && (!draft.date || draft.date < paymentDate) && (
        <small className="posting-warning">{t("Set the conversion date to {date} or later in Advanced conversion settings.", { date: formatDay(paymentDate) })}</small>
      )}
      {!unknown && draft.manual && (!validRate || !draft.source.trim()) && (
        <small className="posting-warning">{t("Enter a valid exchange rate and its source in Advanced conversion settings.")}</small>
      )}
    </div>
  );
}

/**
 * Separate known bank amounts from values that still depend on a receipt-day exchange
 * rate.
 */
export function ConversionBreakdown({
  payment, currency, rate, fee, unit, income,
}: {
  payment: { amount: number; currency: CurrencyCode };
  currency: CurrencyCode;
  rate: string;
  fee: number;
  unit: CurrencyCode;
  income?: Valuation;
}) {
  const { t, formatRate } = useLanguage();
  const money = (n: number) => formatRate(n, currency);
  let result;
  try {
    result = settlement(payment.amount, payment.currency, currency, rate, fee, unit);
  } catch {
    return null;
  }
  // An incomplete receipt-day rate must not hide the known bank amounts.
  let receivedValue: number | undefined;
  if (currency === "EUR" && income) {
    try {
      receivedValue = euros(payment.amount, income);
    } catch {}
  }
  const difference = receivedValue === undefined ? 0 : result.before - receivedValue;
  return (
    <details className="finance-advanced conversion-breakdown" open>
      <summary>{t("Conversion breakdown")}</summary>
      <div className="finance-info">
        {receivedValue !== undefined && (
          <div className="finance-total">
            <span>{t("Payment before fees (EÜR)")}</span>
            <strong>{money(receivedValue)}</strong>
          </div>
        )}
        {difference !== 0 && (
          <div className="finance-total">
            <span>{t(difference > 0 ? "Exchange gain" : "Exchange loss")}</span>
            <strong>{difference > 0 ? "+" : "−"} {money(Math.abs(difference))}</strong>
          </div>
        )}
        {fee > 0 && (
          <>
            {(receivedValue === undefined || difference !== 0) && (
              <div className="finance-total">
                <span>{t("Converted amount before fees")}</span>
                <strong>{money(result.before)}</strong>
              </div>
            )}
            <div className="finance-total">
              <span>{unit === currency ? t("Conversion fee")
                : t("Conversion fee ({amount})", { amount: formatRate(fee, unit) })}</span>
              <strong>− {money(result.fee)}</strong>
            </div>
          </>
        )}
        {fee === 0 && <small>{t("No separate fee")}</small>}
        <div className="finance-total conversion-net">
          <strong>{t("Amount received")}</strong>
          <strong>{money(result.net)}</strong>
        </div>
      </div>
    </details>
  );
}
