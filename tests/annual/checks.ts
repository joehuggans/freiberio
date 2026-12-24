import assert from "node:assert/strict";
import { bankBalances, draftOf, invoiceBalances, progress } from "../../src/lib/ledger";
import type { TaxFields } from "../../src/lib/tax-overview";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";
import type { Scenario } from "./scenario";

type Contribution = { source: string; date: string; amount: number };
type Sources = Record<number, Contribution[]>;

export function compareFields(
  label: string,
  actual: TaxFields,
  expected: Record<number, number>,
) {
  const values = new Map(actual.map((f) => [f.field, f.amount]));
  for (const [field, amount] of Object.entries(expected)) {
    const got = values.get(Number(field));
    assert.equal(got, amount, label + " Kz " + field + " expected " + amount +
      (got === undefined ? " cents, missing" : ", actual " + got + ", difference " + (got - amount) + " cents"));
  }
  assert.deepEqual(actual.map((f) => String(f.field)).sort(), Object.keys(expected).sort(),
    label + " unexpected or duplicate fields");
}

// Resolve random IDs locally. Failures contain stable fictional references only.
export function compareSources(
  label: string, data: WorkspaceBackup, fields: TaxFields, sources: Sources,
  include: (date: string) => boolean = () => true,
) {
  const names = new Map<string, string>();
  for (const row of data.transactions ?? []) if (row.externalId) names.set("bank" + row.id, row.externalId);
  for (const expense of data.ledger!.expenses) names.set("expense" + expense.id, expense.reference);
  const sort = (a: Contribution, b: Contribution) =>
    a.source.localeCompare(b.source) || a.date.localeCompare(b.date) || a.amount - b.amount;
  for (const field of fields) {
    // A single bank payment can contribute once per invoice line. Compare it
    // to the journal transfer without combining different dates or reversals.
    const actual: Contribution[] = [];
    for (const { kind, id, date, amount } of field.contributions) {
      const source = names.get(kind + id);
      assert.ok(source, label + " Kz " + field.field + " unknown source");
      const transfer = kind === "bank" && actual.find((c) =>
        c.source === source && c.date === date && Math.sign(c.amount) === Math.sign(amount));
      if (transfer) transfer.amount += amount;
      else actual.push({ source, date, amount });
    }
    assert.ok(sources[field.field], label + " Kz " + field.field + " missing expected sources");
    assert.deepEqual(actual.sort(sort), sources[field.field].filter((c) => include(c.date)).sort(sort),
      label + " Kz " + field.field + " sources, dates and amounts");
  }
}

// Compare the saved facts to the calendar. Tax amounts are checked separately
// against the independent journal, even when two categories use the same field.
export function checkPurchases(data: WorkspaceBackup, calendar: Scenario, month = 12) {
  const ledger = data.ledger!;
  const until = Date.UTC(calendar.year, month, 1);
  let documents = 0;
  for (const step of calendar.activities) {
    if (step.at >= until) break;
    if (step.action !== "purchase") continue;
    const { reference, category, vatTreatment, receipt, supplier, description, asset } = step;
    const expense = ledger.expenses.find((e) => e.reference === reference);
    assert.ok(expense, "Missing purchase " + reference);
    assert.equal(expense.supplier, supplier, reference);
    assert.equal(expense.items[0].category, category, reference);
    assert.equal(expense.items[0].vat, vatTreatment, reference);
    assert.equal(expense.documents.length, Number(receipt), reference);
    if (receipt) documents++;
    const row = data.transactions!.find((r) => r.externalId === reference);
    assert.equal(row?.description, description ?? supplier, reference);
    const saved = ledger.assets.find((a) => a.itemId === expense.items[0].id);
    assert.equal(saved?.name, asset?.name, reference);
  }
  assert.equal(ledger.documents.length, documents);
}

export function checkSettled(data: WorkspaceBackup, revision: string) {
  const ledger = data.ledger!;
  const used = bankBalances(ledger);
  const invoices = invoiceBalances(ledger);
  for (const row of data.transactions!) {
    assert.equal(used.get(row.id), Math.abs(row.amountMinor), "Unallocated " + row.externalId);
  }
  for (const invoice of data.invoices) {
    assert.ok(invoice.issued);
    assert.ok(invoices.balance(invoice.id, invoice.totalMinor!).paid, invoice.issued.number);
  }
  for (const expense of ledger.expenses) {
    const status = progress(draftOf(ledger, expense).payments, expense.total);
    assert.equal(status.remaining, 0, expense.reference);
    assert.equal(status.open, 0, expense.reference);
  }
  for (const item of [...ledger.expenses, ...ledger.conversions, ...ledger.classifications]) {
    assert.ok(item.confirmed, "Unconfirmed record");
    assert.equal(item.rule, revision);
  }
}
