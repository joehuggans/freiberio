/**
 * @file Reconstruct the parts of a bank debit from ledger links. The bank list,
 * classification drawer and expense preview must agree about remaining amounts.
 */

"use client";

import { useMemo, type ReactNode } from "react";
import type { BankTransaction } from "@/lib/bank";
import { currentConfirmation } from "@/lib/accounting";
import { expenseCategories } from "@/lib/expense-categories";
import {
  indexLedger,
  type Draft,
  type Finance,
  type expenseAllocations,
  type Ledger,
  type Expense,
  type BankMatch,
  type Classification,
} from "@/lib/ledger";
import { useLanguage } from "./language-provider";

export type ExpenseLink = {
  expense: Expense;
  match: BankMatch;
  categories: string[];
  confirmed: boolean;
};

/**
 * Show the original statement evidence for the entire booking even when the editor is
 * allocating only the remaining share.
 */
export function BankFacts({ row }: { row: BankTransaction }) {
  const { t, formatRate } = useLanguage();
  return (
    <div className="bank-facts">
      <strong>{row.description}</strong>
      {row.counterparty && row.counterparty !== row.description && (
        <span>
          {t("Counterparty")} · {row.counterparty}
        </span>
      )}
      <span>
        {t("Bank account")} · {row.account}
      </span>
      {row.externalId && (
        <span>
          {t("Transaction ID")} · {row.externalId}
        </span>
      )}
      {row.reference && (
        <span>
          {t("Payment reference")} · {row.reference}
        </span>
      )}
      {row.original && (
        <span>
          {t("Original amount")} ·{" "}
          {formatRate(row.original.amount, row.original.currency)}
        </span>
      )}
      {row.rate && (
        <span>
          {t("Exchange rate")} · {row.rate}
        </span>
      )}
      {!!row.fee?.amount && (
        <span>
          {t("Fee")} · {formatRate(row.fee.amount, row.fee.currency)}
        </span>
      )}
    </div>
  );
}

/** The table and every drawer use the same allocation identities and tax status. */
export function allocationIndex(
  b: Ledger,
  t: ReturnType<typeof useLanguage>["t"],
) {
  const index = indexLedger(b);
  const expenses = new Map(b.expenses.map((e) => [e.id, e]));
  const confirmed = new Set(
    b.expenses
      .filter((e) => currentConfirmation(index.draft(e)))
      .map((e) => e.id),
  );
  const linksByRow = new Map<string, ExpenseLink[]>();
  for (const match of b.matches) {
    const target = index.targets.get(match.paymentId);
    if (target?.kind !== "expense") continue;
    const expense = expenses.get(target.target)!;
    const categories = [
      ...new Set(
        expense.items.map((i) => t(expenseCategories[i.category].label)),
      ),
    ];
    const list = linksByRow.get(match.bankId) ?? [];
    list.push({
      expense,
      match,
      categories,
      confirmed: confirmed.has(expense.id),
    });
    linksByRow.set(match.bankId, list);
  }
  return { index, expenses, confirmed, linksByRow };
}

/**
 * Display where the bank amount went, including personal shares and money still
 * available for classification.
 */
export function SplitSummary({
  row,
  links,
  personal,
  remaining,
  edit,
  unlink,
  personalActions,
  children,
  active,
}: {
  row: BankTransaction;
  links: ExpenseLink[];
  personal?: Classification;
  remaining: number | null;
  edit?: (e: Expense) => void;
  unlink?: (id: string) => void;
  personalActions?: ReactNode;
  children?: ReactNode;
  active?: string;
}) {
  const { t, dateLocale, formatCurrency } = useLanguage();
  const money = (n: number) => formatCurrency(n, row.currencyCode);
  const day = new Date(row.date).toLocaleDateString(dateLocale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <section
      className={active ? "split-summary expense-split" : "split-summary"}
      aria-label={t("Payment split")}
    >
      {active ? (
        <details>
          <summary title={t("Transaction details")}>
            <strong>{money(row.amountMinor)}</strong>
            {row.counterparty || row.description} · {day}
          </summary>
          <BankFacts row={row} />
        </details>
      ) : (
        <div className="split-heading">
          <strong>{row.counterparty || row.description}</strong>
          <strong>{money(row.amountMinor)}</strong>
          <span>{day}</span>
          <details>
            <summary>{t("Transaction details")}</summary>
            <BankFacts row={row} />
          </details>
        </div>
      )}
      {links.map(({ match, expense, categories, confirmed }) => (
        <div
          className="split-share"
          key={match.id}
          aria-current={expense.id === active ? "true" : undefined}
        >
          <strong>
            {[categories.join(" · "), expense.reference || expense.supplier]
              .filter(Boolean)
              .join(" · ")}
          </strong>
          <strong>{money(match.bankAmount)}</strong>
          <span>
            {expense.id === active && t("Editing") + " · "}
            {t(confirmed ? "Confirmed" : "Awaiting tax review")}
          </span>
          {edit && unlink && (
            <div className="split-controls">
              <button
                type="button"
                className="expense-link"
                onClick={() => edit(expense)}
              >
                {t("Edit expense")}
              </button>
              <button
                type="button"
                className="expense-link"
                onClick={() => unlink(match.id)}
              >
                {t("Unlink")}
              </button>
            </div>
          )}
        </div>
      ))}
      {personal && (
        <div className="split-share split-personal">
          <strong>{t("Personal")}</strong>
          {!children && <strong>{money(personal.amount)}</strong>}
          <span>
            {t(personal.confirmed ? "Confirmed" : "Awaiting tax review")}
          </span>
          {children}
          {personalActions && (
            <div className="split-controls">{personalActions}</div>
          )}
        </div>
      )}
      {remaining !== null && remaining >= 0 && (
        <div role="status" className="split-balance">
          <strong>{t("Left to classify")}</strong>
          <strong>{money(remaining)}</strong>
          {!active && (
            <span>
              {remaining === 0
                ? t("Fully allocated")
                : t("{amount} will stay unclassified.", {
                    amount: money(remaining),
                  })}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Replace this bill's saved shares with its draft links. An unpaid bill and an
 * unallocated debit are different balances, even when the amounts coincide.
 */
export function ExpenseSplits({
  data,
  draft,
  allocations,
  confirmed,
}: {
  data: Finance;
  draft: Draft;
  allocations: ReturnType<typeof expenseAllocations>;
  confirmed: boolean;
}) {
  const { t } = useLanguage();
  const { expense } = draft;
  const { linksByRow } = useMemo(
    () => allocationIndex(data.ledger, t),
    [data.ledger, t],
  );
  const categories = [
    ...new Set(
      expense.items.map((i) => t(expenseCategories[i.category].label)),
    ),
  ];
  return Array.from(allocations.allocated.keys()).map((id) => {
    const row = allocations.rows.get(id);
    if (!row) return null;
    const personal = data.ledger.classifications.find(
      (c) => c.bankId === id && c.kind === "personal",
    );
    const others = (linksByRow.get(id) ?? []).filter(
      (l) => l.expense.id !== expense.id,
    );
    const remaining = allocations.balance(row);
    if (!others.length && !personal && remaining === 0) return null;
    const current = draft.payments.flatMap((p) =>
      p.links
        .filter((m) => m.bankId === id)
        .map((match) => ({ match, expense, categories, confirmed })),
    );
    return (
      <SplitSummary
        key={id}
        row={row}
        links={[...current, ...others]}
        personal={personal}
        remaining={remaining}
        active={expense.id}
      />
    );
  });
}
