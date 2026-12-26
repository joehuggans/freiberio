/**
 * @file Build the Taxes view from accounting.summary, outstanding invoices and dated
 * profile settings. Totals can coexist with unresolved work. See
 * docs/accounting.md#taxes.
 */

import {
  calculatorFor,
  inVatPeriod,
  isReverse,
  summary,
  supported,
  type TaxReview,
} from "./accounting";
import { invoicePath } from "./routes";
import { parseInteractiveAmount } from "./bank";
import { invoiceBalances, type Finance } from "./ledger";
import { settingsInYear } from "./profile-history";
import { reportingRules, supportedYears } from "./tax-rules";

export type TaxFields = ReturnType<typeof summary>["fields"];

/**
 * Find outstanding regular-VAT invoices with a supported issue or service date. A
 * partial payment can leave an invoice on this list.
 */
export function invoiceChecks(data: Finance) {
  const { balance } = invoiceBalances(data.ledger);
  return data.invoices.filter(
    (i) =>
      i.status === "REGULAR" &&
      (supported(i.date) || supported(i.serviceDate)) &&
      balance(i.id, i.total).outstanding > 0,
  );
}

/** Count the same candidates used by the invoice review links. */
export function invoiceCheckCount(data: Finance) {
  return invoiceChecks(data).length;
}

/**
 * Open a single affected invoice directly, otherwise point to the filtered review
 * list.
 */
export function invoiceCheckPath(checks: Finance["invoices"]) {
  return checks.length === 1
    ? invoicePath(checks[0].id)
    : "/invoices#invoice-checks";
}

/**
 * Collect pending work reachable from one bank row, including a generated fee that
 * has no separate bank match.
 */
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

/**
 * Assemble the EÜR, periodic VAT and annual VAT views and indicate whether the
 * estimate is incomplete. Keep cross-year pending items available for navigation.
 */
export function taxOverview(data: Finance, period: string, year: number = reportingRules.year) {
  const calculator = calculatorFor(year);
  const { fields, pending, toClassify, rentYears } = summary(data, period, year);
  const years = new Set<number>([...supportedYears, ...rentYears]);
  for (const item of pending) for (const year of item.years) years.add(year);
  for (const row of data.rows) years.add(Number(row.date.slice(0, 4)));
  for (const invoice of data.invoices)
    years.add(Number(invoice.date.slice(0, 4)));

  const income = fields.filter((f) => f.form === "EÜR");
  const advances = fields.filter((f) => f.form === "UStVA");
  const annual = fields.filter((f) => f.form === "USt 2 A");
  // Compare VAT received in cash with the advance return for the same
  // period. The 2026 EÜR contribution uses payment day, so it can fall
  // in a different month from the sale's selected VAT period.
  const receipts = income.find((f) => f.line === calculator?.collectedVatLine)?.contributions ?? [];
  const collected = receipts.reduce(
    (sum, c) => (inVatPeriod(c.date, period, year) ? sum + c.amount : sum),
    0,
  );
  const checks = invoiceChecks(data).filter((i) => [i.date, i.serviceDate].some((d) => d.startsWith(year + "-")));
  const unmatchedSales = checks.length > 0;
  const settings = settingsInYear(data, year);
  const showVat = !!calculator && (
    settings.some((s) => s.vatStatus === "REGULAR") ||
    !!annual.length ||
    unmatchedSales ||
    data.ledger.expenses.some(
      (e) =>
        (e.vatDate ?? e.date).startsWith(year + "-") && e.items.some((i) => isReverse(i.vat)),
    ));
  // Adjustments have no per-return tax calculation yet. Even an address
  // correction currently blocks the final balance across all years while
  // leaving the confirmed contributions available for inspection.
  const incomplete =
    !calculator ||
    !!data.ledger.adjustments?.length ||
    unmatchedSales ||
    toClassify.some((row) => row.date.startsWith(year + "-")) ||
    pending.some((p) => p.years.includes(year));

  return {
    years: [...years].sort((a, b) => b - a),
    pending,
    toClassify,
    incomplete,
    invoiceChecks: checks.length,
    invoiceHref: invoiceCheckPath(checks),
    unmatchedSales,
    income: { fields: income, totals: calculator?.businessTotals(income) ?? null },
    period:
      showVat && settings.some((s) => s.vatFrequency !== "YEARLY")
        ? {
            fields: advances,
            totals: calculator.vatTotals(advances, 0),
            collected,
          }
        : null,
    annual: showVat ? { fields: annual, totals: calculator.vatTotals(annual, 1) } : null,
  };
}

/**
 * A bank payment to the tax office cannot establish the declared amount. This
 * optional, signed worksheet input never becomes a ledger posting.
 */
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
