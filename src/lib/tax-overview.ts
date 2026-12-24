import {
  inVatPeriod,
  isReverse,
  summary,
  supported,
  type Field,
  type TaxReview,
} from "./accounting";
import { invoicePath } from "./routes";
import { parseInteractiveAmount } from "./bank";
import { invoiceBalances, type Finance } from "./ledger";
import { rules2026 as rules } from "./rules-2026";

export type TaxFields = ReturnType<typeof summary>["fields"];

function businessTotals(entries: Field[]) {
  // Withdrawals and owner contributions appear on the form but never affect profit.
  let income = 0,
    expenses = 0,
    posted = false;
  for (const { line, amount } of entries) {
    if ([12, 15, 16, 17, 18].includes(line)) income += amount;
    else if (line >= 29 && line <= 71) expenses += amount;
    else continue;
    posted = true;
  }
  return posted ? { income, expenses, profit: income - expenses } : null;
}

function vatTotals(entries: Field[], column: 0 | 1) {
  if (!entries.length) return null;
  const amount = (key: keyof typeof rules.vat) =>
    entries.find((f) => f.field === rules.vat[key][column])?.amount ?? 0;
  // Only the two taxable sales bases are used to derive output VAT. ELSTER
  // takes whole euros per accumulated base. Keep the underlying cents for detail.
  const sales =
    Math.trunc(amount("standard") / 100) * (rules.standard / 100) +
    Math.trunc(amount("reduced") / 100) * (rules.reduced / 100);
  const reverse = amount("euTax") + amount("otherTax");
  const input = amount("input") + amount("reverseInput");
  return { sales, reverse, input, net: sales + reverse - input };
}

export function invoiceChecks(data: Finance) {
  const { balance } = invoiceBalances(data.ledger);
  return data.invoices.filter(
    (i) =>
      i.status === "REGULAR" &&
      (supported(i.date) || supported(i.serviceDate)) &&
      balance(i.id, i.total).outstanding > 0,
  );
}
export function invoiceCheckCount(data: Finance) {
  return invoiceChecks(data).length;
}
export function invoiceCheckPath(checks: Finance["invoices"]) {
  return checks.length === 1
    ? invoicePath(checks[0].id)
    : "/invoices#invoice-checks";
}

// One statement row may cover several bills, a personal share and a conversion fee.
export function transactionReviewItems(data: Finance, pending: TaxReview[], bankId: string) {
  const payments = new Set(data.ledger.matches.filter((m) => m.bankId === bankId).map((m) => m.paymentId));
  const expenses = new Set<string>();
  for (const allocation of data.ledger.allocations) {
    if (allocation.kind === "expense" && payments.has(allocation.paymentId))
      expenses.add(allocation.target);
  }
  for (const conversion of data.ledger.conversions) {
    if (conversion.feeExpense && payments.has(conversion.paymentId))
      expenses.add(conversion.feeExpense);
  }
  return pending.filter((item) => item.kind === "bank" ? item.id === bankId : expenses.has(item.id));
}

export function taxOverview(data: Finance, period: string) {
  const { fields, pending, toClassify, rentYears } = summary(data, period);
  const years = new Set<number>([rules.year, ...rentYears]);
  for (const item of pending) for (const year of item.years) years.add(year);
  for (const row of data.rows) years.add(Number(row.date.slice(0, 4)));
  for (const invoice of data.invoices)
    years.add(Number(invoice.date.slice(0, 4)));

  const income = fields.filter((f) => f.form === "EÜR");
  const advances = fields.filter((f) => f.form === "UStVA");
  const annual = fields.filter((f) => f.form === "USt 2 A");
  const receipts = income.find((f) => f.line === 17)?.contributions ?? [];
  const collected = receipts.reduce(
    (sum, c) => (inVatPeriod(c.date, period) ? sum + c.amount : sum),
    0,
  );
  const checks = invoiceChecks(data);
  const unmatchedSales = checks.length > 0;
  const showVat =
    data.status === "REGULAR" ||
    !!annual.length ||
    unmatchedSales ||
    data.ledger.expenses.some(
      (e) =>
        supported(e.vatDate ?? e.date) && e.items.some((i) => isReverse(i.vat)),
    );
  const incomplete =
    !!data.ledger.adjustments?.length ||
    unmatchedSales ||
    toClassify.some((row) => supported(row.date)) ||
    pending.some((p) => p.years.includes(rules.year));

  return {
    years: [...years].sort((a, b) => b - a),
    pending,
    toClassify,
    incomplete,
    invoiceChecks: checks.length,
    invoiceHref: invoiceCheckPath(checks),
    unmatchedSales,
    income: { fields: income, totals: businessTotals(income) },
    period:
      showVat && data.vatFrequency !== "YEARLY"
        ? {
            fields: advances,
            totals: vatTotals(advances, 0),
            collected,
          }
        : null,
    annual: showVat ? { fields: annual, totals: vatTotals(annual, 1) } : null,
  };
}

// A bank payment to the tax office cannot establish the declared amount.
// This optional, signed worksheet input never becomes a ledger posting.
export function annualBalance(
  report: ReturnType<typeof taxOverview>,
  text: string,
) {
  const declared = parseInteractiveAmount(text, "EUR", "signed");
  const net = report.annual?.totals?.net;
  return {
    declared,
    balance:
      report.incomplete || net == null || declared === null
        ? null
        : net - declared,
  };
}
