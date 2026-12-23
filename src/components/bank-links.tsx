"use client";
import type { BankTransaction } from "@/lib/bank";
import {
  indexLedger,
  invoiceBalances,
  type Finance,
  type SalesInvoice,
  type Conversion,
  type ExpensePayment,
  type BankMatch,
  type Expense,
} from "@/lib/ledger";
import { settlement, euros } from "@/lib/exchange";
import { useLanguage } from "./language-provider";
import { DrawerActions } from "./dialog";
import type { Actions } from "./finance-controls";

type Props = { data: Finance; row: BankTransaction; actions: Actions };

export function ExpenseUnlink({
  data,
  row,
  actions,
  matchId,
}: Props & { matchId: string }) {
  const { t } = useLanguage();
  const b = data.ledger;
  const index = indexLedger(b);
  const match = b.matches.find((m) => m.id === matchId && m.bankId === row.id);
  const allocation = match && index.targets.get(match.paymentId);
  const expense = b.expenses.find((e) => e.id === allocation?.target);
  const payment =
    expense &&
    index.draft(expense).payments.find((p) => p.id === match?.paymentId);
  if (!match || !expense || !payment)
    return (
      <p role="alert">
        {t("This transaction changed. Reopen it and try again.")}
      </p>
    );
  const save = (choice: "keep" | "remove") =>
    actions.save({
      action: "unlink",
      bankId: row.id,
      matchId,
      revision: b.revision,
      payment: choice,
    });
  return (
    <PaymentChoice
      {...{ expense, payment, match, data, save }}
      busy={actions.busy}
    />
  );
}

export function PaymentChoice({
  expense,
  payment,
  match,
  data,
  save,
  busy,
}: {
  expense: Expense;
  payment: ExpensePayment;
  match: BankMatch;
  data: Finance;
  save: (choice: "keep" | "remove") => void;
  busy: boolean;
}) {
  const { t, formatDay, formatRate } = useLanguage();
  const rows = new Map(data.rows.map((r) => [r.id, r]));
  const row = rows.get(match.bankId)!;
  const others = payment.links.filter((m) => m.id !== match.id);
  return (
    <div className="finance-stack unlink-choice">
      <strong>
        {expense.supplier}
        {expense.reference && " · " + expense.reference} · {t("Payment date")}{" "}
        {formatDay(payment.date)} ·{" "}
        {formatRate(payment.amount, payment.currency)}
      </strong>
      <div>
        {t(
          "This releases {amount} on {transaction}. The expense and its documents stay in your records.",
          {
            amount: formatRate(match.bankAmount, row.currencyCode),
            transaction: row.description,
          },
        )}
      </div>
      <div className="finance-info">
        <span>
          {t(
            "Keep the payment date and amount. {amount} becomes unmatched. Tax confirmation stays in place if the tax details are unchanged.",
            { amount: formatRate(match.amount, payment.currency) },
          )}
        </span>
        <button
          type="button"
          className="button primary"
          disabled={busy}
          onClick={() => save("keep")}
        >
          {t("Keep expense as paid")}
        </button>
      </div>
      <div className="finance-info">
        {others.length ? (
          <>
            <strong>
              {t(
                "Unlink the other bank transactions before removing this payment.",
              )}
            </strong>
            {others.map((m) => {
              const other = rows.get(m.bankId)!;
              return (
                <span key={m.id}>
                  {other.description} · {other.account} ·{" "}
                  {formatDay(other.date)} ·{" "}
                  {formatRate(m.bankAmount, other.currencyCode)}
                </span>
              );
            })}
          </>
        ) : (
          <span>
            {t(
              "Remove the entire {amount} payment. The paid balance and tax entries will change. Confirm the expense again after review.",
              { amount: formatRate(payment.amount, payment.currency) },
            )}
          </span>
        )}
        <button
          type="button"
          className="button danger"
          disabled={busy || !!others.length}
          onClick={() => save("remove")}
        >
          {t("Remove recorded payment")}
        </button>
      </div>
    </div>
  );
}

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
    c.fee,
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
      {cross && (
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
      {c.fee > 0 && (
        <div className="finance-total">
          <span>{t("Fee")}</span>
          <strong>{formatRate(c.fee, c.feeCurrency)}</strong>
        </div>
      )}
      <div>
        {cancelled
          ? t(
              "The invoice stays cancelled. The credit to resolve decreases by {amount}.",
              { amount },
            )
          : t(
              "The issued invoice stays unchanged. {amount} becomes outstanding again.",
              { amount },
            )}
        {c.fee > 0 && <p>{t("The linked fee will also be removed.")}</p>}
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
          {t(c.fee > 0 ? "Reverse payment and linked fee" : "Unlink payment")}
        </button>
      </DrawerActions>
    </section>
  );
}
