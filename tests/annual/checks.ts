/**
 * @file Compare the replayed workspace to independently authored calendar and journal
 * data. Check individual contributions as well as totals so offsetting errors remain
 * visible.
 */

import assert from "node:assert/strict";
import { bankBalances, draftOf, invoiceBalances, progress, type Ledger } from "../../src/lib/ledger";
import { finance } from "../../src/lib/ledger-validation";
import { annualBalance, taxOverview, type TaxFields } from "../../src/lib/tax-overview";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";
import type { AnnualCase, Expected, ExpectedPayment, Scenario } from "./scenario";
import { periodsFor } from "./calendar";
import { sources } from "./expected-sources";

type Contribution = { source: string; date: string; amount: number };
type Sources = Record<number, Contribution[]>;

/** Compare the reported form fields with the expected journal values. */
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

/** Resolve random IDs locally. Failures contain stable fictional references only. */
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
    const expected: Contribution[] = [];
    for (const entry of sources[field.field].filter((c) => include(c.date))) {
      const prior = expected.find((c) => c.source === entry.source && c.date === entry.date &&
        Math.sign(c.amount) === Math.sign(entry.amount));
      if (prior) prior.amount += entry.amount;
      else expected.push({ ...entry });
    }
    assert.deepEqual(actual.sort(sort), expected.sort(sort),
      label + " Kz " + field.field + " sources, dates and amounts");
  }
  for (const [field, entries] of Object.entries(sources)) {
    if (entries.some((c) => include(c.date)))
      assert.ok(fields.some((f) => f.field === Number(field)), label + " missing sources for Kz " + field);
  }
}

/**
 * Compare the saved facts to the calendar. Tax amounts are checked separately against
 * the independent journal, even when two categories use the same field.
 */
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
    assert.equal(expense.items[0].business, Math.round(step.businessPercent * 100), reference);
    assert.equal(expense.items[0].rentPeriod, step.rentPeriod, reference);
    assert.equal(expense.items[0].rentDueDate, step.rentDueDate, reference);
    assert.equal(expense.documents.length, Number(receipt), reference);
    if (receipt) documents++;
    const row = data.transactions!.find((r) => r.externalId === reference);
    assert.ok(row, reference);
    assert.equal(row.account, step.account ?? calendar.business.bankAccount, reference);
    assert.equal(row.amountMinor, -(step.net + step.vat), reference);
    assert.equal(row.description, description ?? supplier, reference);
    const saved = ledger.assets.find((a) => a.itemId === expense.items[0].id);
    assert.equal(saved?.name, asset?.name, reference);
    assert.equal(saved?.method, asset?.method, reference);
    assert.equal(saved?.years, asset?.years, reference);
  }
  assert.equal(ledger.documents.length, documents);
}

/**
 * Check invoice balances and review state against the expected rule revision,
 * allowing explicitly outstanding balances.
 */
export function checkSettled(data: WorkspaceBackup, revision: string, outstanding = new Map<string, number>()) {
  const ledger = data.ledger!;
  const used = bankBalances(ledger);
  const invoices = invoiceBalances(ledger);
  for (const row of data.transactions!) {
    assert.equal(used.get(row.id), Math.abs(row.amountMinor), "Unallocated " + row.externalId);
  }
  for (const invoice of data.invoices) {
    assert.ok(invoice.issued);
    const balance = invoices.balance(invoice.id, invoice.totalMinor!);
    assert.equal(balance.outstanding, outstanding.get(invoice.issued.number) ?? 0, invoice.issued.number);
    assert.equal(balance.paid, !outstanding.has(invoice.issued.number), invoice.issued.number);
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

function checkSterlingReceipt(ledger: Ledger, paymentId: string, number: string, p: ExpectedPayment) {
  assert.ok(p.conversion);
  const { feeGbp, creditEur, feeEur, incomeEur } = p.conversion;
  assert.equal(incomeEur - feeEur, creditEur, p.source + " gross less fee");
  const payment = ledger.payments.find((entry) => entry.id === paymentId)!;
  assert.equal(payment.currency, "GBP");
  assert.equal(payment.amount, p.net);
  const conversion = ledger.conversions.find((c) => c.paymentId === payment.id)!;
  assert.equal(payment.date, p.paid);
  assert.equal(conversion.date, p.paid);
  assert.equal(conversion.vatDate, p.vatDate);
  assert.equal(conversion.rateMethod, "calculated");
  assert.equal(conversion.feeCurrency, "GBP");
  assert.equal(conversion.fee, feeGbp, p.source);
  assert.equal(conversion.fxReviewed, true);
  const receiptRate = conversion.valuations.find((v) => v.purpose === "income");
  const taxRate = conversion.valuations.find((v) => v.purpose === "vat");
  assert.equal(receiptRate?.rate, conversion.rate);
  assert.equal(receiptRate?.direction, "eurPerUnit");
  assert.equal(taxRate?.direction, "unitsPerEur");
  assert.equal(taxRate?.date, p.vatDate);
  const fee = ledger.expenses.find((e) => e.id === conversion.feeExpense)!;
  assert.equal(fee.reference, number);
  assert.equal(fee.items[0].category, "conversion");
  assert.equal(fee.currency, "GBP");
  assert.equal(fee.total, feeGbp);
  assert.equal(fee.feeStatementKept, true);
  const feePayments = draftOf(ledger, fee).payments;
  assert.equal(feePayments.length, 1);
  assert.equal(feePayments[0].method, "conversion");
  assert.equal(feePayments[0].links.length, 0);
}

/**
 * Bind checks to one practice and journal. Reuse them at reporting checkpoints and
 * after restoring the workspace.
 */
export function yearChecks(item: AnnualCase, journal = sources(item)) {
  const { scenario, expected, reference } = item;
  const { profile, year, revision, months, income, annual } = expected;
  const label = [profile, year, revision].join(" ");
  const periods = periodsFor(scenario.business.vatFrequency);

  const billsWithShares = months.flatMap((m) => m.invoices).filter((bill) => bill.payments[0].shares);
  function checkLineShares(data: WorkspaceBackup, fields: TaxFields, month: number) {
    // The usual source comparison combines contributions from the same bank row.
    // Inspect each line first so opposite VAT cent errors cannot cancel out.
    for (const bill of billsWithShares) for (const p of bill.payments) {
      if (!p.shares || Number(p.paid.slice(5, 7)) > month ||
          !journal["EÜR"][reference.income.fees].some((e) => e.source === p.source)) continue;
      const row = data.transactions!.find((r) => r.externalId === p.source)!;
      for (const [field, key] of [[reference.income.fees, "net"], [reference.income.collected, "vat"]] as const) {
        const contributions = fields.find((f) => f.field === field)?.contributions
          .filter((c) => c.kind === "bank" && c.id === row.id);
        assert.deepEqual(contributions?.map((c) => [c.date, c.amount]), p.shares.map((s) => [p.paid, s[key]]),
          p.source + " " + key + " per invoice line");
      }
    }
  }

  function checkMonth(data: WorkspaceBackup, month: number, absent: string[] = []) {
    const ledger = data.ledger!;
    const throughMonth = (row: { date: string }) => Number(row.date.slice(5, 7)) <= month;
    const purchases = expected.purchases.filter(throughMonth);
    const taxes = expected.taxPayments.filter(throughMonth);
    const transfers = expected.transfers.filter(throughMonth);
    const bills = months.slice(0, month).flatMap((m) => m.invoices);
    const outstanding = new Map<string, number>();
    const rows = new Map(data.transactions!.map((r) => [r.externalId, r]));
    const credits = new Map<string, number>();
    let payments = 0;
    let conversionFees = 0;
    for (const bill of bills) {
      const invoice = data.invoices.find((i) => i.issued?.number === bill.invoice);
      assert.ok(invoice?.issued, bill.invoice);
      assert.equal(invoice.currencyCode, bill.currency, bill.invoice);
      assert.equal(invoice.issued.buyer.countryCode, bill.countryCode, bill.invoice);
      const lines = bill.payments[0].shares;
      if (lines) assert.equal(invoice.lines.length, lines.length, bill.invoice);
      assert.ok(invoice.lines.length > 0, bill.invoice);
      assert.equal(invoice.issued.notices.length, invoice.lines.length, bill.invoice);
      for (const [index, line] of invoice.lines.entries()) {
        assert.equal(line.vatReasonCode ?? undefined, bill.vatReason, bill.invoice);
        const rate = lines?.[index].rate ?? bill.payments[0].rate ?? reference.rates.standard;
        assert.equal(line.vatRateBasisPoints, rate * 100, bill.invoice);
        if (lines) {
          const shares = bill.payments.map((p) => p.shares![index]);
          assert.equal(line.amountMinor, shares.reduce((sum, s) => sum + s.net, 0), bill.invoice);
          assert.equal(line.vatAmountMinor, shares.reduce((sum, s) => sum + s.vat, 0), bill.invoice);
        }
        if (bill.vatReason) {
          const notice = { REVERSE_CHARGE_EU: "Steuerschuldnerschaft", OUTSIDE_GERMANY: "§ 3a", SMALL_BUSINESS: "§ 19" };
          assert.equal(line.vatAmountMinor, 0, bill.invoice);
          assert.ok(invoice.issued.notices[index].includes(notice[bill.vatReason]), bill.invoice);
        }
      }
      if (bill.vatReason === "REVERSE_CHARGE_EU") {
        const { seller, buyer } = invoice.issued;
        assert.equal(seller.vatId, scenario.business.vatId, bill.invoice);
        assert.equal(buyer.vatId, scenario.clients.find((c) => c.name === buyer.name)?.vatId, bill.invoice);
      }
      assert.equal(invoice.issued.seller.addressLine1, bill.sellerStreet ?? scenario.business.street, bill.invoice);
      assert.equal(invoice.issued.date, bill.issued);
      assert.equal(invoice.issued.from, bill.serviceFrom);
      assert.equal(invoice.issued.to, bill.serviceTo);
      if (bill.client) assert.equal(data.clients.find((c) => c.id === invoice.clientId)?.name, bill.client);
      const net = bill.payments.reduce((sum, p) => sum + p.net, 0);
      const vat = bill.payments.reduce((sum, p) => sum + p.vat, 0);
      assert.equal(invoice.subtotalMinor, net, bill.invoice);
      assert.equal(invoice.vatMinor, vat, bill.invoice);
      assert.equal(invoice.totalMinor, net + vat, bill.invoice);
      for (const p of bill.payments) {
        const gross = p.net + p.vat;
        const row = rows.get(p.source);
        if (absent.includes(p.source) || !throughMonth({ date: p.paid })) {
          assert.ok(!row, "Premature receipt " + p.source);
          outstanding.set(bill.invoice, (outstanding.get(bill.invoice) ?? 0) + gross);
          continue;
        }
        payments++;
        assert.ok(row, p.source);
        assert.equal(row.date, p.paid, label + " receipt date for " + p.source);
        assert.equal(row.currencyCode, "EUR", p.source);
        credits.set(p.source, (credits.get(p.source) ?? 0) + (p.conversion?.creditEur ?? gross));
        if (p.account) assert.equal(row.account, p.account, p.source);
        const allocation: Ledger["allocations"][number] | undefined = ledger.allocations.find((a) => a.target === invoice.id &&
          ledger.matches.some((m) => m.bankId === row.id && m.paymentId === a.paymentId));
        assert.ok(allocation, p.source + " must pay " + bill.invoice);
        assert.equal(allocation.amount, gross, p.source);
        assert.equal(ledger.payments.find((entry) => entry.id === allocation.paymentId)?.date, p.paid, p.source);
        assert.equal(ledger.conversions.find((c) => c.paymentId === allocation.paymentId)?.vatDate, p.vatDate, p.source);
        if (p.conversion) {
          conversionFees++;
          assert.ok(!row.fee && !row.original && !row.rate, p.source + " net credit only");
          checkSterlingReceipt(ledger, allocation.paymentId, bill.invoice, p);
        }
      }
    }
    for (const entry of taxes) {
      const row = rows.get(entry.source);
      assert.ok(row, entry.source);
      assert.equal(row.date, entry.date, entry.source);
      assert.equal(row.amountMinor, entry.refund ? entry.amount : -entry.amount, entry.source);
    }
    for (const entry of transfers) {
      const row = rows.get(entry.source);
      assert.ok(row, entry.source);
      assert.equal(row.date, entry.date, entry.source);
      assert.equal(row.amountMinor, entry.amount, entry.source);
      assert.equal(row.account, entry.account, entry.source);
      const classification = ledger.classifications.find((c) => c.bankId === row.id);
      assert.equal(classification?.kind, entry.field ? "personal" : "transfer", entry.source);
    }
    assert.equal(data.entries.length, bills.reduce((sum, i) => sum + i.visits, 0));
    assert.ok(data.entries.every((e) => e.status === "BILLED"));
    assert.equal(data.invoices.length, bills.length);
    assert.equal(ledger.conversions.length, payments);
    assert.equal(ledger.expenses.length, purchases.length + conversionFees);
    checkPurchases(data, scenario, month);
    assert.equal(ledger.classifications.length, taxes.length + transfers.length);
    for (const [source, amount] of credits) assert.equal(rows.get(source)?.amountMinor, amount, source);
    assert.equal(data.transactions!.length, credits.size + purchases.length + taxes.length + transfers.length);
    checkSettled(data, revision, outstanding);

    const period = periods.find((p) => p.end >= month);
    const report = taxOverview(finance(data), period?.id ?? "", year);
    checkLineShares(data, report.income.fields, month);
    if (!annual) {
      assert.equal(report.period, null);
      assert.equal(report.annual, null);
    }
    assert.deepEqual(report.pending.flatMap((p) => p.reasons), []);
    assert.equal(report.toClassify.length, 0);
    const vatChecks = bills.filter((b) => outstanding.has(b.invoice) && b.vatReason !== "SMALL_BUSINESS");
    assert.equal(report.invoiceChecks, vatChecks.length);
    assert.equal(report.incomplete, vatChecks.length > 0);
    if (outstanding.size) assert.equal(annualBalance(report, "0").balance, null);
    assert.deepEqual(report.income.totals, months[month - 1].yearToDate, label + " cumulative EÜR month " + month);
    if (month === period?.end) checkPeriod(data, period.id);
  }

  function checkPeriod(data: WorkspaceBackup, id: string, calendar = periods) {
    const { start, end } = calendar.find((p) => p.id === id)!;
    const inPeriod = (date: string) => {
      const month = Number(date.slice(5, 7));
      return month >= start && month <= end;
    };
    const advance = expected.periods[id];
    const prefix = label + " " + id + " UStVA";
    const report = taxOverview(finance(data), id, year).period;
    assert.ok(report, prefix);
    compareFields(prefix, report.fields, advance.fields);
    assert.deepEqual(report.totals, {
      sales: advance.sales, input: advance.fields[reference.advance.input] ?? 0, reverse: 0, net: advance.net,
    }, prefix);
    const collected = journal["EÜR"][reference.income.collected]
      .filter((c) => inPeriod(c.date)).reduce((sum, c) => sum + c.amount, 0);
    assert.equal(report.collected, collected, prefix + " collected VAT");
    compareSources(prefix, data, report.fields, journal.UStVA, inPeriod);
    return report.totals;
  }

  function checkYear(data: WorkspaceBackup, incomplete = false, transition?: {
    frequency: "monthly" | "quarterly"; annual?: Pick<NonNullable<Expected["annual"]>, "fields" | "totals">;
  }) {
    const report = taxOverview(finance(data), periods.at(-1)?.id ?? "", year);
    assert.equal(report.incomplete, incomplete);
    checkLineShares(data, report.income.fields, 12);
    compareFields(label + " EÜR", report.income.fields, income.fields);
    compareSources(label + " EÜR", data, report.income.fields, journal["EÜR"]);
    assert.deepEqual(report.income.totals, income.totals);
    assert.deepEqual(annualBalance(report, ""), { declared: null, balance: null });
    if (transition) {
      assert.equal(annual, null, "Expected a previously yearly small business");
      const calendar = periodsFor(transition.frequency);
      for (const id of Object.keys(expected.periods)) assert.ok(calendar.some((p) => p.id === id), id);
      for (const { id } of calendar) {
        if (expected.periods[id]) checkPeriod(data, id, calendar);
        else assert.deepEqual(taxOverview(finance(data), id, year).period, { fields: [], totals: null, collected: 0 }, id);
      }
      if (transition.annual) {
        assert.ok(report.annual);
        compareFields(label + " USt 2 A", report.annual.fields, transition.annual.fields);
        compareSources(label + " USt 2 A", data, report.annual.fields, journal["USt 2 A"]);
        assert.deepEqual(report.annual.totals, transition.annual.totals);
      } else assert.deepEqual(report.annual, { fields: [], totals: null });
      assert.equal(annualBalance(report, "0").balance, incomplete ? null : transition.annual?.totals.net ?? null);
      return { periods: calendar, annual: report.annual.totals, income: report.income.totals };
    }
    if (!annual) {
      assert.equal(report.period, null);
      assert.equal(report.annual, null);
      assert.equal(annualBalance(report, "0").balance, null);
      return { periods: [], annual: null, income: report.income.totals };
    }
    assert.ok(report.annual && scenario.annualReview);
    compareFields(label + " USt 2 A", report.annual.fields, annual.fields);
    compareSources(label + " USt 2 A", data, report.annual.fields, journal["USt 2 A"]);
    assert.deepEqual(report.annual.totals, annual.totals);
    const usingPayments = annualBalance(report, String(scenario.annualReview.paymentsOnly / 100));
    const usingDeclared = annualBalance(report, String(scenario.annualReview.declaredAdvances / 100));
    if (incomplete) {
      assert.equal(usingPayments.balance, null);
      assert.equal(usingDeclared.balance, null);
    } else {
      assert.deepEqual(usingPayments, annual.usingPaymentsOnly);
      assert.deepEqual(usingDeclared, { declared: annual.declared, balance: annual.balance });
    }
    return { periods: periods.map(({ id }) => checkPeriod(data, id)),
      annual: report.annual.totals, income: report.income.totals };
  }
  return { checkMonth, checkPeriod, checkYear };
}
