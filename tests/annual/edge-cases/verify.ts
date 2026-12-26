/**
 * @file Reconcile posted records and tax figures against the independent journal
 * after each edge action. Include cumulative comparisons for corrections affecting
 * earlier months.
 */

import assert from "node:assert/strict";
import { assetSchedule, impact } from "../../../src/lib/accounting";
import { bankBalances, draftOf, invoiceBalances, progress } from "../../../src/lib/ledger";
import { finance } from "../../../src/lib/ledger-validation";
import { profileOn } from "../../../src/lib/profile-history";
import { taxOverview, type TaxFields } from "../../../src/lib/tax-overview";
import { rulesForYear } from "../../../src/lib/tax-rules";
import type { WorkspaceBackup } from "../../../src/lib/workspace-backup";
import { yearChecks } from "../checks";
import { sources } from "../expected-sources";
import { checkResults, type AnnualCase } from "../scenario";
import type { Outcome } from "./stages";

/**
 * After a correction, reconcile the cumulative fields against the revised journal.
 * The final close includes any adjacent-year rent assigned to this reporting year.
 */
function checkCumulative(year: number, fields: TaxFields, journal: ReturnType<typeof sources>["EÜR"]) {
  for (let month = 1; month <= 12; month++) {
    const through = year + "-" + String(month).padStart(2, "0");
    const sum = (rows: { date: string; amount: number }[]) => rows.reduce((total, row) =>
      month === 12 || row.date.slice(0, 7) <= through ? total + row.amount : total, 0);
    for (const field of fields)
      assert.equal(sum(field.contributions), sum(journal[field.field]), through + " cumulative EÜR Kz " + field.field);
  }
}

/**
 * Read only the independent journal. Never infer expectations from the ledger or tax
 * preview.
 */
export function adjustedChecks(item: AnnualCase, change: Outcome) {
  const expected = structuredClone(item.expected);
  const revised = new Set<string>();
  for (const payment of change.revisedPayments) {
    assert.ok(!revised.has(payment.source), "Duplicate revised payment " + payment.source);
    revised.add(payment.source);
    const matches = expected.months.flatMap((m) => m.invoices.flatMap((b) => b.payments))
      .filter((p) => p.source === payment.source);
    assert.equal(matches.length, 1, payment.source);
    const [original] = matches;
    assert.equal(original.net + original.vat, payment.net + payment.vat, payment.source);
    assert.deepEqual(payment.shares?.map((s) => s.rate), original.shares?.map((s) => s.rate), payment.source);
    assert.ok(!change.exclude.includes(payment.source), payment.source);
    Object.assign(original, payment);
  }
  if (revised.size) checkResults(expected);
  const journal = sources({ ...item, expected });
  // The baseline can share one source list across forms. Copy each list before
  // changing it so, for example, late input VAT cannot also move the EÜR payment.
  const excluded = new Set(change.exclude);
  const found = new Set<string>();
  for (const form of Object.values(journal)) {
    for (const [key, entries] of Object.entries(form)) {
      form[Number(key)] = entries.filter(({ source }) => {
        if (!excluded.has(source)) return true;
        found.add(source);
        return false;
      });
    }
  }
  assert.deepEqual(found, excluded, "Unknown excluded source");
  for (const { source, date, income, advance, annual } of change.postings) {
    for (const [form, fields] of [[journal["EÜR"], income], [journal.UStVA, advance],
      [journal["USt 2 A"], annual]] as const) {
      for (const [key, amount] of Object.entries(fields ?? {}))
        (form[Number(key)] ??= []).push({ source, date, amount });
    }
  }
  expected.income.fields = {};
  for (const [key, entries] of Object.entries(journal["EÜR"]))
    if (entries.length) expected.income.fields[key] = entries.reduce((sum, e) => sum + e.amount, 0);
  if (change.income) expected.income.totals = change.income;
  for (const [key, values] of Object.entries(change.periods)) {
    assert.ok(expected.periods[key] || change.newFrequency, "Unknown period " + key);
    expected.periods[key] = values;
  }
  if (change.annual && !change.newFrequency) {
    const annual = expected.annual!;
    Object.assign(annual, change.annual);
    annual.balance = change.annual.totals.net - annual.declared;
    annual.usingPaymentsOnly.balance = change.annual.totals.net - annual.usingPaymentsOnly.declared;
  }
  return { checks: yearChecks({ ...item, expected }, journal), journal };
}

function checkBank(data: WorkspaceBackup, item: AnnualCase, change: Outcome) {
  const { purchases, taxPayments, transfers, months } = item.expected;
  const rows = new Map<string, { amount: number; date: string }>();
  for (const p of purchases) {
    const entry = item.scenario.activities.find((a) => a.action === "purchase" && a.reference === p.source);
    assert.ok(entry?.action === "purchase", p.source);
    rows.set(p.source, { date: p.date, amount: -entry.net - entry.vat });
  }
  for (const t of taxPayments) rows.set(t.source, { date: t.date, amount: t.refund ? t.amount : -t.amount });
  for (const t of transfers) rows.set(t.source, t);
  for (const bill of months.flatMap((m) => m.invoices)) for (const p of bill.payments) {
    const previous = rows.get(p.source)?.amount ?? 0;
    rows.set(p.source, { date: p.paid, amount: previous + (p.conversion?.creditEur ?? p.net + p.vat) });
  }
  for (const ref of change.absent) assert.ok(rows.delete(ref), ref);
  for (const row of change.rows) {
    assert.ok(!rows.has(row.reference), row.reference);
    rows.set(row.reference, row);
  }
  const used = bankBalances(data.ledger!);
  const open: Record<string, number> = {};
  const unidentified = [...change.unidentified];
  for (const row of data.transactions!) {
    if (!row.externalId) {
      // Preserve multiplicity across accounts even when two legitimate debits look identical.
      const index = unidentified.findIndex((r) => r.account === row.account && r.date === row.date &&
        r.amount === row.amountMinor && r.description === row.description && row.currencyCode === "EUR");
      assert.ok(index >= 0, "Unexpected transaction without an ID");
      unidentified.splice(index, 1);
      assert.equal(used.get(row.id) ?? 0, 0);
      continue;
    }
    const ref = row.externalId;
    assert.equal(rows.get(ref)?.date, row.date, ref);
    assert.equal(rows.get(ref)?.amount, row.amountMinor, ref);
    rows.delete(ref);
    const remaining = Math.abs(row.amountMinor) - (used.get(row.id) ?? 0);
    if (remaining) open[ref] = remaining;
  }
  assert.equal(unidentified.length, 0, "Missing transactions without IDs");
  assert.deepEqual([...rows.keys()], [], "Missing bank rows");
  assert.deepEqual(open, change.unallocated);
}

export function verify(data: WorkspaceBackup, item: AnnualCase, change: Outcome) {
  const books = finance(data);
  const { ledger } = books;
  const { year } = item.expected;
  const report = taxOverview(books, Object.keys(item.expected.periods)[0] ?? "", year);
  checkBank(data, item, change);
  const pending = report.pending.map((p) => {
    const name = p.kind === "bank" ? books.rows.find((r) => r.id === p.id)?.externalId :
      ledger.expenses.find((e) => e.id === p.id)?.reference;
    if (name && Object.hasOwn(change.pendingNextOnly, name)) assert.deepEqual(p.years, [year + 1], name);
    return [name, p.reasons];
  });
  assert.deepEqual(pending.sort(), Object.entries({ ...change.pending, ...change.pendingNextOnly }).map(([ref, reason]) => [ref, [reason]]).sort());
  assert.deepEqual(report.toClassify.map((r) => r.externalId).sort(),
    [...Object.keys(change.unallocated), ...change.unidentified.map(() => "")].sort());
  const balances = invoiceBalances(ledger);
  const outstanding: Record<string, number> = {}, credits: Record<string, number> = {};
  for (const invoice of books.invoices) {
    const balance = balances.balance(invoice.id, invoice.total);
    if (balance.outstanding) outstanding[invoice.number] = balance.outstanding;
    if (balance.cancelled) credits[invoice.number] = balance.credit;
  }
  assert.deepEqual(outstanding, change.outstanding);
  assert.deepEqual(credits, change.credits);
  const small = new Set(item.expected.months.flatMap((m) =>
    m.invoices.filter((bill) => bill.vatReason === "SMALL_BUSINESS").map((bill) => bill.invoice)));
  const vatChecks = Object.keys(change.outstanding).filter((number) => !small.has(number));
  assert.equal(report.invoiceChecks, vatChecks.length);
  for (const entry of change.settlements) {
    const bank = books.rows.find((row) => row.externalId === entry.source);
    const invoice = books.invoices.find((bill) => bill.number === entry.invoice);
    assert.ok(bank && invoice, entry.source);
    assert.equal(!!invoice.external, entry.external, entry.invoice);
    const matches = ledger.matches.filter((link) => link.bankId === bank.id);
    const allocation = ledger.allocations.find((a) => a.target === invoice.id &&
      matches.some((m) => m.paymentId === a.paymentId));
    assert.equal(allocation?.amount, entry.amount, entry.source);
    const payment = ledger.payments.find((p) => p.id === allocation?.paymentId);
    const conversion = ledger.conversions.find((c) => c.paymentId === allocation?.paymentId);
    assert.equal(payment?.date, entry.paid, entry.source);
    assert.equal(conversion?.vatDate, entry.vatDate, entry.source);
    if (entry.bankRate) {
      assert.equal(payment?.currency, "GBP");
      assert.equal(conversion?.rate, entry.bankRate);
      assert.equal(conversion?.date, bank.date);
    }
    assert.equal(conversion?.confirmed, !Object.hasOwn(change.pending, entry.source), entry.source);
  }
  const bills = new Set(Object.keys(change.bills));
  for (const expense of ledger.expenses) {
    const { payments } = draftOf(ledger, expense);
    const status = progress(payments, expense.total);
    const expected = change.bills[expense.reference];
    assert.equal(status.remaining, expected?.remaining ?? 0, expense.reference);
    assert.equal(status.open, 0, expense.reference);
    if (!expected) continue;
    assert.ok(bills.delete(expense.reference), expense.reference);
    assert.equal(expense.items[0].business, expected.businessPercent * 100);
    assert.equal(expense.received, expected.received);
    assert.equal(expense.vatDate, expected.received);
    assert.equal(expense.documents.length, Number(expected.attached));
    assert.equal(expense.confirmed, !Object.hasOwn(change.pending, expense.reference));
    const debits = payments.map((payment) => {
      assert.equal(payment.links.length, 1);
      const bank = books.rows.find((r) => r.id === payment.links[0].bankId)!;
      assert.equal(payment.date, bank.date);
      assert.equal(payment.amount, -bank.amountMinor);
      return bank.externalId;
    });
    assert.deepEqual(debits.sort(), [...expected.debits].sort(), expense.reference);
  }
  assert.equal(bills.size, 0, "Missing expected bills");
  for (const { date, status, frequency } of change.settings) {
    const profile = profileOn(data.businessProfile!, date);
    assert.equal(profile.vatStatus, status, date);
    assert.equal(profile.vatFrequency, frequency, date);
  }
  for (const { date, street } of change.addresses)
    assert.equal(profileOn(data.businessProfile!, date).addressLine1, street);
  if (change.asset) {
    const { reference, date, cost, schedule } = change.asset;
    const expense = ledger.expenses.find((e) => e.reference === reference)!;
    const [asset] = draftOf(ledger, expense).assets;
    const line = expense.items.find((i) => i.id === asset.itemId)!;
    const actualCost = impact(line, expense.status).cost;
    assert.equal(asset.date, date);
    assert.equal(actualCost, cost);
    assert.deepEqual(assetSchedule(asset, actualCost), schedule);
  }
  const incomplete = vatChecks.length > 0 || change.unidentified.length > 0 || [change.pending, change.credits, change.unallocated]
    .some((set) => Object.keys(set).length > 0);
  const { checks, journal } = adjustedChecks(item, change);
  checks.checkYear(data, incomplete, change.newFrequency && {
    frequency: change.newFrequency, annual: change.annual,
  });
  checkCumulative(year, report.income.fields, journal["EÜR"]);
  if (!rulesForYear(year + 1)) {
    const next = taxOverview(books, "Q1", year + 1);
    assert.equal(next.period, null);
    assert.equal(next.annual, null);
    assert.equal(next.income.totals, null);
    assert.deepEqual(next.income.fields, []);
    assert.ok(next.incomplete);
  }
}
