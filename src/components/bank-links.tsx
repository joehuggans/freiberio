/**
 * @file Review changes to the links between bookings and payments. The vault handlers
 * in bank-expenses.ts and bank-sales.ts decide which related records must change.
 */

"use client";

import { useId, useState } from "react";
import type { BankTransaction } from "@/lib/bank";
import {
  indexLedger,
  expenseMatchUndo,
  progress,
  invoiceBalances,
  type Finance,
  type SalesInvoice,
  type Conversion,
  type ExpensePayment,
  type BankMatch,
  methods,
  values,
} from "@/lib/ledger";
import { settlement, euros } from "@/lib/exchange";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";
import { Dialog, DrawerActions } from "./dialog";
import type { Actions } from "./finance-controls";

type Props = { data: Finance; row: BankTransaction; actions: Actions };

/**
 * Use the ledger's undo plan to show whether the payment survives unlinking and how
 * that affects the outstanding bill.
 */
export function ExpenseUnlink({
  data,
  row,
  actions,
  matchId,
}: Props & { matchId: string }) {
  const { t, formatRate, formatDay } = useLanguage();
  const b = data.ledger;
  const index = indexLedger(b);
  const match = b.matches.find((m) => m.id === matchId && m.bankId === row.id);
  const allocation = match && index.targets.get(match.paymentId);
  const expense = b.expenses.find((e) => e.id === allocation?.target);
  const draft = expense && index.draft(expense);
  const payment = draft?.payments.find((p) => p.id === match?.paymentId);
  if (!match || !expense || !draft || !payment)
    return (
      <p role="alert">
        {t("This transaction changed. Reopen it and try again.")}
      </p>
    );
  const plan = expenseMatchUndo(draft, payment, match);
  const remaining = plan.removePayment
    ? draft.payments.filter((p) => p.id !== payment.id)
    : draft.payments;
  const status = progress(remaining, expense.total).status;
  const save = (choice: "undoMatch" | "deleteExpense") =>
    actions.save({
      action: "unlink",
      bankId: row.id,
      matchId,
      revision: b.revision,
      payment: choice,
    });
  return (
    <div className="finance-stack unlink-choice">
      <strong>
        {expense.supplier} · {expense.reference && expense.reference + " · "}
        {formatDay(expense.date)} · {formatRate(expense.total, expense.currency)}
      </strong>
      <p>
        {t("Undoing this match frees {amount} on the bank transaction to classify again.", {
          amount: formatRate(match.bankAmount, row.currencyCode),
        })}
      </p>
      {plan.deleteExpense ? (
        <>
          <p>{t("You created this expense from the transaction. Delete the expense as well?")}</p>
          {expense.documents.length > 0 && (
            <p>{t("Deleting the expense removes access to its attached documents from Expenses.")}</p>
          )}
          {draft.assets.length > 0 && (
            <p>{t("Deleting the expense also removes its assets from the asset register.")}</p>
          )}
          <button
            type="button"
            className="button danger"
            disabled={actions.busy}
            onClick={() => save("deleteExpense")}
          >
            {t("Undo classification and delete expense")}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={actions.busy}
            onClick={() => save("undoMatch")}
          >
            {t("Undo match and keep expense")}
          </button>
        </>
      ) : (
        <>
          {match.created === "expense" && (
            <p>{t("Other payments or allocations depend on this expense, so it will be kept.")}</p>
          )}
          <p>{t("The expense and its documents will stay in Expenses.")}</p>
          <div className="finance-total">
            <span>{t("Payment status after undo")}</span>
            <strong>{t(status)}</strong>
          </div>
          <button
            type="button"
            className="button primary"
            disabled={actions.busy}
            onClick={() => save("undoMatch")}
          >
            {t("Undo match")}
          </button>
        </>
      )}
    </div>
  );
}

type PaymentMethod = Exclude<ExpensePayment["method"], "conversion">;

/**
 * Let the user distinguish an existing payment from a new payment against the same
 * bill before attaching a statement row.
 */
export function PaymentChoice({
  payment,
  match,
  row,
  onlyPayment,
  remaining,
  wasShared,
  onCancel,
  onApply,
}: {
  payment: ExpensePayment;
  match: BankMatch;
  row: BankTransaction;
  onlyPayment: boolean;
  remaining: number;
  wasShared: boolean;
  onCancel: () => void;
  onApply: (method: PaymentMethod | null) => void;
}) {
  const { t, formatCurrency, formatDay } = useLanguage();
  const group = useId();
  const shared = payment.links.length > 1;
  const [keep, setKeep] = useState(shared || wasShared);
  const [method, setMethod] = useState<PaymentMethod>("bank");
  const amount = formatCurrency(payment.amount, payment.currency);
  return (
    <Dialog
      title={t("Unlink bank transaction")}
      titleHelp="transaction"
      onClose={onCancel}
      onKeyDown={(event) => {
        // Enter on a radio must not submit the expense form behind the dialog.
        if (event.key === "Enter" && event.target instanceof HTMLInputElement)
          event.preventDefault();
      }}
    >
      <div className="finance-stack payment-choice">
        <div>
          <strong>{row.description}</strong>
          <div>{row.account} · {formatDay(row.date)}</div>
        </div>
        <div>
          {match.bankAmount === -row.amountMinor
            ? t("After saving, you can classify the {amount} bank transaction again.", {
                amount: formatCurrency(match.bankAmount, row.currencyCode),
              })
            : t("After saving, you can classify {amount} of the {total} bank transaction again.", {
                amount: formatCurrency(match.bankAmount, row.currencyCode),
                total: formatCurrency(-row.amountMinor, row.currencyCode),
              })}{" "}
          {t("The expense and its documents will be kept.")}
        </div>
        {shared ? (
          <div>
            {t("Other transactions still cover part of this payment. Only this bank link will be removed.")}
          </div>
        ) : (
          <>
            {wasShared ? (
              <div>{t("Save the expense before removing this previously shared payment.")}</div>
            ) : (
              <fieldset>
                <legend>{t("What happens to the expense?")}<TermHelp term="expense" /></legend>
                <label className="inline-check">
                  <input
                    type="radio"
                    name={group}
                    checked={!keep}
                    data-initial-focus
                    onChange={() => setKeep(false)}
                  />
                  {onlyPayment
                    ? t("Mark as unpaid")
                    : t("Reduce the amount paid by {amount}", { amount })}
                </label>
                <label className="inline-check">
                  <input
                    type="radio"
                    name={group}
                    checked={keep}
                    onChange={() => setKeep(true)}
                  />
                  {t(remaining > 0 ? "Keep as partially paid" : "Keep as paid")}
                </label>
              </fieldset>
            )}
            {keep ? (
              <div className="finance-grid">
                <div>
                  <div className="method-label">
                    <label htmlFor={group + "-method"}>{t("Payment method")}</label>
                    <TermHelp term="payment" />
                  </div>
                  <select
                    id={group + "-method"}
                    value={method}
                    onChange={(ev) => setMethod(ev.target.value as PaymentMethod)}
                  >
                    {values(methods).filter((key) => key !== "conversion").map((key) => (
                      <option key={key} value={key}>{t(methods[key])}</option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}
            <small role="status">
              {keep
                ? t("Keep the {amount} payment dated {date}.", { amount, date: formatDay(payment.date) })
                : t("The outstanding balance will be {amount}.", {
                    amount: formatCurrency(remaining + payment.amount, payment.currency),
                  })}
            </small>
          </>
        )}
        <div className="modal-footer">
          <button type="button" className="button secondary" onClick={onCancel}>
            {t("Cancel")}
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => onApply(keep ? method : null)}
          >
            {t("Apply")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * Preview the bank share released by reversing one receipt and identify related
 * conversion rows. Submit the reversal against the current revision.
 */
export function ReverseSale({
  available,
  data,
  row,
  actions,
  invoice,
  conversion: c,
}: Props & {
  invoice: SalesInvoice;
  conversion: Conversion;
  available: number;
}) {
  const { t, formatDay, formatRate, formatCurrency, dateLocale } =
    useLanguage();
  const b = data.ledger;
  const payment = b.payments.find((p) => p.id === c.paymentId)!;
  const released = b.matches.find(
    (m) => m.bankId === row.id && m.paymentId === c.paymentId,
  )!.bankAmount;
  const amount = formatRate(payment.amount, payment.currency);
  const { cancelled } = invoiceBalances(b).balance(invoice.id, invoice.total);
  const related = new Set(
    b.classifications
      .filter((v) => v.conversionId === c.id)
      .map((v) => v.bankId),
  );
  const cross = invoice.currency !== row.currencyCode;
  const income = c.valuations.find((v) => v.purpose === "income");
  const totals = settlement(
    payment.amount,
    invoice.currency,
    row.currencyCode,
    c.rate,
    c.fee ?? 0,
    c.feeCurrency,
  );
  return (
    <section className="finance-item">
      <strong>
        {invoice.number} · {invoice.client}
      </strong>
      <div className="finance-total">
        <span>
          {t("Payment date")} · {formatDay(payment.date)}
        </span>
        <strong>{amount}</strong>
      </div>
      {c.fee === null && <span>{t("Fee unknown")}</span>}
      {cross && c.fee !== null && (
        <>
          <div className="finance-total">
            <span>
              {c.source} · {formatDay(c.date)}
            </span>
            <strong>
              {Number(c.rate).toLocaleString(dateLocale, {
                maximumFractionDigits: 12,
              })}{" "}
              {row.currencyCode}/{invoice.currency}
            </strong>
          </div>
          <div className="finance-total">
            <span>{t("Before fees")}</span>
            <strong>{formatRate(totals.before, row.currencyCode)}</strong>
          </div>
          <div className="finance-total">
            <span>{t("Exchange difference before fees")}</span>
            <strong>
              {income && row.currencyCode === "EUR"
                ? formatRate(
                    totals.before - euros(invoice.total, income),
                    "EUR",
                  )
                : t("Needs review")}
            </strong>
          </div>
        </>
      )}
      {c.fee !== null && c.fee > 0 && (
        <div className="finance-total">
          <span>{t("Fee")}</span>
          <strong>{formatRate(c.fee, c.feeCurrency)}</strong>
        </div>
      )}
      <div>
        {invoice.external
          ? t("This removes the external invoice from this payment. The original invoice remains with its issuer. Uploaded files stay in your encrypted records.")
          : cancelled
          ? t(
              "The invoice stays cancelled. The credit to resolve decreases by {amount}.",
              { amount },
            )
          : t(
              "The issued invoice stays unchanged. {amount} becomes outstanding again.",
              { amount },
            )}
        {c.fee !== null && c.fee > 0 && <p>{t("The linked fee will also be removed.")}</p>}
        {(cross || related.size > 0) && (
          <p>
            {t(
              "This also removes the currency conversion and any related links.",
            )}
          </p>
        )}
      </div>
      <strong role="status">
        {t("Unallocated after unlinking")} ·{" "}
        {formatCurrency(available + released, row.currencyCode)}
      </strong>
      {data.rows
        .filter((r) => related.has(r.id))
        .map((r) => (
          <small key={r.id}>
            {r.description} · {r.account} · {formatDay(r.date)} ·{" "}
            {formatRate(r.amountMinor, r.currencyCode)}
          </small>
        ))}
      <DrawerActions>
        <button
          type="button"
          className="button danger"
          disabled={actions.busy}
          onClick={() =>
            actions.save({
              action: "reverse",
              paymentId: c.paymentId,
              bankId: row.id,
              revision: b.revision,
            })
          }
        >
          {t(c.fee ? "Reverse payment and linked fee" : "Unlink payment")}
        </button>
      </DrawerActions>
    </section>
  );
}
