/**
 * @file Edit settlement evidence for one invoice payment. Bank rates explain the
 * credit. Separate tax valuations are handled in finance-controls.tsx and
 * src/lib/exchange.ts.
 */

"use client";

import type { BankTransaction } from "@/lib/bank";
import type { CurrencyCode } from "@/lib/billing";
import { rateFromAmounts, rateSchema } from "@/lib/exchange";
import type { Conversion } from "@/lib/ledger";
import { Money } from "./finance-controls";
import { useLanguage } from "./language-provider";

type ConversionDraft = {
  date: string;
  feeChoice: "" | "known" | "none" | "unknown";
  currency?: CurrencyCode;
  fees: Partial<Record<CurrencyCode, number>>;
  invalidFee: boolean;
  manual: boolean;
  rate: string;
  source: string;
};

/**
 * Seed positive statement fees and the booking date. A missing fee decision remains
 * open even if the statement reports zero.
 */
export function conversionDraft(row: BankTransaction): ConversionDraft {
  // A zero in a receiving account can omit a fee taken in the other currency.
  const fee = row.fee?.amount ? row.fee : undefined;
  return {
    date: row.date,
    feeChoice: fee ? "known" : "",
    currency: fee?.currency,
    fees: fee ? { [fee.currency]: fee.amount } : {},
    invalidFee: false,
    manual: false,
    rate: "",
    source: "",
  };
}

/**
 * Resolve fee currency and rate source for the receipt preview. An unknown fee
 * permits a provisional net ratio. The resulting rate cannot establish the fee
 * independently.
 */
export function conversionTerms(
  row: BankTransaction,
  invoice: { total: number; currency: CurrencyCode },
  draft: ConversionDraft,
) {
  const { feeChoice } = draft;
  const unknown = feeChoice === "unknown";
  const unit = feeChoice === "known" ? draft.currency ?? invoice.currency : row.currencyCode;
  const fee = feeChoice === "known" && !draft.invalidFee ? draft.fees[unit] ?? 0 : 0;
  const feeKnown = feeChoice === "none" || (feeChoice === "known" && fee > 0);
  // An unknown fee can reconcile a credit provisionally. The ratio absorbs
  // any charge, so even a supplied statement rate must stay out of this
  // calculation until the fee is resolved.
  const method = unknown ? "net" : draft.manual ? "manual" : row.rate ? "statement" : "calculated";
  const rate = unknown
    ? rateFromAmounts(invoice.total, invoice.currency, row.amountMinor, row.currencyCode, 0, unit)
    : draft.manual ? draft.rate : row.rate ?? (feeKnown
    ? rateFromAmounts(invoice.total, invoice.currency, row.amountMinor, row.currencyCode, fee, unit)
    : null);
  return {
    fee, unit, ready: feeKnown || unknown, unknown, method, rate: rate ?? "",
    source: method === "manual" ? draft.source : row.account,
  } as const;
}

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
