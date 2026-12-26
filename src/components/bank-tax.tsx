/**
 * @file Classification and review drawers for bank rows. Prepare local drafts and
 * previews here. src/lib/vault/bank.ts validates each command against the complete
 * workspace. See docs/business-rules.md.
 */

"use client";

import { taxSettingsOn } from "@/lib/profile-history";
import { billPairs, type BillShare } from "@/lib/bill-pairs";
import { useState, useMemo, useId } from "react";
import { directPreview, invoicePreview, nearBoundary } from "@/lib/accounting";
import {
  invoiceBalances,
  orderInstalments,
  directTypes,
  values,
  draftOf,
  conversionLeg,
  newExpense,
  bankBalances,
  personalLimit,
  sameClassification,
  progress,
  matchScore,
  matchesStatement,
  matchReasons,
  evidence,
  type Finance,
  type Classification,
  type Draft,
  type SalesInvoice,
  type Conversion,
} from "@/lib/ledger";
import { settlement, euros, suggestedSaleRates, type Valuation } from "@/lib/exchange";
import { BankRate, ConversionFields, conversionDraft, conversionTerms } from "./payment-conversion";
import type { CurrencyCode } from "@/lib/billing";
import { FileCheck2, FileUp, Wallet } from "lucide-react";
import { externalInvoiceSchema, includedVat, incomeTypes, type IncomeType } from "@/lib/external-invoice";
import { ExternalFields, ExternalDetails, ExportHelp, IncomeStatus, IncomeVat, newExternalBill } from "./income-fields";
import { parseInteractiveAmount, statementParty, type BankTransaction } from "@/lib/bank";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";
import { VatPeriodField } from "./vat-period-field";
import { useUnsavedChanges } from "./navigation";
import { ExpenseEditor } from "./expense-editor";
import { makePayment, attach } from "./expense-payments";
import { ExpenseUnlink, ReverseSale } from "./bank-links";
import { Dialog, DrawerActions } from "./dialog";
import { allocationIndex, BankFacts, SplitSummary } from "./bank-split";
import { PreviewActions, saveWithoutConfirming } from "./preview-actions";
import {
  Money,
  PostingEstimate,
  YearEndCheck,
  Valuations,
  useVatRates,
  reviewMessage,
  type Actions,
} from "./finance-controls";

type Props = { data: Finance; row: BankTransaction; actions: Actions };

/**
 * Separate known bank amounts from values that still depend on a receipt-day exchange
 * rate.
 */
function ConversionBreakdown({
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

/**
 * Review one saved receipt's dates, fees and valuations. Show the proposed posting
 * before requesting an explicit acknowledgement.
 */
function RecordedSale({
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
  const sterling = invoice.currency === "GBP" && row.currencyCode === "EUR";
  const [details, setDetails] = useState({
    date: payment.date,
    conversionDate: conversion.date,
    source: conversion.source,
  });
  const editableFee = cross && !conversion.confirmed && !fee &&
    !row.fee?.amount && !b.classifications.some((item) => item.conversionId === conversion.id);
  const [editing, editFee] = useState(conversion.fee === null);
  const [draft, setDraft] = useState<ReturnType<typeof conversionDraft>>(() => ({
    ...conversionDraft(row), date: conversion.date,
    feeChoice: conversion.fee === null ? "unknown" : "none",
    manual: conversion.rateMethod === "manual" || !conversion.rateMethod,
    rate: conversion.rate, source: conversion.source,
  }));
  const fx = editing ? conversionTerms(row, invoice, draft) : null;
  const terms = fx ? {
    fee: fx.unknown ? null : fx.fee, feeCurrency: fx.unit, rate: fx.rate,
    rateMethod: fx.method, source: fx.source,
  } : null;
  const correction = terms && (terms.fee !== conversion.fee || terms.rate !== conversion.rate ||
    terms.source !== conversion.source || terms.rateMethod !== conversion.rateMethod) ? terms : undefined;
  const current = { ...conversion, source: details.source, ...(terms ?? {}) };
  const conversionDate = editing ? draft.date : details.conversionDate;
  let mismatch = false;
  if (fx?.ready) {
    try {
      mismatch = settlement(invoice.total, invoice.currency, row.currencyCode,
        fx.rate, fx.fee, fx.unit).net !== row.amountMinor;
    } catch { mismatch = true; }
  }
  const conflict = fx?.ready && !matchesStatement(row, invoice, fx.fee, fx.unit);
  const validFee = !fx || (fx.ready && !mismatch && !conflict && !!fx.source.trim());
  const validDates = !!details.date && !!current.source.trim() && conversionDate >= details.date;
  const pendingFee = current.fee === null;
  const [reviewed, setReviewed] = useState(!!conversion.fxReviewed);
  const [oneOff, setOneOff] = useState(!!conversion.oneOff);
  const [selectedDate, setDate] = useState(conversion.vatDate);
  const vatApplies = invoice.status === "REGULAR";
  const vatDate = selectedDate ?? (vatApplies ? invoice.serviceDate : null);
  const [entered, setRates] = useState(conversion.valuations);
  const canValue = !pendingFee && validFee && validDates;
  const suggest = sterling && vatApplies && canValue;
  const rates = useVatRates(suggest ? "GBP" : null);
  const suggestions = suggest ? suggestedSaleRates(
    rates, vatDate!, details.date, conversionDate, current.rate, current.source,
  ) : [];
  // Suggestions never overwrite entered values or dirty an untouched form.
  const explicit = pendingFee ? conversion.valuations.filter((v) => v.purpose !== "income") : entered;
  const valuations = [...explicit, ...suggestions.filter((s) =>
    !explicit.some((v) => v.purpose === s.purpose))];
  const boundary = sterling && vatApplies && (nearBoundary(details.date) || nearBoundary(conversionDate));
  const nonRecurring = boundary && oneOff ? true : undefined;
  function changeDetail(patch: Partial<typeof details>) {
    setDetails({ ...details, ...patch });
    if (patch.date || patch.conversionDate) setOneOff(false);
    setReviewed(false);
  }
  // Show the calculation before acknowledgement. Saving still requires
  // explicit review and the ledger checks the actual acknowledgement.
  const preview = invoicePreview(
    invoice,
    { ...payment, date: details.date },
    {
      ...current, date: conversionDate, vatDate, valuations,
      oneOff: nonRecurring, fxReviewed: sterling,
    },
    row.currencyCode,
    invoiceBalances(details.date === payment.date ? b :
      orderInstalments(b, new Set([invoice.id]), { id: payment.id, date: details.date })).before(payment.id),
  );
  const eligible = canValue && !preview.reason && (!sterling || reviewed);
  const edits =
    !!nonRecurring !== !!conversion.oneOff ||
    !!correction || selectedDate !== conversion.vatDate ||
    JSON.stringify(explicit) !== JSON.stringify(conversion.valuations) ||
    details.date !== payment.date || conversionDate !== conversion.date ||
    details.source !== conversion.source;
  const changed = edits || reviewed !== !!conversion.fxReviewed;
  const savedPayment = !conversion.confirmed && !edits && !actions.skip && (sterling || pendingFee);
  useUnsavedChanges(changed && !actions.busy, t("Discard unsaved changes?"));
  const save = (confirmed: boolean) =>
    actions.save({
      action: "reviewSale",
      payment: { ...details, conversionDate },
      correction, oneOff: nonRecurring,
      revision: b.revision,
      id: conversion.id,
      ...(sterling ? { fxReviewed: reviewed } : {}),
      confirmed,
      vatDate,
      valuations: confirmed ? valuations : explicit,
    });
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
          !validDates || !validFee ||
          (conversion.confirmed && !changed) || (savedPayment && !confirm) ||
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
          <span>{invoice.number} · {invoice.client}</span>
          <strong>{formatRate(payment.amount, invoice.currency)}</strong>
        </div>
        {cross && (
          <div className="finance-total">
            <span>{t("Amount received")} · {row.account}</span>
            <strong>{formatRate(row.amountMinor, row.currencyCode)}</strong>
          </div>
        )}
        {(cross || fee) && !editing && (
          <div className="finance-total">
            <span>{t("Conversion fee")}</span>
            <span className="payment-fee">
              {fee ? formatRate(fee.total, fee.currency) : t("No separate fee")}
              {fee && (
                <button type="button" className="expense-link"
                  disabled={changed || actions.busy} onClick={() => edit(draftOf(b, fee))}>
                  {t(fee.confirmed ? "Edit expense" : "Review fee")}
                </button>
              )}
              {editableFee && (
                <button type="button" className="expense-link"
                  onClick={() => {
                    setDraft({ ...draft, date: details.conversionDate, source: details.source });
                    editFee(true);
                    setReviewed(false);
                  }}>
                  {t("Change fee")}
                </button>
              )}
            </span>
          </div>
        )}
      </section>
      {fee && changed && <small>{t("Save the sale before editing the separate fee.")}</small>}
      <details className="finance-advanced payment-details">
        <summary>{t("Payment details")}</summary>
        {cross && (
          <div className="finance-info">
            <BankFacts row={row} />
            <small>{t("Amount received")} · {formatDay(row.date)} · {formatRate(row.amountMinor, row.currencyCode)}</small>
          </div>
        )}
        {invoice.external && <ExternalDetails invoice={invoice.external} data={data} />}
        <div className="finance-grid">
          <label>
            {t("Payment date")}
            <input type="date" required value={details.date}
              onChange={(ev) => changeDetail({
                date: ev.target.value, ...(!cross && !fee ? { conversionDate: ev.target.value } : {}),
              })} />
          </label>
          {cross && !editing && (
            <label>
              {t("Conversion date")}
              <input type="date" required disabled={!!fee} min={details.date} value={details.conversionDate}
                onChange={(ev) => changeDetail({ conversionDate: ev.target.value })} />
            </label>
          )}
        </div>
        {cross && !editing && (
          <div className="payment-conversion">
            <BankRate rate={conversion.rate} method={conversion.rateMethod}
              from={invoice.currency} to={row.currencyCode} />
            {conversion.rateMethod === "calculated" || conversion.rateMethod === "statement" ? (
              <small>{t("Rate source")} · {conversion.rateMethod === "calculated" ? t("Invoice and bank transaction") : details.source}</small>
            ) : (
              <label>
                {t("Rate source")}
                <input maxLength={250} required value={details.source}
                  onChange={(ev) => changeDetail({ source: ev.target.value })} />
              </label>
            )}
          </div>
        )}
        {fee && <small>{t("Reverse the bank conversion to change this fee or its payment.")}</small>}
      </details>
      {fx && (
        <>
          <ConversionFields row={row} invoice={invoice} paymentDate={details.date}
            draft={draft} terms={fx} mismatch={mismatch}
            change={(value) => {
              if (value.date !== draft.date) setOneOff(false);
              setDraft(value);
              setReviewed(false);
            }} />
          {conversion.fee !== null && (
            <button type="button" className="expense-link" onClick={() => { editFee(false); setReviewed(false); }}>
              {t("Cancel fee change")}
            </button>
          )}
          {conflict && <small className="posting-warning">{t("The invoice or fee conflicts with the original statement. Check the invoice, fee currency and amount.")}</small>}
          {mismatch && fx.method === "manual" && <small className="posting-warning">{t("The net payment must equal the bank credit.")}</small>}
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
              <small>{t("Service completed on {date}", { date: formatDay(invoice.serviceDate) })}</small>
              <VatPeriodField
                settings={data}
                value={vatDate}
                original={conversion.vatDate}
                suggestion={invoice.serviceDate}
                reference={invoice.serviceDate}
                payment={invoice.lines.some((line) => line.reason === "REVERSE_CHARGE_EU")
                  ? undefined : details.date}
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
            <ConversionBreakdown payment={payment} currency={row.currencyCode} rate={current.rate}
              fee={current.fee} unit={current.feeCurrency}
              income={valuations.find((v) => v.purpose === "income" && v.date === details.date)} />
          )}
          {boundary && (
            <YearEndCheck
              date={nearBoundary(details.date) ? details.date : conversionDate}
              paymentDate={details.date}
              checked={oneOff}
              onChange={(value) => { setOneOff(value); setReviewed(false); }}
            />
          )}
          {suggest && !preview.reason && (
            <section className="review-check conversion-check">
              <strong>{t("Check the conversion")}</strong>
              <p id={formId + "-conversion"}>{t("The client paid {paid}. Your bank shows {received}. Check the VAT period and both valuations above.", {
                paid: formatRate(payment.amount, invoice.currency),
                received: formatRate(row.amountMinor, row.currencyCode),
              })}</p>
              {preview.entries.some((entry) => entry.difference) && (
                <p>{t("Check the exchange gain or loss in the breakdown too.")}</p>
              )}
              <label className="inline-check">
                <input type="checkbox" checked={reviewed} aria-describedby={formId + "-conversion"}
                  onChange={(ev) => setReviewed(ev.target.checked)} />
                {t("I’ve checked the figures. This conversion covers only invoice {number}.", {
                  number: invoice.number,
                })}
              </label>
            </section>
          )}
          <PostingEstimate entries={preview.entries} frequency={taxSettingsOn(data, vatDate || invoice.serviceDate).vatFrequency} />
        </>
      )}
      {validFee && validDates && preview.reason &&
        !(boundary && preview.reason === "Check whether this invoice payment was due on a regular schedule.") && (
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
            <button type="button" className={pendingFee ? "button primary" : "button secondary"}
              disabled={actions.busy} onClick={actions.close}>
              {t(pendingFee ? "Done" : "Finish later")}
            </button>
            {canValue && !preview.reason && (
              <button type="button" className="button primary" disabled={actions.busy || !eligible}
                onClick={() => void save(true)}>
                {t("Complete tax review")}
              </button>
            )}
          </>
        ) : <PreviewActions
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
        />}
      </DrawerActions>
    </form>
  );
}

/**
 * Choose between allocations to existing invoices and a full receipt with settlement
 * evidence. Only plain EUR credits can be split across invoices.
 */
function Incoming({
  data,
  row,
  actions,
  initialId,
  external = false,
}: Props & { initialId?: string; external?: boolean }) {
  const formId = useId();
  const { t, formatRate, formatDay, formatCurrency } = useLanguage();
  const b = data.ledger;
  const { balance } = invoiceBalances(b);
  const invoices = data.invoices
    .map((i) => ({ ...i, ...balance(i.id, i.total) }))
    .filter((i) => i.outstanding > 0);
  const available = row.amountMinor - (bankBalances(b).get(row.id) ?? 0);
  const initial = invoices.find((i) => i.id === initialId);
  const [inputs, setInputs] = useState<Map<string, string>>(() =>
    initial
      ? new Map([
          [
            initial.id,
            (Math.min(initial.outstanding, available) / 100).toFixed(2),
          ],
        ])
      : new Map(),
  );
  const parts = Array.from(inputs, ([invoiceId, value]) => ({
    invoiceId,
    amount: parseInteractiveAmount(value, "EUR") ?? 0,
  }));
  const left = available - parts.reduce((n, p) => n + p.amount, 0);
  function add(key: string, reset = false) {
    const next = reset ? new Map<string, string>() : new Map(inputs);
    const due = invoices.find((i) => i.id === key)?.outstanding;
    if (due)
      next.set(
        key,
        (Math.min(due, reset ? available : Math.max(left, 0)) / 100).toFixed(2),
      );
    setInputs(next);
  }
  function label(i: (typeof invoices)[number]) {
    return [
      i.number,
      i.client,
      i.currency,
      i.due && formatDay(i.due),
      t("Outstanding"),
      formatRate(i.outstanding, i.currency),
    ].join(" · ");
  }
  const [bill, setBill] = useState(() => newExternalBill(row, data));
  const [file, attachFile] = useState<File>();
  const [vatValid, setVatValid] = useState(true);
  const [totalValid, setTotalValid] = useState(true);
  const [externalDirty, setExternalDirty] = useState(false);
  const parsed = external ? externalInvoiceSchema.safeParse(bill) : undefined;
  const duplicate = external && data.invoices.some((i) =>
    i.number.trim().toLowerCase() === bill.number.trim().toLowerCase(),
  );
  const [id, select] = useState(initial?.id ?? ""),
    [date, setDate] = useState(row.date);
  const [flatFee, setFlatFee] = useState(row.fee?.amount ?? 0);
  const [adjust, showAdjust] = useState(!!row.fee?.amount);
  const [conversion, setConversion] = useState(() => conversionDraft(row));
  function resetTerms() {
    setFlatFee(row.fee?.amount ?? 0);
    showAdjust(!!row.fee?.amount);
    setConversion(conversionDraft(row));
  }
  useUnsavedChanges(
    !actions.busy && (!!id || (external && (externalDirty || !!file || date !== row.date ||
      flatFee !== (row.fee?.amount ?? 0) || adjust !== !!row.fee?.amount))),
    t("Discard unsaved changes?"),
  );
  const invoice = external
    ? { ...bill, id: "", outstanding: bill.total, received: 0 }
    : invoices.find((i) => i.id === id);
  const same = invoice?.currency === row.currencyCode;
  const fx = invoice && !same
    ? conversionTerms(row, { currency: invoice.currency, total: totalValid ? invoice.total : 0 }, conversion)
    : null;
  const fee = fx?.fee ?? flatFee;
  const unit = fx?.unit ?? row.currencyCode;
  const rate = fx?.rate ?? "1";
  let result;
  if (invoice && (!fx || fx.ready) && (!external || totalValid))
    try {
      result = settlement(
        invoice.total,
        invoice.currency,
        row.currencyCode,
        rate,
        fee,
        unit,
      );
    } catch {}
  const conflicting = invoice && (!fx || fx.ready) &&
    (!external || (totalValid && invoice.total > 0)) && !matchesStatement(row, invoice, fee, unit);
  // Mirror the two save paths in vault/bank-sales.ts. Only a plain EUR credit
  // can be split. A fee, foreign amount or external invoice needs the
  // entire credit to prove one settlement against the invoice total.
  const simple = !external && same && row.currencyCode === "EUR" && !adjust && !row.original;
  const others = invoices.filter(
    (i) => i.currency === "EUR" && !inputs.has(i.id),
  );
  const validParts =
    left >= 0 &&
    parts.length > 0 &&
    parts.every(
      (p) =>
        p.amount > 0 &&
        p.amount <=
          (invoices.find((i) => i.id === p.invoiceId)?.outstanding ?? 0),
    );
  const canMatch = simple
    ? !!date && !actions.busy && validParts
    : !!invoice &&
      (!external || (parsed?.success && !duplicate && totalValid && vatValid)) &&
      invoice.received === 0 &&
      available === row.amountMinor &&
      !actions.busy &&
      !!date &&
      (!fx || (fx.ready && conversion.date >= date && !!fx.source.trim())) &&
      result?.net === row.amountMinor &&
      !conflicting;
  return (
    <form
      id={formId}
      className="finance-stack"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (!invoice || !canMatch) return;
        if (simple)
          return void actions.save({
            action: "allocate",
            bankId: row.id,
            date,
            revision: b.revision,
            parts,
          });
        void actions.save({
          action: "receipt",
          revision: b.revision,
          bankId: row.id,
          ...(external ? { external: parsed?.data } : { invoiceId: id }),
          date,
          conversionDate: fx ? conversion.date : date,
          rate,
          ...(fx && { rateMethod: fx.method }),
          source: fx?.source ?? row.account,
          fee: fx?.unknown ? null : fee,
          feeCurrency: unit,
          // The settlement rate explains this credit. Income and VAT valuations are
          // separate decisions made in tax review.
          valuations: [],
        }, file ? [file] : undefined);
      }}
    >
      {external ? (
        <>
          <ExternalFields
            data={data}
            bill={bill}
            change={(next) => {
              setExternalDirty(true);
              if (next.currency !== bill.currency) resetTerms();
              setBill(next);
            }}
            file={file}
            attach={attachFile}
            vatValid={vatValid}
            setVatValid={setVatValid}
            setTotalValid={setTotalValid}
          />
          {duplicate && <small className="posting-warning" role="alert">
            {t("This invoice number is already recorded. Check the original payment or match the existing invoice.")}
          </small>}
          <strong>{t("Client payment")}</strong>
        </>
      ) : (
        <label>
          {t("Issued invoice")}
          <select
            data-initial-focus
            value={id}
            onChange={(ev) => {
              select(ev.target.value);
              add(ev.target.value, true);
              resetTerms();
            }}
          >
            <option value="">{t("Choose an outstanding issued invoice.")}</option>
            {invoices.map((i) => (
              <option key={i.id} value={i.id}>
                {label(i)}
              </option>
            ))}
          </select>
        </label>
      )}
      {invoice && (
        <>
          <div className="finance-grid">
            <label>
              {t("Payment date")} · {invoice.currency}
              <input
                type="date"
                value={date}
                onChange={(ev) => setDate(ev.target.value)}
              />
            </label>
            <div className="finance-info payment-amounts">
              <div className="finance-total">
                <span>{t("Invoice amount")}</span>
                <strong>{formatRate(invoice.total, invoice.currency)}</strong>
              </div>
              <div className="finance-total">
                <span>{t(fx ? "Amount received" : simple ? "Outstanding" : "Difference")}</span>
                <strong>
                  {fx
                    ? formatRate(row.amountMinor, row.currencyCode)
                    : simple
                      ? formatRate(invoice.outstanding, invoice.currency)
                      : result
                        ? formatRate(row.amountMinor - result.net, row.currencyCode)
                        : "—"}
                </strong>
              </div>
            </div>
          </div>
          {fx && <small>{t("Use the date you first had access to the payment. It may be earlier than the conversion date.")}</small>}
          {simple && (
            <>
              {parts.map(({ invoiceId, amount }) => {
                const bill = invoices.find((i) => i.id === invoiceId)!;
                const input = inputs.get(invoiceId)!;
                const availableForBill = Math.max(0, left + amount);
                const maximum = Math.min(availableForBill, bill.outstanding);
                const error = !amount
                  ? /[.,]\d{3,}(?:\s+EUR)?$/i.test(input.trim())
                    ? t("Enter a euro amount with up to two decimal places")
                    : t("Enter a positive amount.")
                  : amount > maximum
                    ? t(
                        maximum === availableForBill
                          ? "{excess} over the available amount. Maximum {maximum}."
                          : "{excess} over the outstanding balance. Maximum {maximum}.",
                        {
                          excess: formatCurrency(amount - maximum, "EUR"),
                          maximum: formatCurrency(maximum, "EUR"),
                        },
                      )
                    : undefined;
                const errorId = formId + "-" + invoiceId;
                return (
                  <div key={invoiceId} className="finance-item">
                    <label>
                      {label(bill)} · {t("Allocation")}
                      <input
                        required
                        inputMode="decimal"
                        value={input}
                        aria-invalid={!!error}
                        aria-describedby={error ? errorId : undefined}
                        onChange={(e) =>
                          setInputs(
                            new Map(inputs).set(invoiceId, e.target.value),
                          )
                        }
                      />
                    </label>
                    {error && (
                      <small id={errorId} role="alert">
                        {error}
                      </small>
                    )}
                    {invoiceId !== id && (
                      <button
                        type="button"
                        className="button secondary small"
                        onClick={() => {
                          const next = new Map(inputs);
                          next.delete(invoiceId);
                          setInputs(next);
                        }}
                      >
                        {t("Remove")}
                      </button>
                    )}
                  </div>
                );
              })}
              {others.length > 0 && (
                <label>
                  {t("Add another invoice")}
                  <select value="" onChange={(e) => add(e.target.value)}>
                    <option value="">{t("Select…")}</option>
                    {others.map((i) => (
                      <option key={i.id} value={i.id}>
                        {label(i)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {validParts && (
                <strong role="status">
                  {t("Left after saving")} · {formatCurrency(left, "EUR")}
                </strong>
              )}
            </>
          )}
          {same && parts.length <= 1 && (
            <label className="inline-check">
              <input
                type="checkbox"
                checked={adjust}
                disabled={!!row.fee?.amount}
                onChange={(ev) => {
                  showAdjust(ev.target.checked);
                  setFlatFee(0);
                }}
              />
              {t("Fees and adjustments")}
            </label>
          )}
          {same && adjust && (
            <Money label={t("Fee")} currency={unit} value={flatFee}
              disabled={!!row.fee?.amount} set={setFlatFee} />
          )}
          {fx && (
            <ConversionFields
              row={row}
              invoice={invoice}
              paymentDate={date}
              draft={conversion}
              change={(value) => {
                setConversion(value);
                if (external) setExternalDirty(true);
              }}
              terms={fx}
              mismatch={totalValid && fx.ready && invoice.total > 0 && result?.net !== row.amountMinor}
            />
          )}
          {fx && result && result.net !== row.amountMinor && (
            <div className="finance-total posting-warning">
              <span>{t("Difference")}</span>
              <strong>{formatRate(row.amountMinor - result.net, row.currencyCode)}</strong>
            </div>
          )}
          {result && (adjust || fee > 0) && (
            <div className="finance-info">
              {t("Before fees")} {formatRate(result.before, row.currencyCode)} −{" "}
              {formatRate(result.fee, row.currencyCode)} = {formatRate(result.net, row.currencyCode)}
            </div>
          )}
          {!simple && (invoice.received > 0 || available !== row.amountMinor ||
            (invoice.total > 0 && (!fx || (fx.ready && fx.method === "manual" && !!rate)) &&
              result?.net !== row.amountMinor)) && (
            <small className="posting-warning">
              {t("The net payment must equal the bank credit.")}
            </small>
          )}
          {conflicting && (
            <small className="posting-warning">
              {t(
                "The invoice or fee conflicts with the original statement. Check the invoice, fee currency and amount.",
              )}
            </small>
          )}
          <DrawerActions>
            <button
              form={formId}
              className="button primary"
              disabled={!canMatch}
              type="submit"
            >
              {t(external ? "Record invoice and payment" : "Match invoice")}
            </button>
          </DrawerActions>
        </>
      )}
    </form>
  );
}

/**
 * The manual picker and new-expense reminder share eligibility, order and payment
 * choices. A reminder needs at least an amount match, a reference, or both date and
 * supplier. None of these selects a payment.
 */
function ExpenseMatches({
  existing,
  row,
  propose,
  suggestedPair,
  compact = false,
}: {
  existing: Draft[];
  row: BankTransaction;
  propose: (draft: Draft, paymentId?: string) => void;
  suggestedPair?: BillShare[];
  compact?: boolean;
}) {
  const { t, formatDay, formatRate } = useLanguage();
  const [search, query] = useState("");
  const ranked = useMemo(
    () =>
      existing
        .flatMap((d) => {
          const state = progress(d.payments, d.expense.total);
          const open = d.payments.filter(
            (p) =>
              p.method === "bank" &&
              p.amount > p.links.reduce((s, l) => s + l.amount, 0) &&
              !p.links.some((l) => l.bankId === row.id),
          );
          if (!state.remaining && !open.length) return [];
          const score = matchScore(d.expense, d.payments, row);
          if (compact && score < 4) return [];
          return [{ d, state, open, score }];
        })
        .sort((a, b) => b.score - a.score),
    [existing, row, compact],
  );
  if (compact && !ranked.length) return null;
  const candidates = !search
    ? ranked
    : ranked.filter(({ d: { expense: e } }) =>
        [e.reference, e.supplier, e.date, formatRate(e.total, e.currency)]
          .join(" ")
          .toLowerCase()
          .includes(search.toLowerCase()),
      );
  const tied = candidates.filter((c) => c.score === candidates[0].score);
  const explainedByPair =
    tied.length === 2 &&
    suggestedPair?.every((share) =>
      tied.some((c) => c.d.expense.id === share.expenseId),
    );
  const picker = (
    <>
      <input
        type="search"
        data-initial-focus={compact ? undefined : true}
        placeholder={t("Search expenses")}
        aria-label={t("Search expenses")}
        value={search}
        onChange={(ev) => query(ev.target.value)}
      />
      <small>
        {t(
          "Suggestions use amount, date, supplier and reference. Check the payment before saving.",
        )}
      </small>
      {tied.length > 1 && !explainedByPair && (
        <strong className="posting-warning">
          {t(
            "Several expenses match equally well. Check the reference and select one.",
          )}
        </strong>
      )}
      <div className="finance-picker">
        {!candidates.length && t("No matches found")}
        {candidates.slice(0, 50).map(({ d, state, open }) => {
          const e = d.expense;
          const reasons = matchReasons(e, d.payments, row);
          return (
            <div key={e.id} className="finance-info">
              <strong>
                {e.supplier} · {e.reference || t("No document reference")} ·{" "}
                {formatDay(e.date)}
              </strong>
              <span>
                {t("Original amount")} {formatRate(e.total, e.currency)} ·{" "}
                {t("Outstanding expense balance")}{" "}
                {formatRate(state.remaining, e.currency)}
              </span>
              <span>
                {t(state.status)} · {t(evidence(e))}
              </span>
              {reasons.length > 0 && (
                <small>{reasons.map(([label]) => t(label)).join(" · ")}</small>
              )}
              {open.length > 0 ? (
                <>
                  <small>
                    {t(
                      "Link an existing payment without recording a second payment.",
                    )}
                  </small>
                  {open.length > 1 && (
                    <strong>
                      {t(
                        "Several payments are open. Check the date and choose one.",
                      )}
                    </strong>
                  )}
                  {open.map((p, k) => (
                    <button
                      type="button"
                      className="button secondary"
                      key={p.id}
                      onClick={() => propose(d, p.id)}
                    >
                      {t("Link to recorded payment")} {k + 1} ·{" "}
                      {formatDay(p.date)} ·{" "}
                      {formatRate(
                        p.amount - p.links.reduce((s, l) => s + l.amount, 0),
                        p.currency,
                      )}
                    </button>
                  ))}
                </>
              ) : null}
              {state.remaining > 0 && (
                <button className="button secondary" onClick={() => propose(d)}>
                  {t("Create payment from transaction")}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
  if (!compact) return picker;
  const {
    d: { expense },
    state,
  } = ranked[0];
  return (
    <details className="bank-suggestions">
      <summary>
        <strong>
          {ranked.length === 1
            ? t("Review match")
            : t("Review {count} possible matches", { count: ranked.length })}
        </strong>
        <span>
          {expense.supplier} · {formatDay(expense.date)} ·{" "}
          {expense.reference || t("No document reference")} ·{" "}
          {state.remaining
            ? t("{amount} outstanding", {
                amount: formatRate(state.remaining, expense.currency),
              })
            : t("Paid · {amount} unmatched", {
                amount: formatRate(state.open, expense.currency),
              })}
        </span>
      </summary>
      <div className="finance-stack">{picker}</div>
    </details>
  );
}

/**
 * Initial task for a statement row. It lets callers open a particular match or review
 * directly instead of starting from the generic chooser.
 */
export type BankWorkflow =
  | {
      mode:
        | "choose"
        | "create"
        | "link"
        | "income"
        | "remove"
        | "clear"
        | "reclassify"
        | "batch";
    }
  | { mode: "sale" | "reverse"; paymentId?: string }
  | { mode: "invoice"; invoiceId?: string }
  | { mode: "direct"; kind?: Classification["kind"] }
  | { mode: "edit"; expenseId: string }
  | { mode: "unlink"; matchId: string };

/**
 * Coordinate unassigned amounts, personal shares and payment links. Draft choices are
 * reversible until the selected command is saved.
 */
export function Classification({
  data: current,
  row,
  actions: original,
  continuing,
  workflow,
}: Props & { continuing?: boolean; workflow: BankWorkflow }) {
  const [snapshot] = useState(current);
  const { t, formatDay, formatRate, formatCurrency, errorText } = useLanguage();
  const formId = useId();
  // Reclassification is staged locally. Cancel leaves the personal entry intact.
  const replacing =
    workflow.mode === "reclassify"
      ? snapshot.ledger.classifications.find(
          (x) => x.bankId === row.id && x.kind === "personal",
        )
      : undefined;
  const data = useMemo(
    () =>
      replacing
        ? {
            ...snapshot,
            ledger: {
              ...snapshot.ledger,
              classifications: snapshot.ledger.classifications.filter(
                (c) => c !== replacing,
              ),
            },
          }
        : snapshot,
    [snapshot, replacing],
  );
  const actions: Actions = replacing
    ? {
        ...original,
        save: (request, files) =>
          original.save(
            "action" in request &&
              (request.action === "expense" ||
                request.action === "receipt" ||
                request.action === "allocate")
              ? { ...request, replacePersonal: replacing.id }
              : request,
            files,
          ),
      }
    : original;
  const b = data.ledger;
  const c = b.classifications.find((x) => x.bankId === row.id);
  const rowStatus = taxSettingsOn(data, row.date).vatStatus;
  const used = bankBalances(b).get(row.id) ?? 0;
  const remaining = Math.abs(row.amountMinor) - used;
  const outgoing = row.amountMinor < 0;
  const initial =
    workflow.mode === "batch" && !used
      ? outgoing
        ? "create"
        : "invoice"
      : workflow.mode;
  const [pair, pickPair] = useState<BillShare[]>();
  const [mode, show] = useState<
    | "bills"
    | "choose"
    | "link"
    | "direct"
    | "income"
    | "external"
    | "invoice"
    | "remove"
    | "clear"
    | "reverse"
    | "unlink"
  >(
    initial === "income" || initial === "direct"
      ? initial
      : initial === "link" ||
          initial === "remove" ||
          initial === "clear" ||
          initial === "invoice" ||
          initial === "reverse" ||
          initial === "unlink"
        ? initial
        : "choose",
  );
  const [incomeFlow, setIncomeFlow] = useState(initial === "income");
  const [needsType, setNeedsType] = useState(false);
  const [selected, selectLink] = useState(
    workflow.mode === "unlink"
      ? workflow.matchId
      : workflow.mode === "sale" || workflow.mode === "reverse"
        ? (workflow.paymentId ?? "")
        : "",
  );
  const [draft, edit] = useState<Draft | undefined>(() => {
    if (initial === "create" && outgoing && remaining > 0) return create();
    if (workflow.mode === "edit") {
      const e = b.expenses.find((e) => e.id === workflow.expenseId);
      if (e) return draftOf(b, e);
    }
  });
  const incomeKind = rowStatus === "SMALL_BUSINESS" ? "small" : "standard";
  const [initialEntry] = useState<Classification>(
    () =>
      c ?? {
        id: crypto.randomUUID(),
        bankId: row.id,
        amount: remaining,
        status: rowStatus,
        kind:
          workflow.mode === "direct" && workflow.kind
            ? workflow.kind
            : initial === "income"
              ? incomeKind
              : outgoing
                ? "personal"
                : "transfer",
        vatDate: null,
        reference: row.reference ?? "",
        vatMinor: workflow.mode === "direct" && workflow.kind && rowStatus === "REGULAR"
          ? includedVat(remaining, workflow.kind) : null,
        confirmed: false,
      },
  );
  const [draftEntry, update] = useState(initialEntry);
  const [incomeDay, setIncomeDay] = useState(initialEntry.vatDate ?? row.date);
  const showPeriod = !needsType && !outgoing && draftEntry.status === "REGULAR" &&
    ["standard", "reduced", "eu", "domestic", "export"].includes(draftEntry.kind);
  const entry = showPeriod ? { ...draftEntry, vatDate: incomeDay } : draftEntry;
  const [validAmount, setValidAmount] = useState(true);
  const edited = !needsType && !sameClassification(entry, showPeriod && !initialEntry.vatDate
    ? { ...initialEntry, vatDate: row.date } : initialEntry);
  useUnsavedChanges(
    mode === "direct" && !draft && edited && !actions.busy,
    t("Discard unsaved changes?"),
  );
  const personal = entry.kind === "personal";
  const maximum = personalLimit(row, b.matches);
  const valid =
    !needsType && validAmount && entry.amount > 0 && (!personal || entry.amount <= maximum);
  const preview = valid ? directPreview(entry, row, entry.status) : null;
  const preserved = !!c?.confirmed && !edited && valid;
  const matching = mode === "invoice" || mode === "external" || mode === "reverse" || mode === "bills";
  const money = (value: number) => formatCurrency(value, row.currencyCode);
  const personalEffect =
    c?.kind === "personal" && outgoing
      ? t(
          "This removes {amount} from private withdrawals until you confirm it again. Profit stays the same.",
          { amount: money(c.amount) },
        )
      : t(
          "This removes the classification from the tax preview until you confirm it again.",
        );
  const sales = entry.kind === "standard" || entry.kind === "reduced";
  const links = b.matches.filter((m) => m.bankId === row.id);
  const invoices = links.flatMap((link) =>
    b.allocations.filter(
      (a) => a.paymentId === link.paymentId && a.kind === "invoice",
    ),
  );
  const conversions = useMemo(() => {
    const payments = new Map(b.payments.map((p) => [p.id, p]));
    const currencies = new Map(data.rows.map((r) => [r.id, r.currencyCode]));
    const targets = new Map(
      b.matches.map((m) => [m.paymentId, currencies.get(m.bankId)]),
    );
    return b.conversions.filter((c) =>
      conversionLeg(
        c,
        payments.get(c.paymentId)!,
        row,
        targets.get(c.paymentId)!,
      ),
    );
  }, [b, row, data.rows]);
  const { index, linksByRow } = useMemo(() => allocationIndex(b, t), [b, t]);
  const existing = useMemo(() => b.expenses.map(index.draft), [b, index]);
  const shares = linksByRow.get(row.id) ?? [];
  const mixed = shares.length > 0 && c?.kind === "personal";
  const split =
    shares.length > 0 && (mixed || shares.length > 1 || remaining > 0);
  const availableRow = useMemo(
    () => ({ ...row, amountMinor: -remaining }),
    [row, remaining],
  );
  const save = (entry: Classification | null) =>
    actions.save({
      action: "classify",
      revision: b.revision,
      bankId: row.id,
      entry,
    });

  /**
   * Seed a bill from the available debit. Only an untouched row can supply the
   * original foreign amount for the whole purchase.
   */
  function create() {
    const original = remaining === -row.amountMinor ? row.original : null;
    const e = newExpense(
      rowStatus,
      row.date,
      original?.amount ?? remaining,
      original?.currency ?? row.currencyCode,
    );
    e.supplier = statementParty(row.description, row.counterparty).slice(0, 250);
    e.reference = row.reference ?? "";
    return {
      expense: e,
      assets: [],
      payments: [attach(makePayment(e, e.total), row, remaining)],
    };
  }
  function propose(d: Draft, paymentId?: string) {
    actions.guard(() => attachMatch(d, paymentId));
  }

  /**
   * Propose a link to an existing payment or append a new payment to the draft. Cap a
   * same-currency payment at the smaller of the bill and bank balances.
   */
  function attachMatch(d: Draft, paymentId?: string) {
    const e = d.expense;
    if (paymentId) {
      edit({
        ...d,
        payments: d.payments.map((p) =>
          p.id === paymentId ? attach(p, row, remaining) : p,
        ),
      });
      return;
    }
    const outstanding = progress(d.payments, e.total).remaining;
    const p = makePayment(
      e,
      e.currency === row.currencyCode
        ? Math.min(outstanding, remaining)
        : outstanding,
      row.date,
    );
    edit({ ...d, payments: [...d.payments, attach(p, row, remaining)] });
  }
  const pairs = useMemo(
    () => (!outgoing || replacing ? [] : billPairs(existing, availableRow)),
    [existing, availableRow, outgoing, replacing],
  );
  function breakdown(parts: BillShare[]) {
    return parts.map((part) => {
      const e = b.expenses.find((e) => e.id === part.expenseId)!;
      return (
        <div key={e.id}>
          {e.supplier} · {e.reference} · {formatDay(e.date)} ·{" "}
          {formatRate(part.amount, e.currency)} ·{" "}
          {t(
            part.paymentId
              ? "Link to recorded payment"
              : "Create payment from transaction",
          )}
        </div>
      );
    });
  }
  const isNewExpense =
    draft && !b.expenses.some((e) => e.id === draft.expense.id);
  const suggestedPair = pairs.length === 1 ? pairs[0] : undefined;
  const suggestions = pairs.length > 0 && (
    <div className="bank-suggestions">
      {pairs.length === 1 ? (
        <strong>
          {t("These two bills add up to {amount}.", {
            amount: money(remaining),
          })}
        </strong>
      ) : (
        <strong>
          {t("Several pairs match. Check both references before saving.")}
        </strong>
      )}
      {pairs.map((parts, k) => (
        <div className="finance-stack" key={k}>
          {breakdown(parts)}
          <button
            type="button"
            className="button secondary"
            onClick={() =>
              actions.guard(() => {
                edit(undefined);
                pickPair(parts);
                show("bills");
              })
            }
          >
            {t("Review both bills")}
          </button>
        </div>
      ))}
    </div>
  );
  if (draft)
    return (
      <ExpenseEditor
        key={draft.expense.id}
        data={data}
        initial={draft}
        actions={actions}
        preferred={row}
        suggestions={
          <>
            {isNewExpense ? suggestions : null}
            <ExpenseMatches
              compact
              suggestedPair={isNewExpense ? suggestedPair : undefined}
              existing={existing}
              row={availableRow}
              propose={propose}
            />
          </>
        }
      />
    );

  /**
   * Check for unsaved changes before replacing the classification draft with an
   * allocation workflow.
   */
  function selectAllocation(action: () => void) {
    actions.guard(() => {
      update(initialEntry);
      setValidAmount(true);
      action();
    });
  }
  const personalInput = personal && outgoing && (
    <Money
      label={t("Personal amount")}
      currency={row.currencyCode}
      value={entry.amount}
      positive
      maximum={maximum}
      onValidityChange={setValidAmount}
      set={(amount) => update({ ...entry, amount })}
    />
  );
  const removePersonal = (
    <button
      type="button"
      className="expense-link remove-personal"
      disabled={actions.busy}
      onClick={() => actions.dismiss(() => show("clear"))}
    >
      {t("Remove personal allocation")}
    </button>
  );
  const editingPersonal = mode === "direct" && personal && outgoing;
  const summary = split && (
    <SplitSummary
      row={row}
      links={shares}
      remaining={
        editingPersonal ? (valid ? maximum - entry.amount : null) : remaining
      }
      personal={editingPersonal ? { ...entry, confirmed: preserved } : c}
      edit={
        mode === "choose" || editingPersonal
          ? (e) => selectAllocation(() => edit(index.draft(e)))
          : undefined
      }
      unlink={(id) =>
        selectAllocation(() => {
          selectLink(id);
          show("unlink");
        })
      }
      personalActions={
        mixed &&
        (mode === "choose" || editingPersonal) && (
          <>
            {!editingPersonal && (
              <button
                className="expense-link"
                type="button"
                onClick={() => show("direct")}
              >
                {t("Edit amount")}
              </button>
            )}
            {removePersonal}
          </>
        )
      }
    >
      {editingPersonal && personalInput}
    </SplitSummary>
  );
  const reviewingPayment = mode === "choose" && invoices.length === 1 && !remaining &&
    b.payments.some((p) => p.id === invoices[0].paymentId && p.currency !== row.currencyCode);
  function title() {
    if (mode === "income") return t("Record business income");
    if (mode === "external") return t("Record an invoice issued elsewhere");
    if (mode === "direct" && incomeFlow) return t("Record income without an invoice");
    if (mode === "bills") return t("Review both bills");
    if (mode === "remove") return t("Remove transaction");
    if (mode === "clear")
      return t(mixed ? "Remove personal allocation" : "Clear classification");
    if (split && (mode === "direct" || mode === "choose"))
      return t("Edit split");
    if (mode === "direct" && c) return t("Edit classification");
    if (mode === "direct" && initial !== "income")
      return t(directTypes[entry.kind]);
    if (mode === "link") return t("Link to an existing expense");
    if (mode === "invoice") return t("Match invoice");
    if (mode === "unlink") {
      const share = shares.find(({ match }) => match.id === selected);
      return t(share?.match.created === "expense" ? "Undo classification" : "Undo match");
    }
    if (mode === "reverse") return t("Unlink payment");
    if (mode === "direct" && initial === "income")
      return t("Record business income");
    if (replacing) return t("Reclassify");
    if (initial === "sale" || (mode === "choose" && invoices.length && !remaining))
      return t(b.conversions.find((item) => item.paymentId === (selected || invoices[0]?.paymentId))?.confirmed
        ? "Payment details" : "Review for tax");
    return t("Classify transaction");
  }
  return (
    <Dialog
      drawer={mode !== "remove" && mode !== "clear" && actions.drawer}
      title={title()}
      titleHelp={
        mode === "link" ? "expense" :
        mode === "invoice" || initial === "sale" || mode === "reverse" ||
        (mode === "choose" && invoices.length && !remaining) ? "received" :
        split && mode === "choose" ? "allocation" :
        mode === "choose" || mode === "remove" ? "transaction" : undefined
      }
      onKeyDown={
        mode === "direct" || (mode === "choose" && invoices.length > 0)
          ? saveWithoutConfirming
          : undefined
      }
      onClose={actions.close}
      toolbar={actions.toolbar}
      footer={
        <>
          {mode !== "choose" &&
            ((incomeFlow && mode !== "income") ||
              initial === "choose" ||
              initial === "batch" ||
              initial === "reclassify" ||
              (initial === "sale" && mode === "reverse")) && (
              <button
                type="button"
                className="button secondary"
                onClick={() =>
                  actions.guard(() => {
                    if (mode === "direct") {
                      update(initialEntry);
                      setNeedsType(false);
                      setIncomeDay(initialEntry.vatDate ?? row.date);
                      setValidAmount(true);
                    }
                    if (incomeFlow && mode !== "income") show("income");
                    else {
                      setIncomeFlow(false);
                      show("choose");
                    }
                  })
                }
              >
                {t("Back")}
              </button>
            )}
          {mode !== "direct" &&
            !(mode === "choose" && invoices.length) &&
            (!matching &&
            mode !== "unlink" &&
            remaining > 0 &&
            (continuing || !!used) ? (
              <>
                {!split && (
                  <small className="remainder-note">
                    {t("{amount} will stay unclassified.", {
                      amount: formatCurrency(remaining, row.currencyCode),
                    })}
                  </small>
                )}
                {!actions.skip && (
                  <button className="button secondary" onClick={actions.close}>
                    {t("Close")}
                  </button>
                )}
              </>
            ) : (
              <button className="button secondary" onClick={actions.close}>
                {t("Cancel")}
              </button>
            ))}
        </>
      }
    >
      <div className="bank-form finance-stack">
        {reviewingPayment ? null : split && mode !== "clear" && !matching ? (
          mode !== "direct" && summary
        ) : (
          <div className="bank-detail finance-stack">
            <strong>
              {row.description} ·{" "}
              {formatRate(row.amountMinor, row.currencyCode)}
            </strong>
            <span>
              {[row.account, formatDay(row.date), row.reference, row.externalId]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {matching ? (
              <span>
                {t(
                  mode === "reverse"
                    ? "Currently unallocated"
                    : "Available before this match",
                )}{" "}
                · {money(remaining)}
              </span>
            ) : (
              remaining > 0 && (
                <span>
                  {t("Allocated")} {formatRate(used, row.currencyCode)} ·{" "}
                  {t("Remaining")} {formatRate(remaining, row.currencyCode)}
                  <TermHelp term="allocation" />
                </span>
              )
            )}
            {row.original && (
              <span>
                {t("Original amount")}{" "}
                {formatRate(row.original.amount, row.original.currency)}
              </span>
            )}
            {!!row.fee?.amount && (
              <span>
                {t("Fee")} {formatRate(row.fee.amount, row.fee.currency)}
              </span>
            )}
          </div>
        )}
        {replacing && (
          <small>{t("Saving will replace the personal classification.")}</small>
        )}
        {(mode === "choose" || mode === "link") && suggestions}
        {mode === "bills" && pair && (
          <>
            {breakdown(pair)}
            <strong role="status">
              {t("Left after saving")} ·{" "}
              {money(
                remaining -
                  pair.reduce((total, share) => total + share.amount, 0),
              )}
            </strong>
            <DrawerActions>
              <button
                type="button"
                className="button primary"
                disabled={actions.busy}
                onClick={() =>
                  actions.save({
                    action: "bills",
                    revision: b.revision,
                    bankId: row.id,
                    parts: pair,
                  })
                }
              >
                {t("Link both bills")}
              </button>
            </DrawerActions>
          </>
        )}
        {mode === "choose" && (
          <>
            {!used && conversions.length > 0 && (
              <div className="finance-info">
                {t(
                  "This may be part of a recorded conversion. Link the original payment, converted principal or fee as a transfer to avoid counting it twice.",
                )}
                <button
                  className="button secondary"
                  onClick={() => {
                    update({ ...entry, kind: "transfer" });
                    show("direct");
                  }}
                >
                  {t("Related currency conversion")}
                </button>
              </div>
            )}
            {!split &&
              shares.map(({ expense, match }) => (
                <div key={match.id} className="finance-total">
                  <button
                    className="expense-link"
                    onClick={() => edit(index.draft(expense))}
                  >
                    {t("Edit expense")} · {expense.supplier} ·{" "}
                    {expense.reference && expense.reference + " · "}
                    {formatRate(match.bankAmount, row.currencyCode)}
                  </button>
                  <button
                    className="button small secondary"
                    onClick={() => {
                      selectLink(match.id);
                      show("unlink");
                    }}
                  >
                    {t("Unlink")}
                  </button>
                </div>
              ))}
            {invoices.length > 1 && (
              <label>
                {t("Select a payment")}
                <select
                  value={selected || invoices[0].paymentId}
                  onChange={(e) => {
                    const key = e.target.value;
                    actions.guard(() => selectLink(key));
                  }}
                >
                  {invoices.map((a) => (
                    <option key={a.paymentId} value={a.paymentId}>
                      {data.invoices.find((i) => i.id === a.target)?.number} ·{" "}
                      {formatCurrency(a.amount, row.currencyCode)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {invoices
              .filter(
                (a) => a.paymentId === (selected || invoices[0].paymentId),
              )
              .map((a) => {
                const conversion = b.conversions.find(
                  (x) => x.paymentId === a.paymentId,
                )!;
                const i = data.invoices.find((i) => i.id === a.target)!;
                return (
                  <RecordedSale
                    key={a.id}
                    invoice={i}
                    data={data}
                    row={row}
                    actions={actions}
                    conversion={conversion}
                    unlink={() => {
                      actions.guard(() => show("reverse"));
                    }}
                    edit={(d) => actions.guard(() => edit(d))}
                  />
                );
              })}
            {outgoing && remaining > 0 && (
              <div className="finance-grid">
                <button
                  className="button primary"
                  onClick={() => edit(create())}
                >
                  {t(
                    continuing || used
                      ? "Add another expense"
                      : "Add as a new expense",
                  )}
                </button>
                <button
                  className="button secondary"
                  onClick={() => show("link")}
                >
                  {t("Link to an existing expense")}
                </button>
                {!c && (
                  <button
                    className="button secondary"
                    disabled={actions.busy}
                    onClick={() =>
                      save({
                        ...entry,
                        amount: remaining,
                        kind: "personal",
                        conversionId: undefined,
                        confirmed: false,
                      })
                    }
                  >
                    {t(
                      used
                        ? "Mark the remainder as personal"
                        : "Mark as personal",
                    )}
                  </button>
                )}
              </div>
            )}
            {!outgoing && remaining > 0 && (
              <div className="finance-grid">
                <button
                  className="button primary"
                  onClick={() => show("invoice")}
                >
                  {t("Match invoice")}
                </button>
                <button
                  className="button secondary"
                  onClick={() => {
                    setIncomeFlow(true);
                    show("income");
                  }}
                >
                  {t("Record business income")}
                </button>
                <button
                  className="button secondary"
                  disabled={actions.busy}
                  onClick={() =>
                    save({ ...entry, kind: "personal", vatDate: null, vatMinor: null, confirmed: false })
                  }
                >
                  {t("Mark as personal")}
                </button>
              </div>
            )}
            {!mixed && (!used || c) && (
              <button
                className="button secondary"
                onClick={() => show("direct")}
              >
                {c ? t(directTypes[c.kind]) : t("Other classifications")}
              </button>
            )}
            {!mixed && c && (
              <button
                className="button secondary"
                disabled={actions.busy}
                onClick={() => actions.dismiss(() => show("clear"))}
              >
                {t("Clear classification")}
              </button>
            )}
            {!used && !actions.skip && !replacing && (
              <button
                className="button small bank-remove"
                onClick={() => actions.dismiss(() => show("remove"))}
              >
                {t("Remove")}
              </button>
            )}
          </>
        )}
        {mode === "income" && (
          <section className="income-choices">
            <button aria-label={t("Match an existing invoice")} aria-describedby={formId + "-match"} type="button" onClick={() => show("invoice")}>
              <FileCheck2 size={20} aria-hidden />
              <span><strong>{t("Match an existing invoice")}</strong>
                <small id={formId + "-match"}>{t("Choose an outstanding invoice issued in Freiberio.")}</small></span>
            </button>
            <button aria-label={t("Record an invoice issued elsewhere")} aria-describedby={formId + "-external"} type="button" disabled={!!used} onClick={() => show("external")}>
              <FileUp size={20} aria-hidden />
              <span><strong>{t("Record an invoice issued elsewhere")}</strong>
                <small id={formId + "-external"}>{t(used ? "This requires a fully unallocated payment." : "Use the original amount, currency and optional PDF.")}</small></span>
            </button>
            <button aria-label={t("Record income without an invoice")} aria-describedby={formId + "-direct"} type="button" disabled={!!used} onClick={() => {
              update({ ...initialEntry, kind: incomeKind, vatMinor: null, vatDate: null });
              setIncomeDay(row.date);
              setValidAmount(true);
              setNeedsType(true);
              show("direct");
            }}>
              <Wallet size={20} aria-hidden />
              <span><strong>{t("Record income without an invoice")}</strong>
                <small id={formId + "-direct"}>{t(used ? "This requires a fully unallocated payment." : "Classify the bank amount directly using a supporting reference.")}</small></span>
            </button>
          </section>
        )}
        {(mode === "invoice" || mode === "external") && (
          <Incoming
            external={mode === "external"}
            data={data}
            row={row}
            actions={actions}
            initialId={
              workflow.mode === "invoice" ? workflow.invoiceId : undefined
            }
          />
        )}
        {mode === "link" && (
          <>
            {pairs.length > 0 && (
              <strong>{t("Or choose an individual bill")}</strong>
            )}
            <ExpenseMatches
              suggestedPair={suggestedPair}
              existing={existing}
              row={availableRow}
              propose={propose}
            />
          </>
        )}
        {mode === "direct" &&
          !used &&
          conversions.length > 0 &&
          entry.kind !== "transfer" && (
            <p className="posting-warning">
              {t(
                "This may be part of a recorded conversion. Link the original payment, converted principal or fee as a transfer to avoid counting it twice.",
              )}
            </p>
          )}
        {mode === "direct" && (
          <form
            id={formId}
            className="finance-stack"
            onSubmit={(ev) => {
              ev.preventDefault();
              const submit = (ev.nativeEvent as SubmitEvent).submitter;
              const confirmed =
                submit instanceof HTMLButtonElement &&
                submit.value === "confirm";
              if (
                !preview ||
                preserved ||
                actions.busy ||
                (confirmed && preview.reason)
              )
                return;
              void save({ ...entry, confirmed });
            }}
          >
            {summary}
            {!shares.length && (
              <label>
                {t(incomeFlow ? "Type of income" : "Category")}
                <select
                  required
                  value={needsType ? "" : entry.kind}
                  onChange={(ev) => {
                    setValidAmount(true);
                    setNeedsType(false);
                    const kind = ev.target.value as Classification["kind"];
                    update({
                      ...entry,
                      kind,
                      conversionId: undefined,
                      vatMinor: entry.status === "REGULAR" ? includedVat(remaining + (c?.amount ?? 0), kind) : null,
                      vatDate: null,
                      amount: remaining + (c?.amount ?? 0),
                    });
                  }}
                >
                  {needsType && <option value="" disabled>{t("Select…")}</option>}
                  {values(directTypes)
                    .filter((k) =>
                      incomeFlow ? incomeTypes.includes(k as IncomeType) : outgoing
                        ? [
                            "personal",
                            "transfer",
                            "tax",
                            "personalTax",
                            "refund",
                            "other",
                          ].includes(k)
                        : k !== "personalTax",
                    )
                    .map((k) => (
                      <option key={k} value={k}>
                        {t(directTypes[k])}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {entry.kind === "transfer" && conversions.length > 0 && (
              <label>
                {t("Related currency conversion")}
                <select
                  value={entry.conversionId ?? ""}
                  onChange={(ev) =>
                    update({
                      ...entry,
                      conversionId: ev.target.value || undefined,
                    })
                  }
                >
                  <option value="">{t("None")}</option>
                  {conversions.map((conv) => (
                    <option key={conv.id} value={conv.id}>
                      {formatDay(conv.date)} · {conv.source} ·{" "}
                      {
                        data.invoices.find(
                          (i) =>
                            i.id ===
                            b.allocations.find(
                              (a) => a.paymentId === conv.paymentId,
                            )?.target,
                        )?.number
                      }
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!split && personalInput}
            {!split && editingPersonal && valid && (
              <small role="status">
                {maximum === entry.amount
                  ? t("Fully allocated")
                  : t("{amount} will stay unclassified.", {
                      amount: money(maximum - entry.amount),
                    })}
              </small>
            )}
            {!needsType && entry.kind === "export" && <ExportHelp />}
            {!needsType && !personal && (
              <label>
                {t("Document reference")}
                <input
                  value={entry.reference}
                  onChange={(ev) =>
                    update({ ...entry, reference: ev.target.value })
                  }
                />
              </label>
            )}
            {showPeriod && (
              <div className="finance-grid income-vat">
                <VatPeriodField
                  settings={data}
                  value={entry.vatDate}
                  original={initialEntry.vatDate}
                  reference={row.date}
                  suggestion={row.date}
                  source="bank"
                  onChange={setIncomeDay}
                />
                {sales && (
                  <IncomeVat
                    key={entry.kind}
                    kind={entry.kind}
                    amount={entry.amount}
                    value={entry.vatMinor}
                    currency={row.currencyCode}
                    valid={setValidAmount}
                    set={(vatMinor) => update({ ...entry, vatMinor })}
                  />
                )}
              </div>
            )}
            {!outgoing && !needsType && incomeTypes.includes(entry.kind as IncomeType) && (
              <IncomeStatus current={data.status} status={entry.status} set={(status) => {
                setValidAmount(true);
                update({
                  ...entry, status, vatDate: null,
                  vatMinor: status === "REGULAR" ? entry.vatMinor ?? includedVat(entry.amount, entry.kind) : null,
                });
              }} />
            )}
            {preview?.reason && (
              <p className="posting-warning">
                {t(reviewMessage(preview.reason))}
              </p>
            )}
            {!personal && preview && <PostingEstimate entries={preview.entries} frequency={taxSettingsOn(data, entry.vatDate || row.date).vatFrequency} />}
            <DrawerActions>
              <PreviewActions
                actions={actions}
                form={formId}
                disabled={actions.busy || !valid}
                eligible={!!preview && !preview.reason}
                confirmed={preserved}
                advancesBatch={!!actions.skip && (!outgoing || entry.amount === maximum)}
                unchanged={!edited}
                cancel={t("Cancel")}
                confirmLabel={
                  personal && valid
                    ? t("Confirm {amount} as personal", {
                        amount: money(entry.amount),
                      })
                    : undefined
                }
                explanation={
                  personal && preview && !preview.reason && !preserved
                    ? t(
                        outgoing
                          ? "Recorded as a private withdrawal. Profit stays the same."
                          : "Recorded as a private contribution. Profit stays the same.",
                      )
                    : undefined
                }
                warning={
                  c?.confirmed && edited && valid
                    ? t(
                        "Saving without confirmation removes the previous entry from the tax preview.",
                      ) +
                      " " +
                      (c.kind === "personal" && outgoing
                        ? t(
                            "Private withdrawal · {amount}. Profit stays the same.",
                            { amount: money(c.amount) },
                          )
                        : "")
                    : undefined
                }
                reopen={{
                  id: row.id,
                  kind: "bank",
                  revision: b.revision,
                  effect: personalEffect,
                }}
              />
            </DrawerActions>
          </form>
        )}
        {mode === "clear" && c && (
          <>
            <strong>
              {t(directTypes[c.kind])} ·{" "}
              {formatRate(c.amount, row.currencyCode)}
            </strong>
            {mixed && (
              <p>
                {t(
                  "This frees {amount} to link another expense. Existing payments and receipts stay linked.",
                  { amount: money(c.amount) },
                )}
              </p>
            )}
            {c.confirmed && <p className="posting-warning">{personalEffect}</p>}
            <div className="modal-footer">
              <button
                type="button"
                className="button secondary"
                onClick={actions.close}
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                className="button danger"
                disabled={actions.busy}
                onClick={() => save(null)}
              >
                {t(
                  mixed ? "Remove personal allocation" : "Clear classification",
                )}
              </button>
            </div>
          </>
        )}
        {mode === "remove" && (
          <div className="modal-footer">
            <button
              type="button"
              className="button secondary"
              onClick={actions.close}
            >
              {t("Cancel")}
            </button>
            <button
              className="button danger"
              disabled={actions.busy}
              onClick={() =>
                actions.save({
                  action: "remove",
                  id: row.id,
                  revision: b.revision,
                })
              }
            >
              {t("Remove transaction")}
            </button>
          </div>
        )}
        {mode === "unlink" && (
          <ExpenseUnlink
            data={data}
            row={row}
            actions={actions}
            matchId={selected}
          />
        )}
        {mode === "reverse" && (
          <>
            {invoices.length > 1 && (
              <label>
                {t("Select a payment")}
                <select
                  value={selected || invoices[0].paymentId}
                  onChange={(e) => selectLink(e.target.value)}
                >
                  {invoices.map((a) => (
                    <option key={a.paymentId} value={a.paymentId}>
                      {data.invoices.find((i) => i.id === a.target)?.number} ·{" "}
                      {formatCurrency(a.amount, row.currencyCode)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {invoices
              .filter(
                (a) => a.paymentId === (selected || invoices[0].paymentId),
              )
              .map((a) => (
                <ReverseSale
                  key={a.id}
                  available={remaining}
                  data={data}
                  row={row}
                  actions={actions}
                  invoice={data.invoices.find((i) => i.id === a.target)!}
                  conversion={b.conversions.find(
                    (x) => x.paymentId === a.paymentId,
                  )!}
                />
              ))}
          </>
        )}
        {actions.error && (
          <p role="alert" className="error-message">
            {errorText(actions.error)}
          </p>
        )}
      </div>
    </Dialog>
  );
}
