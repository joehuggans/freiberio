/**
 * @file Interpret the bank evidence shared by incoming-payment.ts and sale-review.ts.
 * This only previews a settlement. The vault checks it again against the ledger.
 */

import type { BankTransaction } from "./bank";
import type { CurrencyCode } from "./billing";
import { rateFromAmounts, settlement } from "./exchange";
import { matchesStatement } from "./ledger";

export type ConversionDraft = {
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
  const unit =
    feeChoice === "known"
      ? (draft.currency ?? invoice.currency)
      : row.currencyCode;
  const fee =
    feeChoice === "known" && !draft.invalidFee ? (draft.fees[unit] ?? 0) : 0;
  const feeKnown = feeChoice === "none" || (feeChoice === "known" && fee > 0);
  // An unknown fee can reconcile a credit provisionally. The ratio absorbs
  // any charge, so even a supplied statement rate must stay out of this
  // calculation until the fee is resolved.
  const method = unknown
    ? "net"
    : draft.manual
      ? "manual"
      : row.rate
        ? "statement"
        : "calculated";
  const rate = unknown
    ? rateFromAmounts(
        invoice.total,
        invoice.currency,
        row.amountMinor,
        row.currencyCode,
        0,
        unit,
      )
    : draft.manual
      ? draft.rate
      : (row.rate ??
        (feeKnown
          ? rateFromAmounts(
              invoice.total,
              invoice.currency,
              row.amountMinor,
              row.currencyCode,
              fee,
              unit,
            )
          : null));
  return {
    fee,
    unit,
    ready: feeKnown || unknown,
    unknown,
    method,
    rate: rate ?? "",
    source: method === "manual" ? draft.source : row.account,
  } as const;
}

/**
 * An incomplete quote can fail to produce a net amount. Check the original
 * amount and fee independently so a conflicting statement remains visible.
 */
export function checkSettlement(
  row: BankTransaction,
  invoice: { total: number; currency: CurrencyCode },
  { rate, fee, unit }: { rate: string; fee: number; unit: CurrencyCode },
) {
  let result;
  try {
    result = settlement(
      invoice.total,
      invoice.currency,
      row.currencyCode,
      rate,
      fee,
      unit,
    );
  } catch {
    // Invalid intermediate input cannot establish a match.
  }
  return {
    result,
    mismatch: result?.net !== row.amountMinor,
    conflict: !matchesStatement(row, invoice, fee, unit),
  };
}
