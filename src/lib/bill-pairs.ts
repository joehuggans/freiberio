/**
 * @file Suggest a two-bill explanation for one bank debit in the reconciliation UI.
 * The suggestion has no effect until vault/bank-expenses.ts processes the user's
 * choice.
 */

import type { BankTransaction } from "./bank";
import { progress, type Draft } from "./ledger";

/**
 * Amount in minor units assigned to one bill. A null paymentId means the share needs
 * a new payment.
 */
export type BillShare = {
  expenseId: string;
  paymentId: string | null;
  amount: number;
};

const normal = (s: string) => s.toLowerCase().trim().replace(/\s+/gu, " ");

/**
 * A suggestion must explain the entire remaining debit. Keep ambiguous pairs
 * separate, and leave competing payment choices to the manual picker.
 */
export function billPairs(drafts: Draft[], row: BankTransaction) {
  const text = normal(
    [row.counterparty, row.description, row.reference].join(" "),
  );
  const total = -row.amountMinor;
  if (total <= 0 || row.original || row.fee?.amount) return [];
  const pairs: [BillShare, BillShare][] = [];
  const buckets = new Map<string, BillShare[]>();
  for (const { expense: e, payments } of drafts) {
    const supplier = normal(e.supplier),
      ref = normal(e.reference);
    const age = (Date.parse(row.date) - Date.parse(e.date)) / 86400000;
    if (
      !supplier ||
      !ref ||
      !text.includes(supplier) ||
      e.currency !== row.currencyCode ||
      age < 0 ||
      age > 90
    )
      continue;
    const token = ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (
      !new RegExp(
        "(?<![\\p{L}\\p{N}])" + token + "(?![\\p{L}\\p{N}])",
        "u",
      ).test(text)
    )
      continue;
    const open = payments.filter(
      (p) =>
        p.method === "bank" &&
        !p.links.some((l) => l.bankId === row.id) &&
        p.amount > p.links.reduce((s, l) => s + l.amount, 0),
    );
    if (open.length > 1) continue;
    const p = open[0];
    if (p && Math.abs(Date.parse(row.date) - Date.parse(p.date)) > 7 * 86400000)
      continue;
    const amount = p
      ? p.amount - p.links.reduce((s, l) => s + l.amount, 0)
      : progress(payments, e.total).remaining;
    if (amount <= 0 || amount >= total) continue;
    const share = { expenseId: e.id, amount, paymentId: p?.id ?? null };
    const key = (value: number) => JSON.stringify([supplier, value]);
    for (const other of buckets.get(key(total - amount)) ?? []) {
      pairs.push([other, share]);
      if (pairs.length === 50) return pairs;
    }
    const list = buckets.get(key(amount)) ?? [];
    list.push(share);
    buckets.set(key(amount), list);
  }
  return pairs;
}
