/**
 * @file Summaries and undo checks for saved statement batches. vault/bank-imports.ts
 * owns the mutation. The receipt keeps row IDs so undo still works after reopening
 * the vault.
 */

import { z } from "zod";
import { bankTotals, type StatementRow, type BankTransaction } from "./bank";
import { currencyCodes } from "./billing";
import type { Ledger } from "./ledger";

const count = z.int().min(0).max(10000);
const code = z.enum(currencyCodes);
export const importReceiptSchema = z.strictObject({
  id: z.uuid(),
  at: z.iso.datetime(),
  undoneAt: z.iso.datetime().optional(),
  filename: z.string().min(1).max(500),
  accountId: z.uuid(),
  first: z.iso.date(),
  last: z.iso.date(),
  currencies: z.array(code).min(1).max(currencyCodes.length),
  totals: z
    .array(
      z.strictObject({
        currencyCode: code,
        incoming: z.int().nonnegative(),
        outgoing: z.int().nonnegative(),
      }),
    )
    .min(1)
    .max(currencyCodes.length),
  skipped: count,
  disputed: count,
  excluded: count,
  rowIds: z.array(z.uuid()).min(1).max(10000),
});

export type ImportReceipt = z.infer<typeof importReceiptSchema>;

/**
 * Use the full nonempty statement for dates and currencies. Only newly added rows
 * contribute to totals, even on a partial reimport.
 */
export function summarizeImport(rows: StatementRow[], added: StatementRow[]) {
  let first = rows[0].date,
    last = first;
  for (const { date } of rows) {
    if (date < first) first = date;
    if (date > last) last = date;
  }
  return {
    first,
    last,
    currencies: [...new Set(rows.map((r) => r.currencyCode))].sort(),
    totals: bankTotals(added),
  };
}

/**
 * Find surviving rows and links that would be orphaned by undo. Callers must also
 * check that the batch exists and has not already been undone.
 */
export function previewUndo(
  receipt: ImportReceipt,
  transactions: BankTransaction[],
  ledger: Ledger,
) {
  const ids = new Set(receipt.rowIds);
  const rows = transactions.filter((row) => ids.has(row.id));
  const matches = new Set(ledger.matches.map((m) => m.bankId));
  const classified = new Set(ledger.classifications.map((c) => c.bankId));
  return {
    rows,
    matches,
    classified,
    blocked: rows.some((r) => matches.has(r.id) || classified.has(r.id)),
  };
}
