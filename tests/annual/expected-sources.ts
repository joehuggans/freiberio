/**
 * @file Build the expected contribution lists for checks.ts from the journal and year
 * reference. Do not call the production posting engine here.
 */

import type { AnnualCase, Expected } from "./scenario";

/**
 * Build the source lists from the independent journal only. Payment dates determine
 * EÜR. Each payment has a separately specified VAT recognition date.
 */
export function sources({ expected, reference }: AnnualCase, extra?: NonNullable<Expected["variants"]>["mixed"]) {
  const { income: fields, rates } = reference;
  const purchases = expected.purchases.concat(extra?.purchases ?? []);
  const invoices = expected.months.flatMap((m) => m.invoices);
  const fees = invoices.filter((i) => !i.vatReason).flatMap((i) => i.payments);
  const eu: { source: string; date: string; amount: number }[] = [];
  const outside: { source: string; date: string; amount: number }[] = [];
  const portions = fees.flatMap((p) => p.shares?.map((share) => ({ ...p, ...share })) ?? [p]);
  const base = (rate: number) => portions.filter((f) => (f.rate ?? rates.standard) === rate)
    .map((f) => ({ source: f.source, date: f.vatDate!, amount: f.net }));
  const input = purchases.filter((p) => p.inputVat !== 0)
    .map(({ source, date, inputVat }) => ({ source, date, amount: inputVat }));
  const income: Record<number, { source: string; date: string; amount: number }[]> = {
    [fields.outside]: [],
    [fields.small]: [],
    [fields.otherExpenses]: [],
    [fields.fees]: fees.map((f) => ({ source: f.source, date: f.paid, amount: f.net })),
    [fields.collected]: fees.map((f) => ({ source: f.source, date: f.paid, amount: f.vat })),
    [fields.input]: input,
  };
  for (const invoice of invoices) for (const p of invoice.payments) {
    if (!invoice.vatReason) continue;
    if (invoice.vatReason === "SMALL_BUSINESS") {
      income[fields.small].push({ source: p.source, date: p.paid, amount: p.net });
      continue;
    }
    const baseEntries = invoice.vatReason === "REVERSE_CHARGE_EU" ? eu : outside;
    baseEntries.push({ source: p.source, date: p.vatDate!, amount: p.conversion?.vatBaseEur ?? p.net });
    income[fields.outside].push({ source: p.source, date: p.paid, amount: p.conversion?.incomeEur ?? p.net });
    // The automatically created charge is an expense referenced by invoice number.
    if (p.conversion) income[fields.otherExpenses].push({
      source: invoice.invoice, date: p.paid, amount: p.conversion.feeEur,
    });
  }
  for (const { field, source, date, deduction } of purchases)
    if (deduction) (income[field] ??= []).push({ source, date, amount: deduction });
  for (const { field, source, date, amount } of expected.taxPayments.concat(extra?.taxPayments ?? []))
    (income[field] ??= []).push({ source, date, amount });
  for (const { field, source, date, amount } of expected.transfers)
    if (field) (income[field] ??= []).push({ source, date, amount: Math.abs(amount) });
  const vat = (form: typeof reference.advance) => ({
    [form.eu]: eu, [form.outside]: outside, [form.standard]: base(rates.standard), [form.reduced]: base(rates.reduced), [form.input]: input,
  });
  return { "EÜR": income, "USt 2 A": vat(reference.annual), UStVA: vat(reference.advance) };
}
