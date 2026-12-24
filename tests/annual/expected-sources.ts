import { expected } from "./scenario";

// Resolve expected contribution lists from the independent journal only.
// No references, dates or amounts come from the activity calendar or app.
export function expectedPurchases(delayed: boolean) {
  const change = expected.delayedPurchase;
  return expected.purchases.map((bill) =>
    delayed && bill.source === change.source ? { ...bill, date: change.date } : bill);
}

export function sources(delayed: boolean, extra?: typeof expected.mixed) {
  const purchases = expectedPurchases(delayed).concat(extra?.purchases ?? []);
  const fees = expected.months.map(({ sale, serviceTo }) => ({ ...sale, service: serviceTo }));
  const base = fees.map((f) => ({ source: f.source, date: f.service, amount: f.net }));
  const input = purchases.filter((p) => p.inputVat !== 0)
    .map(({ source, date, inputVat }) => ({ source, date, amount: inputVat }));
  const income: Record<number, { source: string; date: string; amount: number }[]> = {
    112: fees.map((f) => ({ source: f.source, date: f.paid, amount: f.net })),
    140: fees.map((f) => ({ source: f.source, date: f.paid, amount: f.vat })),
    185: input,
  };
  for (const { field, source, date, deduction } of purchases)
    if (deduction) (income[field] ??= []).push({ source, date, amount: deduction });
  for (const { field, source, date, amount } of expected.taxPayments.concat(extra?.taxPayments ?? []))
    (income[field] ??= []).push({ source, date, amount });
  return {
    "EÜR": income,
    "USt 2 A": { 177: base, 320: input },
    UStVA: { 81: base, 66: input },
  };
}
