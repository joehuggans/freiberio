/**
 * @file Build proposed payments and links for expense drafts. New records get
 * local IDs. The vault independently checks both balances at save time.
 */

import { statementParty, type BankTransaction } from "./bank";
import {
  newExpense,
  progress,
  matchScore,
  type Draft,
  type Expense,
  type ExpensePayment,
} from "./ledger";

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

/**
 * Seed a bill from the available debit. Only an untouched row can supply the
 * original foreign amount for the whole purchase.
 */
export function expenseFromDebit(
  row: BankTransaction,
  remaining: number,
  rowStatus: Expense["status"],
): Draft {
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

/**
 * Propose a link to an existing payment or append a new payment to the draft. Cap a
 * same-currency payment at the smaller of the bill and bank balances.
 */
export function proposeExpenseLink(
  d: Draft,
  row: BankTransaction,
  remaining: number,
  paymentId?: string,
): Draft {
  const e = d.expense;
  if (paymentId) {
    return {
      ...d,
      payments: d.payments.map((p) =>
        p.id === paymentId ? attach(p, row, remaining) : p,
      ),
    };
  }
  const outstanding = progress(d.payments, e.total).remaining;
  const p = makePayment(
    e,
    e.currency === row.currencyCode
      ? Math.min(outstanding, remaining)
      : outstanding,
    row.date,
  );
  return { ...d, payments: [...d.payments, attach(p, row, remaining)] };
}

/**
 * Include unpaid bills and payments still missing bank evidence. The compact
 * reminder has a score threshold. The manual picker offers every eligible bill.
 */
export function rankExpenseMatches(
  existing: Draft[],
  row: BankTransaction,
  compact: boolean,
) {
  return existing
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
    .sort((a, b) => b.score - a.score);
}
