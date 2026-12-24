"use client";
import { billPairs, type BillShare } from "@/lib/bill-pairs";
import { useState, useMemo, useId } from "react";
import { directPreview, invoicePreview } from "@/lib/accounting";
import {
  invoiceBalances,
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
import { settlement, euros, type Valuation } from "@/lib/exchange";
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
import { allocationIndex, SplitSummary } from "./bank-split";
import { PreviewActions, saveWithoutConfirming } from "./preview-actions";
import {
  Money,
  PostingEstimate,
  Valuations,
  reviewMessage,
  type Actions,
} from "./finance-controls";

type Props = { data: Finance; row: BankTransaction; actions: Actions };
function Comparison({
  invoice,
  row,
  rate,
  fee,
  unit,
  values,
}: {
  invoice: Pick<SalesInvoice, "total" | "currency">;
  row: BankTransaction;
  rate: string;
  fee: number;
  unit: CurrencyCode;
  values: Valuation[];
}) {
  const { t, formatRate } = useLanguage();
  const m = (n: number) => formatRate(n, row.currencyCode);
  try {
    const result = settlement(
      invoice.total,
      invoice.currency,
      row.currencyCode,
      rate,
      fee,
      unit,
    );
    const income = values.find((v) => v.purpose === "income");
    return (
      <div className="finance-info">
        {t("Before fees")} {m(result.before)} − {m(result.fee)} ={" "}
        {m(result.net)}
        {row.currencyCode === "EUR" && income && (
          <div>
            {t("Exchange difference before fees")}{" "}
            {m(result.before - euros(invoice.total, income))}
          </div>
        )}
      </div>
    );
  } catch {
    return null;
  }
}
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
  const { t, formatDay, formatRate, formatCurrency, dateLocale } = useLanguage();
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
  const validDates =
    !!details.date &&
    !!details.source.trim() &&
    details.conversionDate >= details.date;
  function changeDetail(patch: Partial<typeof details>) {
    setDetails({ ...details, ...patch });
    setReviewed(false);
  }
  const [reviewed, setReviewed] = useState(!!conversion.fxReviewed);
  const [selectedDate, setDate] = useState(conversion.vatDate);
  const vatApplies = invoice.status === "REGULAR";
  const vatDate = selectedDate ?? (vatApplies ? invoice.serviceDate : null);
  const [valuations, setRates] = useState(conversion.valuations);
  const preview = invoicePreview(
    invoice,
    { ...payment, date: details.date },
    {
      ...conversion,
      date: details.conversionDate,
      vatDate,
      valuations,
      fxReviewed: reviewed,
    },
    row.currencyCode,
    invoiceBalances(b).before(payment.id),
  );
  const changed =
    reviewed !== !!conversion.fxReviewed ||
    selectedDate !== conversion.vatDate ||
    JSON.stringify(valuations) !== JSON.stringify(conversion.valuations) ||
    details.date !== payment.date ||
    details.conversionDate !== conversion.date ||
    details.source !== conversion.source;
  useUnsavedChanges(changed && !actions.busy, t("Discard unsaved changes?"));
  const save = (confirmed: boolean) =>
    actions.save({
      action: "reviewSale",
      payment: details,
      revision: b.revision,
      id: conversion.id,
      ...(sterling ? { fxReviewed: reviewed } : {}),
      confirmed,
      vatDate,
      valuations,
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
          !validDates ||
          (conversion.confirmed && !changed) ||
          (confirm && preview.reason)
        )
          return;
        void save(confirm);
      }}
    >
      <strong>
        {invoice.number} · {formatRate(payment.amount, invoice.currency)} ·{" "}
        {t(conversion.confirmed && !changed ? "Confirmed" : "Needs review")}
      </strong>
      {invoice.external && <ExternalDetails invoice={invoice.external} data={data} />}
      <div className="finance-grid">
        <label>
          {t("Payment date")}
          <input
            type="date"
            value={details.date}
            onChange={(ev) =>
              changeDetail({
                date: ev.target.value,
                ...(!cross && !fee ? { conversionDate: ev.target.value } : {}),
              })
            }
          />
        </label>
        {cross && (
          <>
            <label>
              {t("Conversion date")}
              <input
                type="date"
                disabled={!!fee}
                min={details.date}
                value={details.conversionDate}
                onChange={(ev) =>
                  changeDetail({ conversionDate: ev.target.value })
                }
              />
            </label>
            <label>
              {t("Rate source")}
              <input
                maxLength={250}
                value={details.source}
                onChange={(ev) => changeDetail({ source: ev.target.value })}
              />
            </label>
            <span>
              {Number(conversion.rate).toLocaleString(dateLocale, {
                maximumFractionDigits: 12,
              })}{" "}
              {row.currencyCode}/{invoice.currency}
            </span>
          </>
        )}
      </div>
      {fee && (
        <small>
          {t("Reverse the bank conversion to change this fee or its payment.")}
        </small>
      )}
      {!validDates && (
        <small className="posting-warning">
          {t("Enter the source and a conversion date on or after payment.")}
        </small>
      )}
      {(cross || fee) && (
        <Comparison
          invoice={invoice}
          row={row}
          rate={conversion.rate}
          fee={conversion.fee}
          unit={conversion.feeCurrency}
          values={valuations}
        />
      )}
      {fee && (
        <>
          <button
            type="button"
            className="button secondary"
            disabled={changed || actions.busy}
            onClick={() => edit(draftOf(b, fee))}
          >
            {t("Fee")} · {formatRate(fee.total, fee.currency)} ·{" "}
            {t(fee.confirmed ? "Confirmed" : "Needs review")} ·{" "}
            {t("Edit expense")}
          </button>
          {changed && (
            <small>{t("Save the sale before editing the separate fee.")}</small>
          )}
        </>
      )}
      {vatApplies && (
        <div className="finance-stack">
          <small>{t("Service completed on {date}", { date: formatDay(invoice.serviceDate) })}</small>
          <VatPeriodField
            frequency={data.vatFrequency}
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
        values={valuations}
        set={(v) => {
          setRates(v);
          setReviewed(false);
        }}
        amount={invoice.total}
        vatAmount={invoice.lines.reduce((sum, line) => sum + line.net, 0)}
      />
      {sterling && (
        <label className="inline-check">
          <input
            type="checkbox"
            checked={reviewed}
            onChange={(ev) => setReviewed(ev.target.checked)}
          />
          {t(
            "I verified the rates and VAT period. This conversion covers only this business receipt, including any realised exchange gain or loss.",
          )}
        </label>
      )}
      {preview.reason && (
        <p className="posting-warning">{t(reviewMessage(preview.reason))}</p>
      )}
      <PostingEstimate entries={preview.entries} frequency={data.vatFrequency} />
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
        <PreviewActions
          actions={actions}
          form={formId}
          disabled={actions.busy || !validDates}
          eligible={!preview.reason}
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
      </DrawerActions>
    </form>
  );
}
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
    [date, setDate] = useState(row.date),
    [conversionDate, setDay] = useState(row.date);
  const [fee, setFee] = useState(row.fee?.amount ?? 0),
    [unit, setUnit] = useState<CurrencyCode>(
      row.fee?.currency ?? row.currencyCode,
    );
  const [rate, setRate] = useState(row.rate ?? ""),
    [source, setSource] = useState(row.rate ? row.account : "");
  const [adjust, showAdjust] = useState(!!row.fee?.amount);
  useUnsavedChanges(
    !actions.busy && (!!id || (external && (externalDirty || !!file || date !== row.date ||
      conversionDate !== row.date || fee !== (row.fee?.amount ?? 0) || rate !== (row.rate ?? "") ||
      source !== (row.rate ? row.account : "") || unit !== (row.fee?.currency ?? row.currencyCode) || adjust !== !!row.fee?.amount))),
    t("Discard unsaved changes?"),
  );
  const invoice = external
    ? { ...bill, id: "", outstanding: bill.total, received: 0 }
    : invoices.find((i) => i.id === id);
  const same = invoice?.currency === row.currencyCode;
  let result;
  if (invoice)
    try {
      result = settlement(
        invoice.total,
        invoice.currency,
        row.currencyCode,
        same ? "1" : rate,
        fee,
        unit,
      );
    } catch {}
  const conflicting = invoice && !matchesStatement(row, invoice, fee, unit);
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
      (same || (conversionDate >= date && !!source.trim())) &&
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
          conversionDate: same ? date : conversionDate,
          rate: same ? "1" : rate,
          source: same ? row.account : source,
          fee,
          feeCurrency: unit,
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
              if (next.currency !== bill.currency) {
                setFee(row.fee?.amount ?? 0);
                setUnit(row.fee?.currency === next.currency ? next.currency : row.currencyCode);
                setRate(row.rate ?? "");
                setSource(row.rate ? row.account : "");
                showAdjust(!!row.fee?.amount);
              }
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
              setFee(row.fee?.amount ?? 0);
              setRate(row.rate ?? "");
              setSource(row.rate ? row.account : "");
              showAdjust(!!row.fee?.amount);
              setUnit(
                row.fee?.currency ===
                  invoices.find((i) => i.id === ev.target.value)?.currency
                  ? (row.fee?.currency ?? row.currencyCode)
                  : row.currencyCode,
              );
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
            <div className="finance-info">
              <div>
                {t("Invoice amount")}{" "}
                <strong>{formatRate(invoice.total, invoice.currency)}</strong>
              </div>

              <div>
                {t(simple ? "Outstanding" : "Difference")}{" "}
                <strong>
                  {simple
                    ? formatRate(invoice.outstanding, invoice.currency)
                    : result
                      ? formatRate(
                          row.amountMinor - result.net,
                          row.currencyCode,
                        )
                      : "—"}
                </strong>
              </div>
            </div>
          </div>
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
                  setFee(0);
                }}
              />
              {t("Fees and adjustments")}
            </label>
          )}
          {(!same || adjust) && (
            <div className="finance-grid">
              {!same && (
                <>
                  <label>
                    {t("Conversion date")}
                    <input
                      type="date"
                      value={conversionDate}
                      min={date}
                      onChange={(ev) => setDay(ev.target.value)}
                    />
                  </label>
                  <label>
                    {t("Rate source")}
                    <input
                      value={source}
                      maxLength={250}
                      onChange={(ev) => setSource(ev.target.value)}
                    />
                  </label>
                  <label>
                    {t("Exchange rate")} · {row.currencyCode}/{invoice.currency}
                    <input
                      inputMode="decimal"
                      value={rate}
                      onChange={(ev) =>
                        setRate(ev.target.value.replace(",", "."))
                      }
                    />
                  </label>
                </>
              )}
              <Money
                label={t("Fee")}
                currency={unit}
                value={fee}
                set={setFee}
                key={unit}
              />
              {!same && (
                <label>
                  {t("Fee currency")}
                  <select
                    value={unit}
                    onChange={(ev) => {
                      setUnit(ev.target.value as CurrencyCode);
                      setFee(0);
                    }}
                  >
                    {[row.currencyCode, invoice.currency].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
          {(!same || adjust) && (
            <Comparison
              invoice={invoice}
              row={row}
              rate={same ? "1" : rate}
              fee={fee}
              unit={unit}
              values={[]}
            />
          )}
          {!same && (
            <small>
              {t(
                "Enter the actual bank rate. Check tax valuations separately after matching.",
              )}
            </small>
          )}
          {!same && (!source.trim() || conversionDate < date) && (
            <small className="posting-warning">
              {t("Enter the source and a conversion date on or after payment.")}
            </small>
          )}
          {!simple && (!external || (invoice.total > 0 && (same || !!rate))) &&
            (result?.net !== row.amountMinor ||
              invoice.received > 0 ||
              available !== row.amountMinor) && (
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
// The manual picker and new-expense reminder share eligibility, order and
// payment choices. A reminder needs at least an amount match, a reference,
// or both date and supplier. None of these selects a payment.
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
  const incomeKind = data.status === "SMALL_BUSINESS" ? "small" : "standard";
  const [initialEntry] = useState<Classification>(
    () =>
      c ?? {
        id: crypto.randomUUID(),
        bankId: row.id,
        amount: remaining,
        status: data.status,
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
        vatMinor: workflow.mode === "direct" && workflow.kind && data.status === "REGULAR"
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
  function create() {
    const original = remaining === -row.amountMinor ? row.original : null;
    const e = newExpense(
      data.status,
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
    if (initial === "sale") return t("Edit payment details");
    return t("Classify transaction");
  }
  return (
    <Dialog
      drawer={mode !== "remove" && mode !== "clear" && actions.drawer}
      title={title()}
      titleHelp={
        mode === "link" ? "expense" :
        mode === "invoice" || initial === "sale" || mode === "reverse" ? "received" :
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
        {split && mode !== "clear" && !matching ? (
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
            {row.fee && (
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
                  frequency={data.vatFrequency}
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
            {!personal && preview && <PostingEstimate entries={preview.entries} frequency={data.vatFrequency} />}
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
