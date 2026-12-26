/**
 * @file Match an issued invoice or enter an external sale. Keep form inputs
 * and the optional original here. See src/lib/incoming-payment.ts for eligibility.
 */

"use client";

import { useState, useId } from "react";
import { type Finance } from "@/lib/ledger";
import { ConversionFields } from "./payment-conversion";
import { ExternalFields } from "./income-fields";
import { type BankTransaction } from "@/lib/bank";
import { useLanguage } from "./language-provider";
import { useUnsavedChanges } from "./navigation";
import { DrawerActions } from "./dialog";
import { Money, type Actions } from "./finance-controls";
import { conversionDraft } from "@/lib/payment-conversion";
import {
  incomingOptions,
  incomingPayment,
  newExternalBill,
} from "@/lib/incoming-payment";

type Props = { data: Finance; row: BankTransaction; actions: Actions };

/**
 * Choose between allocations to existing invoices and a full receipt with settlement
 * evidence. Only plain EUR credits can be split across invoices.
 */
export function Incoming({
  data,
  row,
  actions,
  initialId,
  external = false,
}: Props & { initialId?: string; external?: boolean }) {
  const formId = useId();
  const { t, formatRate, formatDay, formatCurrency } = useLanguage();
  const options = incomingOptions(data, row);
  const { invoices, available } = options;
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
    !actions.busy &&
      (!!id ||
        (external &&
          (externalDirty ||
            !!file ||
            date !== row.date ||
            flatFee !== (row.fee?.amount ?? 0) ||
            adjust !== !!row.fee?.amount))),
    t("Discard unsaved changes?"),
  );
  const {
    command,
    duplicate,
    invoice,
    same,
    fx,
    fee,
    unit,
    rate,
    result,
    conflicting,
    simple,
    parts,
    others,
    left,
    validParts,
  } = incomingPayment(data, row, options, {
    id,
    date,
    inputs,
    adjust,
    flatFee,
    conversion,
    external,
    bill,
    totalValid,
    vatValid,
  });
  const canMatch = !!command && !actions.busy;
  return (
    <form
      id={formId}
      className="finance-stack"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (!canMatch) return;
        if (command.action === "allocate") return void actions.save(command);
        void actions.save(command, file ? [file] : undefined);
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
          {duplicate && (
            <small className="posting-warning" role="alert">
              {t(
                "This invoice number is already recorded. Check the original payment or match the existing invoice.",
              )}
            </small>
          )}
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
            <option value="">
              {t("Choose an outstanding issued invoice.")}
            </option>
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
                <span>
                  {t(
                    fx
                      ? "Amount received"
                      : simple
                        ? "Outstanding"
                        : "Difference",
                  )}
                </span>
                <strong>
                  {fx
                    ? formatRate(row.amountMinor, row.currencyCode)
                    : simple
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
          {fx && (
            <small>
              {t(
                "Use the date you first had access to the payment. It may be earlier than the conversion date.",
              )}
            </small>
          )}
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
            <Money
              label={t("Fee")}
              currency={unit}
              value={flatFee}
              disabled={!!row.fee?.amount}
              set={setFlatFee}
            />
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
              mismatch={
                totalValid &&
                fx.ready &&
                invoice.total > 0 &&
                result?.net !== row.amountMinor
              }
            />
          )}
          {fx && result && result.net !== row.amountMinor && (
            <div className="finance-total posting-warning">
              <span>{t("Difference")}</span>
              <strong>
                {formatRate(row.amountMinor - result.net, row.currencyCode)}
              </strong>
            </div>
          )}
          {result && (adjust || fee > 0) && (
            <div className="finance-info">
              {t("Before fees")} {formatRate(result.before, row.currencyCode)} −{" "}
              {formatRate(result.fee, row.currencyCode)} ={" "}
              {formatRate(result.net, row.currencyCode)}
            </div>
          )}
          {!simple &&
            (invoice.received > 0 ||
              available !== row.amountMinor ||
              (invoice.total > 0 &&
                (!fx || (fx.ready && fx.method === "manual" && !!rate)) &&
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
