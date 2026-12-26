/**
 * @file Edit payment records and bank matches inside the expense draft. A bill can be
 * paid while some payments still lack statement evidence. See src/lib/ledger.ts.
 */

"use client";

import { useState, useRef, useEffect } from "react";
import { CircleCheck } from "lucide-react";
import {
  type AllocationIssue,
  type expenseAllocations,
  methods,
  values,
  matchScore,
  type ExpensePayment,
  type Expense,
  type Finance,
} from "@/lib/ledger";
import type { BankTransaction } from "@/lib/bank";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";
import { PaymentChoice } from "./bank-links";
import { Money } from "./finance-controls";

const uuid = () => crypto.randomUUID();

/**
 * Create an unlinked bank payment in bill currency using the bill date unless a
 * payment day is supplied.
 */
export function makePayment(
  e: Expense,
  amount: number,
  date = e.date,
): ExpensePayment {
  return {
    id: uuid(),
    date,
    amount,
    currency: e.currency,
    method: "bank",
    links: [],
  };
}

/**
 * Propose a new match without mutating the saved payment. Limit a like-currency share
 * to both available balances. For different currencies retain both amounts for
 * review.
 * @param available - Unallocated debit magnitude in statement minor units.
 */
export function attach(
  p: ExpensePayment,
  row: BankTransaction,
  available: number,
) {
  const amount = p.amount - p.links.reduce((s, m) => s + m.amount, 0);
  const same = p.currency === row.currencyCode;
  // The two remaining amounts can only be compared directly when they use the same
  // currency.
  const part = same ? Math.min(available, amount) : amount;
  return {
    ...p,
    links: [
      ...p.links,
      {
        id: uuid(),
        paymentId: p.id,
        bankId: row.id,
        amount: part,
        bankAmount: same ? part : available,
        rate: same ? "1" : (row.rate ?? ""),
      },
    ],
  };
}

function AllocationError({ issue }: { issue?: AllocationIssue }) {
  const { t, formatRate } = useLanguage();
  if (!issue) return null;
  return (
    <span
      className="posting-warning allocation-error"
      role="alert"
      tabIndex={-1}
    >
      {issue.kind === "limit"
        ? t(
            "Maximum for this row is {maximum}. Reduce the amount by {excess}.",
            {
              maximum: formatRate(issue.maximum, issue.currency),
              excess: formatRate(issue.excess, issue.currency),
            },
          )
        : issue.kind === "positive"
          ? t("Enter an amount greater than zero or remove this row.")
          : issue.kind === "conversion"
            ? t("At this rate the bank amount must be {amount}.", {
                amount: formatRate(issue.expected, issue.currency),
              })
            : issue.kind === "rate"
              ? t("Check the amount and rate.")
              : t("Unlink this transaction and choose a different debit.")}
    </span>
  );
}

/**
 * Edit multiple payments and links using the draft allocation checks. Keep separate
 * balances for what the supplier is owed and what still needs matching.
 */
export function Payments({
  data,
  expense: e,
  payments,
  allocations,
  set,
  preferred,
}: {
  data: Finance;
  expense: Expense;
  payments: ExpensePayment[];
  allocations: ReturnType<typeof expenseAllocations>;
  set: (p: ExpensePayment[]) => void;
  preferred?: BankTransaction;
}) {
  const { t, formatRate, formatCurrency, formatDay, dateLocale } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [unlinking, unlink] = useState<string>();
  const [search, query] = useState(""),
    [linking, link] = useState<string | null>(null);
  const {
    state: { remaining, paid, status, open },
    balance,
    allocated,
    rows,
    paymentIssues,
    linkIssues,
  } = allocations;
  const m = (n: number) => formatRate(n, e.currency);
  const active = payments.find((p) => p.id === linking);
  const available = !linking
    ? []
    : data.rows
        .filter(
          (r) =>
            balance(r) > 0 &&
            !active?.links.some((l) => l.bankId === r.id) &&
            [
              r.account,
              r.description,
              r.counterparty,
              r.reference,
              r.date,
              r.externalId,
              r.original?.amount,
              formatRate(balance(r), r.currencyCode),
            ]
              .join(" ")
              .toLowerCase()
              .includes(search.toLowerCase()),
        )
        .sort((a, b) =>
          a.id === preferred?.id
            ? -1
            : b.id === preferred?.id
              ? 1
              : matchScore(e, payments, b) - matchScore(e, payments, a),
        );
  const update = (p: ExpensePayment, changes: Partial<ExpensePayment>) =>
    set(
      payments.map((old) => (old.id === p.id ? { ...old, ...changes } : old)),
    );
  const fee = payments.some((p) => p.method === "conversion");
  const panel = useRef<HTMLDetailsElement>(null);
  const payment = payments.length === 1 ? payments[0] : null;
  const firstBank =
    payment?.links.length === 1 ? rows.get(payment.links[0].bankId) : null;
  const expand = allocations.invalid || !!linking || open > 0 || remaining > 0;
  useEffect(() => {
    if (expand && panel.current) panel.current.open = true;
  }, [expand]);
  useEffect(() => {
    if (editing && panel.current && !panel.current.contains(document.activeElement))
      panel.current.querySelector("summary")?.focus();
  }, [editing]);

  // A paid bill may still share the debit with other expenses or a personal amount.
  if (
    !editing &&
    !expand &&
    !unlinking &&
    payment?.method === "bank" &&
    firstBank &&
    payment.date === firstBank.date &&
    payment.currency === firstBank.currencyCode &&
    payment.amount === -firstBank.amountMinor &&
    !firstBank.fee?.amount &&
    (!firstBank.original || firstBank.original.currency === payment.currency)
  ) {
    return (
      <section className="matched-payment">
        <div className="finance-total">
          <strong className="payment-status">
            <CircleCheck size={16} aria-hidden />
            <span>{t("Paid")}</span>
            <TermHelp term="payment" />
          </strong>
          <strong>{formatCurrency(payment.amount, payment.currency)}</strong>
        </div>
        <div>{firstBank.description}</div>
        <div className="finance-total">
          <small>
            {firstBank.account} ·{" "}
            {new Date(payment.date).toLocaleDateString(dateLocale, {
              dateStyle: "medium",
              timeZone: "UTC",
            })}
          </small>
          <button
            type="button"
            className="expense-link"
            onClick={() => setEditing(true)}
          >
            {t("Change payment")}
          </button>
        </div>
      </section>
    );
  }
  const amounts = data.rows.filter((row) => allocated.has(row.id));
  const editor = (
    <details
      className="expense-payments"
      ref={panel}
      open
      // Keep the editor mounted when typing a correction makes the amounts match.
      onChangeCapture={() => setEditing(true)}
    >
      <summary>
        {e.total ? t(status) : t("Payments")}
        {payment &&
          [
            "",
            firstBank?.account ?? t(methods[payment.method]),
            payment.date &&
              new Date(payment.date).toLocaleDateString(dateLocale, {
                day: "numeric",
                month: "short",
                timeZone: "UTC",
              }),
          ].join(" · ")}
        {payments.length > 1 &&
          " · " + t("Payments") + " (" + payments.length + ")"}
        {remaining > 0 && " · " + t("{amount} due", { amount: m(remaining) })}
        {open > 0 && " · " + t("{amount} unmatched", { amount: m(open) })}
      </summary>
      <div className="finance-stack">
        {remaining > 0 && !!paid && (
          <div className="finance-info">
            <strong>
              {m(paid)} / {m(e.total)}
            </strong>
            <progress value={Math.min(paid, e.total)} max={e.total || 1} />
            <span>
              {t("Outstanding expense balance")} · {m(remaining)}
            </span>
          </div>
        )}
        {amounts.map((row) => {
          const money = (n: number) => formatRate(n, row.currencyCode);
          return (
            <div
              key={row.id}
              className="finance-info bank-allocation"
              aria-live="polite"
            >
              <div className="finance-total">
                <span>{t("Bank transaction")}<TermHelp term="transaction" /></span>
                <strong>{money(-row.amountMinor)}</strong>
              </div>
              <div className="finance-total">
                <span>{t("Allocated to this expense")}<TermHelp term="allocation" /></span>
                <strong>{money(allocated.get(row.id)!)}</strong>
              </div>
              {balance(row) !== 0 && (
                <div className="finance-total">
                  <span>{t("Remaining bank balance")}</span>
                  <strong
                    className={
                      balance(row) ? "posting-warning" : "bank-positive"
                    }
                  >
                    {money(balance(row))}
                  </strong>
                </div>
              )}
            </div>
          );
        })}
        {payments.map((p) => {
          const rest = p.amount - p.links.reduce((s, l) => s + l.amount, 0);
          return (
            <div key={p.id} className="finance-item">
              <div className="finance-grid">
                <label>
                  {t("Payment method")}
                  <select
                    disabled={fee || !!p.links.length}
                    value={p.method}
                    onChange={(ev) => {
                      link(null);
                      update(p, {
                        method: ev.target.value as ExpensePayment["method"],
                      });
                    }}
                  >
                    {values(methods)
                      .filter((v) => v !== "conversion" || fee)
                      .map((v) => (
                        <option key={v} value={v}>
                          {t(methods[v])}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  {t("Payment date")}
                  <input
                    type="date"
                    required
                    disabled={fee}
                    value={p.date}
                    onChange={(ev) => update(p, { date: ev.target.value })}
                  />
                </label>
                <Money
                  disabled={fee}
                  label={t("Payment amount") + " · " + e.currency}
                  value={p.amount}
                  currency={e.currency}
                  set={(amount) => {
                    const [l] = p.links;
                    const sync =
                      p.links.length === 1 &&
                      l.amount === p.amount &&
                      rows.get(l.bankId)?.currencyCode === e.currency;
                    update(p, {
                      amount,
                      links: sync
                        ? [{ ...l, amount, bankAmount: amount }]
                        : p.links,
                    });
                  }}
                />
              </div>
              <AllocationError issue={paymentIssues.get(p.id)} />
              {p.links.map((l) => {
                const row = rows.get(l.bankId)!;
                const same = row.currencyCode === e.currency;
                const edit = (changes: Partial<typeof l>) =>
                  update(p, {
                    links: p.links.map((x) =>
                      x.id === l.id ? { ...l, ...changes } : x,
                    ),
                  });
                return (
                  <div className="finance-linked" key={l.id}>
                    <strong>
                      {row.description} · {formatDay(row.date)} · {row.account}{" "}
                      · {formatRate(row.amountMinor, row.currencyCode)}
                    </strong>
                    <div className="finance-grid">
                      <Money
                        label={t("Allocated") + " · " + e.currency}
                        currency={e.currency}
                        value={l.amount}
                        set={(amount) =>
                          edit({
                            amount,
                            ...(same ? { bankAmount: amount } : {}),
                          })
                        }
                      />
                      {!same && (
                        <>
                          <Money
                            label={t("Bank amount") + " · " + row.currencyCode}
                            currency={row.currencyCode}
                            value={l.bankAmount}
                            set={(bankAmount) => edit({ bankAmount })}
                          />
                          <label>
                            {t("Exchange rate")} · {row.currencyCode}/
                            {e.currency}
                            <input
                              required
                              value={l.rate}
                              onChange={(ev) =>
                                edit({
                                  rate: ev.target.value.replace(",", "."),
                                })
                              }
                            />
                          </label>
                        </>
                      )}
                      <button
                        type="button"
                        className="button secondary small"
                        onClick={() => unlink(l.id)}
                      >
                        {t("Unlink")}
                      </button>
                    </div>
                    {unlinking === l.id && (
                      <PaymentChoice
                        payment={p}
                        match={l}
                        row={row}
                        onlyPayment={payments.length === 1}
                        remaining={remaining}
                        wasShared={allocations.sharedPayments.has(p.id)}
                        onCancel={() => unlink(undefined)}
                        onApply={(method) => {
                          unlink(undefined);
                          link(null);
                          if (method === null) {
                            set(payments.filter((x) => x.id !== p.id));
                          } else {
                            update(p, {
                              method,
                              links: p.links.filter((x) => x.id !== l.id),
                            });
                          }
                        }}
                      />
                    )}
                    <AllocationError issue={linkIssues.get(l.id)} />
                  </div>
                );
              })}
              {(rest > 0 || !p.links.length) && !fee && (
                <div className="finance-actions">
                  {p.method === "bank" && rest > 0 && (
                    <button
                      type="button"
                      className="button secondary small"
                      onClick={() => link(p.id)}
                    >
                      {t("Link bank transaction")} · {m(rest)}
                    </button>
                  )}
                  {!p.links.length && (
                    allocations.sharedPayments.has(p.id) ? (
                      <small>{t("Save the expense before removing this previously shared payment.")}</small>
                    ) : (
                      <button
                        type="button"
                        className="button small secondary"
                        onClick={() => {
                          set(payments.filter((x) => x !== p));
                          link(null);
                        }}
                      >
                        {t("Remove payment")}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          );
        })}
        {!fee && remaining > 0 && (
          <div className="finance-actions">
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                set([...payments, makePayment(e, remaining)]);
                link(null);
              }}
            >
              {t("Add payment")}
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => link("new")}
            >
              {t("Pay from bank transaction")}
            </button>
          </div>
        )}
        {linking && (
          <div className="finance-item">
            <strong>
              {t(
                active
                  ? "Link to recorded payment"
                  : "Create payment from transaction",
              )}
            </strong>
            <input
              type="search"
              aria-label={t("Search transactions")}
              placeholder={t("Search transactions")}
              value={search}
              onChange={(ev) => query(ev.target.value)}
            />
            <div className="finance-picker">
              {!available.length && t("No matches found")}
              {available.slice(0, 40).map((r) => (
                <button
                  type="button"
                  className="button secondary"
                  key={r.id}
                  onClick={() => {
                    const p =
                      active ??
                      makePayment(
                        e,
                        e.currency === r.currencyCode
                          ? Math.min(balance(r), remaining)
                          : remaining,
                        r.date,
                      );
                    const next = attach(p, r, balance(r));
                    if (active) update(active, next);
                    else set([...payments, next]);
                    link(null);
                    query("");
                  }}
                >
                  {r.description} · {formatDay(r.date)} ·{" "}
                  {formatRate(balance(r), r.currencyCode)}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="button secondary"
              onClick={() => link(null)}
            >
              {t("Cancel")}
            </button>
          </div>
        )}
      </div>
    </details>
  );
  return (
    <div className="payment-section">
      <TermHelp term="payment" />
      {editor}
    </div>
  );
}
