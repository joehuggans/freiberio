/**
 * @file Suggest existing bills for one debit and offer the full manual picker.
 * Selecting a candidate only opens an expense draft in bank-tax.tsx.
 */

"use client";

import { type BillShare } from "@/lib/bill-pairs";
import { useState, useMemo } from "react";
import { matchReasons, evidence, type Draft } from "@/lib/ledger";
import { type BankTransaction } from "@/lib/bank";
import { useLanguage } from "./language-provider";
import { rankExpenseMatches } from "@/lib/expense-links";

/**
 * The manual picker and new-expense reminder share eligibility, order and payment
 * choices. A reminder needs at least an amount match, a reference, or both date and
 * supplier. None of these selects a payment.
 */
export function ExpenseMatches({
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
    () => rankExpenseMatches(existing, row, compact),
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
