/**
 * @file Preview a saved payment before tax confirmation. Keep settlement
 * evidence independent of income and VAT valuations. vault/bank-tax-review.ts
 * checks the actual command, including the user's acknowledgement.
 */

import { invoicePreview, nearBoundary } from "./accounting";
import type { BankTransaction } from "./bank";
import { suggestedSaleRates, type Rates, type Valuation } from "./exchange";
import {
  invoiceBalances,
  orderInstalments,
  type Conversion,
  type Ledger,
  type Payment,
  type SalesInvoice,
} from "./ledger";
import {
  checkSettlement,
  conversionTerms,
  type ConversionDraft,
} from "./payment-conversion";
import type { BankRequest } from "./vault/bank-commands";

type Details = { date: string; conversionDate: string; source: string };

/**
 * Check the proposed settlement before the drawer requests public rate data.
 * A saved fee is trusted here until the user opens the correction fields.
 */
export function reviewSettlement(
  row: BankTransaction,
  invoice: SalesInvoice,
  conversion: Conversion,
  details: Details,
  draft?: ConversionDraft,
) {
  const fx = draft ? conversionTerms(row, invoice, draft) : null;
  const terms = fx
    ? {
        fee: fx.unknown ? null : fx.fee,
        feeCurrency: fx.unit,
        rate: fx.rate,
        rateMethod: fx.method,
        source: fx.source,
      }
    : null;
  const correction =
    terms &&
    (terms.fee !== conversion.fee ||
      terms.rate !== conversion.rate ||
      terms.source !== conversion.source ||
      terms.rateMethod !== conversion.rateMethod)
      ? terms
      : undefined;
  const current = { ...conversion, source: details.source, ...(terms ?? {}) };
  const conversionDate = draft ? draft.date : details.conversionDate;
  const check = fx?.ready ? checkSettlement(row, invoice, fx) : undefined;
  const mismatch = !!check?.mismatch;
  const conflict = !!check?.conflict;
  const validFee =
    !fx || (fx.ready && !mismatch && !conflict && !!fx.source.trim());
  const validDates =
    !!details.date && !!current.source.trim() && conversionDate >= details.date;
  const pendingFee = current.fee === null;
  const vatApplies = invoice.status === "REGULAR";
  const sterling = invoice.currency === "GBP" && row.currencyCode === "EUR";
  const canValue = !pendingFee && validFee && validDates;
  const suggest = sterling && vatApplies && canValue;
  return {
    row,
    invoice,
    conversion,
    details,
    fx,
    current,
    correction,
    conversionDate,
    conflict,
    mismatch,
    validFee,
    validDates,
    pendingFee,
    sterling,
    vatApplies,
    canValue,
    suggest,
  };
}

type ReviewInput = {
  selectedDate: Conversion["vatDate"];
  entered: Valuation[];
  oneOff: boolean;
  reviewed: boolean;
};

/**
 * Preview the proposed instalment in payment order. Suggestions can contribute
 * to confirmation, but only explicit choices belong in a draft save.
 */
export function saleReview(
  ledger: Ledger,
  payment: Payment,
  settlement: ReturnType<typeof reviewSettlement>,
  rates: Rates,
  { selectedDate, entered, oneOff, reviewed }: ReviewInput,
) {
  const {
    row,
    invoice,
    conversion,
    details,
    current,
    correction,
    conversionDate,
    pendingFee,
    sterling,
    vatApplies,
    canValue,
    suggest,
  } = settlement;
  const vatDate = selectedDate ?? (vatApplies ? invoice.serviceDate : null);
  const suggestions = suggest
    ? suggestedSaleRates(
        rates,
        vatDate!,
        details.date,
        conversionDate,
        current.rate,
        current.source,
      )
    : [];
  // Suggestions never overwrite entered values or dirty an untouched form.
  const explicit = pendingFee
    ? conversion.valuations.filter((v) => v.purpose !== "income")
    : entered;
  const valuations = [
    ...explicit,
    ...suggestions.filter(
      (s) => !explicit.some((v) => v.purpose === s.purpose),
    ),
  ];
  const boundary =
    sterling &&
    vatApplies &&
    (nearBoundary(details.date) || nearBoundary(conversionDate));
  const nonRecurring = boundary && oneOff ? true : undefined;

  // The proposed date can move this payment across an earlier instalment.
  const ordered =
    details.date === payment.date
      ? ledger
      : orderInstalments(ledger, new Set([invoice.id]), {
          id: payment.id,
          date: details.date,
        });
  // Show the calculation before acknowledgement. Saving still requires
  // explicit review and the ledger checks the actual acknowledgement.
  const preview = invoicePreview(
    invoice,
    { ...payment, date: details.date },
    {
      ...current,
      date: conversionDate,
      vatDate,
      valuations,
      oneOff: nonRecurring,
      fxReviewed: sterling,
    },
    row.currencyCode,
    invoiceBalances(ordered).before(payment.id),
  );
  const eligible = canValue && !preview.reason && (!sterling || reviewed);
  const edits =
    !!nonRecurring !== !!conversion.oneOff ||
    !!correction ||
    selectedDate !== conversion.vatDate ||
    JSON.stringify(explicit) !== JSON.stringify(conversion.valuations) ||
    details.date !== payment.date ||
    conversionDate !== conversion.date ||
    details.source !== conversion.source;
  const changed = edits || reviewed !== !!conversion.fxReviewed;

  function command(
    confirmed: boolean,
  ): Extract<BankRequest, { action: "reviewSale" }> {
    return {
      action: "reviewSale",
      payment: { ...details, conversionDate },
      correction,
      oneOff: nonRecurring,
      revision: ledger.revision,
      id: conversion.id,
      ...(sterling ? { fxReviewed: reviewed } : {}),
      confirmed,
      vatDate,
      valuations: confirmed ? valuations : explicit,
    };
  }

  return {
    vatDate,
    suggestions,
    explicit,
    valuations,
    boundary,
    preview,
    eligible,
    edits,
    changed,
    command,
  };
}
