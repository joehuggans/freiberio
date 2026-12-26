/**
 * @file Review the dates, fees and valuations of a saved invoice payment.
 * Fetch public rate suggestions only when src/lib/sale-review.ts requests them.
 */

"use client";

import { taxSettingsOn } from "@/lib/profile-history";
import { useState, useId } from "react";
import { nearBoundary } from "@/lib/accounting";
import {
  draftOf,
  type Finance,
  type Draft,
  type SalesInvoice,
  type Conversion,
} from "@/lib/ledger";
import {
  BankRate,
  ConversionFields,
  ConversionBreakdown,
} from "./payment-conversion";
import { ExternalDetails } from "./income-fields";
import { type BankTransaction } from "@/lib/bank";
import { useLanguage } from "./language-provider";
import { VatPeriodField } from "./vat-period-field";
import { useUnsavedChanges } from "./navigation";
import { DrawerActions } from "./dialog";
import { BankFacts } from "./bank-split";
import { PreviewActions } from "./preview-actions";
import {
  PostingEstimate,
  YearEndCheck,
  Valuations,
  useVatRates,
  reviewMessage,
  type Actions,
} from "./finance-controls";
import { conversionDraft } from "@/lib/payment-conversion";
import { reviewSettlement, saleReview } from "@/lib/sale-review";

type Props = { data: Finance; row: BankTransaction; actions: Actions };

/**
 * Review one saved receipt's dates, fees and valuations. Show the proposed posting
 * before requesting an explicit acknowledgement.
 */
export function RecordedSale({
  data,
  row,
  actions,
  invoice,
  conversion,
  unlink,
  edit,
}: {
  invoice: SalesInvoice;
  conversion: Conversion;
  unlink: () => void;
  edit: (draft: Draft) => void;
} & Props) {
  const { t, formatDay, formatRate, formatCurrency } = useLanguage();
  const b = data.ledger;
  const formId = useId();
  const payment = b.payments.find((p) => p.id === conversion.paymentId)!;
  const fee = b.expenses.find((e) => e.id === conversion.feeExpense);
  const cross = invoice.currency !== row.currencyCode;
  const [details, setDetails] = useState({
    date: payment.date,
    conversionDate: conversion.date,
    source: conversion.source,
  });
  const editableFee =
    cross &&
    !conversion.confirmed &&
    !fee &&
    !row.fee?.amount &&
    !b.classifications.some((item) => item.conversionId === conversion.id);
  const [editing, editFee] = useState(conversion.fee === null);
  const [draft, setDraft] = useState<ReturnType<typeof conversionDraft>>(
    () => ({
      ...conversionDraft(row),
      date: conversion.date,
      feeChoice: conversion.fee === null ? "unknown" : "none",
      manual: conversion.rateMethod === "manual" || !conversion.rateMethod,
      rate: conversion.rate,
      source: conversion.source,
    }),
  );
  const [reviewed, setReviewed] = useState(!!conversion.fxReviewed);
  const [oneOff, setOneOff] = useState(!!conversion.oneOff);
  const [selectedDate, setDate] = useState(conversion.vatDate);
  const [entered, setRates] = useState(conversion.valuations);

  const settlement = reviewSettlement(
    row,
    invoice,
    conversion,
    details,
    editing ? draft : undefined,
  );
  const {
    fx,
    current,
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
  } = settlement;
  const rates = useVatRates(suggest ? "GBP" : null);
  const {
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
  } = saleReview(b, payment, settlement, rates, {
    selectedDate,
    entered,
    oneOff,
    reviewed,
  });
  const savedPayment =
    !conversion.confirmed &&
    !edits &&
    !actions.skip &&
    (sterling || pendingFee);
  useUnsavedChanges(changed && !actions.busy, t("Discard unsaved changes?"));

  function changeDetail(patch: Partial<typeof details>) {
    setDetails({ ...details, ...patch });
    if (patch.date || patch.conversionDate) setOneOff(false);
    setReviewed(false);
  }

  const save = (confirmed: boolean) => actions.save(command(confirmed));

  return (
    <form
      id={formId}
      className="finance-item"
      onSubmit={(ev) => {
        ev.preventDefault();
        const submit = (ev.nativeEvent as SubmitEvent).submitter;
        const confirm =
          submit instanceof HTMLButtonElement && submit.value === "confirm";
        if (
          actions.busy ||
          !validDates ||
          !validFee ||
          (conversion.confirmed && !changed) ||
          (savedPayment && !confirm) ||
          (confirm && !eligible)
        )
          return;
        void save(confirm);
      }}
    >
      <section className="payment-amounts finance-info">
        <div className="finance-total">
          <strong>{t("Payment recorded")}</strong>
          <span>{formatDay(details.date || payment.date)}</span>
        </div>
        <div className="finance-total">
          <span>
            {invoice.number} · {invoice.client}
          </span>
          <strong>{formatRate(payment.amount, invoice.currency)}</strong>
        </div>
        {cross && (
          <div className="finance-total">
            <span>
              {t("Amount received")} · {row.account}
            </span>
            <strong>{formatRate(row.amountMinor, row.currencyCode)}</strong>
          </div>
        )}
        {(cross || fee) && !editing && (
          <div className="finance-total">
            <span>{t("Conversion fee")}</span>
            <span className="payment-fee">
              {fee ? formatRate(fee.total, fee.currency) : t("No separate fee")}
              {fee && (
                <button
                  type="button"
                  className="expense-link"
                  disabled={changed || actions.busy}
                  onClick={() => edit(draftOf(b, fee))}
                >
                  {t(fee.confirmed ? "Edit expense" : "Review fee")}
                </button>
              )}
              {editableFee && (
                <button
                  type="button"
                  className="expense-link"
                  onClick={() => {
                    setDraft({
                      ...draft,
                      date: details.conversionDate,
                      source: details.source,
                    });
                    editFee(true);
                    setReviewed(false);
                  }}
                >
                  {t("Change fee")}
                </button>
              )}
            </span>
          </div>
        )}
      </section>
      {fee && changed && (
        <small>{t("Save the sale before editing the separate fee.")}</small>
      )}
      <details className="finance-advanced payment-details">
        <summary>{t("Payment details")}</summary>
        {cross && (
          <div className="finance-info">
            <BankFacts row={row} />
            <small>
              {t("Amount received")} · {formatDay(row.date)} ·{" "}
              {formatRate(row.amountMinor, row.currencyCode)}
            </small>
          </div>
        )}
        {invoice.external && (
          <ExternalDetails invoice={invoice.external} data={data} />
        )}
        <div className="finance-grid">
          <label>
            {t("Payment date")}
            <input
              type="date"
              required
              value={details.date}
              onChange={(ev) =>
                changeDetail({
                  date: ev.target.value,
                  ...(!cross && !fee
                    ? { conversionDate: ev.target.value }
                    : {}),
                })
              }
            />
          </label>
          {cross && !editing && (
            <label>
              {t("Conversion date")}
              <input
                type="date"
                required
                disabled={!!fee}
                min={details.date}
                value={details.conversionDate}
                onChange={(ev) =>
                  changeDetail({ conversionDate: ev.target.value })
                }
              />
            </label>
          )}
        </div>
        {cross && !editing && (
          <div className="payment-conversion">
            <BankRate
              rate={conversion.rate}
              method={conversion.rateMethod}
              from={invoice.currency}
              to={row.currencyCode}
            />
            {conversion.rateMethod === "calculated" ||
            conversion.rateMethod === "statement" ? (
              <small>
                {t("Rate source")} ·{" "}
                {conversion.rateMethod === "calculated"
                  ? t("Invoice and bank transaction")
                  : details.source}
              </small>
            ) : (
              <label>
                {t("Rate source")}
                <input
                  maxLength={250}
                  required
                  value={details.source}
                  onChange={(ev) => changeDetail({ source: ev.target.value })}
                />
              </label>
            )}
          </div>
        )}
        {fee && (
          <small>
            {t(
              "Reverse the bank conversion to change this fee or its payment.",
            )}
          </small>
        )}
      </details>
      {fx && (
        <>
          <ConversionFields
            row={row}
            invoice={invoice}
            paymentDate={details.date}
            draft={draft}
            terms={fx}
            mismatch={mismatch}
            change={(value) => {
              if (value.date !== draft.date) setOneOff(false);
              setDraft(value);
              setReviewed(false);
            }}
          />
          {conversion.fee !== null && (
            <button
              type="button"
              className="expense-link"
              onClick={() => {
                editFee(false);
                setReviewed(false);
              }}
            >
              {t("Cancel fee change")}
            </button>
          )}
          {conflict && (
            <small className="posting-warning">
              {t(
                "The invoice or fee conflicts with the original statement. Check the invoice, fee currency and amount.",
              )}
            </small>
          )}
          {mismatch && fx.method === "manual" && (
            <small className="posting-warning">
              {t("The net payment must equal the bank credit.")}
            </small>
          )}
        </>
      )}
      {!validDates && (
        <small className="posting-warning">
          {t("Enter the source and a conversion date on or after payment.")}
        </small>
      )}
      {canValue && (
        <>
          {vatApplies && (
            <div className="finance-stack">
              <small>
                {t("Service completed on {date}", {
                  date: formatDay(invoice.serviceDate),
                })}
              </small>
              <VatPeriodField
                settings={data}
                value={vatDate}
                original={conversion.vatDate}
                suggestion={invoice.serviceDate}
                reference={invoice.serviceDate}
                payment={
                  invoice.lines.some(
                    (line) => line.reason === "REVERSE_CHARGE_EU",
                  )
                    ? undefined
                    : details.date
                }
                source="invoice"
                showMonth={sterling}
                onChange={(day) => {
                  setDate(day);
                  setReviewed(false);
                }}
              />
            </div>
          )}
          <Valuations
            currency={invoice.currency}
            date={details.date}
            vatDate={vatDate ?? invoice.serviceDate}
            required={sterling}
            review={suggest ? { rates, suggestions } : undefined}
            values={explicit}
            set={(v) => {
              setRates(v);
              setReviewed(false);
            }}
            amount={invoice.total}
            vatAmount={invoice.lines.reduce((sum, line) => sum + line.net, 0)}
          />
          {cross && current.fee !== null && (
            <ConversionBreakdown
              payment={payment}
              currency={row.currencyCode}
              rate={current.rate}
              fee={current.fee}
              unit={current.feeCurrency}
              income={valuations.find(
                (v) => v.purpose === "income" && v.date === details.date,
              )}
            />
          )}
          {boundary && (
            <YearEndCheck
              date={nearBoundary(details.date) ? details.date : conversionDate}
              paymentDate={details.date}
              checked={oneOff}
              onChange={(value) => {
                setOneOff(value);
                setReviewed(false);
              }}
            />
          )}
          {suggest && !preview.reason && (
            <section className="review-check conversion-check">
              <strong>{t("Check the conversion")}</strong>
              <p id={formId + "-conversion"}>
                {t(
                  "The client paid {paid}. Your bank shows {received}. Check the VAT period and both valuations above.",
                  {
                    paid: formatRate(payment.amount, invoice.currency),
                    received: formatRate(row.amountMinor, row.currencyCode),
                  },
                )}
              </p>
              {preview.entries.some((entry) => entry.difference) && (
                <p>
                  {t("Check the exchange gain or loss in the breakdown too.")}
                </p>
              )}
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={reviewed}
                  aria-describedby={formId + "-conversion"}
                  onChange={(ev) => setReviewed(ev.target.checked)}
                />
                {t(
                  "I’ve checked the figures. This conversion covers only invoice {number}.",
                  {
                    number: invoice.number,
                  },
                )}
              </label>
            </section>
          )}
          <PostingEstimate
            entries={preview.entries}
            frequency={
              taxSettingsOn(data, vatDate || invoice.serviceDate).vatFrequency
            }
          />
        </>
      )}
      {validFee &&
        validDates &&
        preview.reason &&
        !(
          boundary &&
          preview.reason ===
            "Check whether this invoice payment was due on a regular schedule."
        ) && (
          <p className="posting-warning">{t(reviewMessage(preview.reason))}</p>
        )}
      <button
        type="button"
        className="expense-link"
        disabled={actions.busy}
        onClick={unlink}
        aria-label={
          t("Unlink payment") +
          " · " +
          formatCurrency(payment.amount, payment.currency)
        }
      >
        {t("Unlink payment")}
      </button>
      <DrawerActions>
        {savedPayment ? (
          <>
            <button
              type="button"
              className={pendingFee ? "button primary" : "button secondary"}
              disabled={actions.busy}
              onClick={actions.close}
            >
              {t(pendingFee ? "Done" : "Finish later")}
            </button>
            {canValue && !preview.reason && (
              <button
                type="button"
                className="button primary"
                disabled={actions.busy || !eligible}
                onClick={() => void save(true)}
              >
                {t("Complete tax review")}
              </button>
            )}
          </>
        ) : (
          <PreviewActions
            actions={actions}
            form={formId}
            disabled={actions.busy || !validDates || !validFee}
            eligible={eligible}
            confirmLabel={sterling ? t("Complete tax review") : undefined}
            confirmed={conversion.confirmed && !changed}
            advancesBatch={!!actions.skip}
            unchanged={!changed}
            cancel={t("Cancel")}
            warning={
              changed && conversion.confirmed
                ? t(
                    "Saving without confirmation removes the previous entry from the tax preview.",
                  )
                : undefined
            }
            reopen={{
              id: conversion.id,
              kind: "sale",
              revision: b.revision,
              effect: t(
                "This removes the sale from the tax preview until you confirm it again. The invoice stays linked.",
              ),
            }}
          />
        )}
      </DrawerActions>
    </form>
  );
}
