/**
 * @file Aggregate reviewed ledger facts into year-specific worksheet amounts and a
 * cross-year review queue. See tax-rules.ts for releases and docs/business-rules.md
 * for recognition examples.
 */

import { bankBalances, feeStatementIndex, indexLedger, invoiceBalances, type Finance } from "./ledger";
import type { Message } from "./i18n";
import { reportingRules, reviewMatches, rulesForDate, rulesForYear } from "./tax-rules";
import * as calculator2026 from "./accounting-2026";
import type { Field } from "./accounting-2026";

// Editors may still record unsupported dates. The calculator returns a reason
// and no postings for them. Register a separately tested engine for each release.
export * from "./accounting-2026";

/**
 * Whether the registry covers the event date. Eligibility of a particular posting
 * still depends on the calculator.
 */
export const supported = (date: string) => !!rulesForDate(date);

const calculators = [calculator2026] as const;

/**
 * Select the engine that understands a saved rule ID. Unknown revisions have no
 * implicit fallback.
 */
export function calculatorForRevision(id: string | undefined) {
  return calculators.find((calculator) => calculator.revision === id);
}

/**
 * Resolve a worksheet engine by year, returning undefined for years without a
 * registered calculator.
 */
export function calculatorFor(year: number) {
  return calculatorForRevision(rulesForYear(year)?.id);
}

/**
 * Stable drill-down target for a worksheet contribution. A single bank row can fund
 * several reviewed allocations.
 */
export type TaxSource = { kind: "expense" | "bank"; id: string; label: string };
type Contribution = TaxSource & {
  date: string;
  amount: number;
  difference?: boolean;
};

/**
 * Match a date to a year and optionally a two-digit month or Q1–Q4. An empty period
 * includes the whole year.
 */
export function inVatPeriod(date: string, period: string, year: number = reportingRules.year) {
  if (date.slice(0, 4) !== String(year)) return false;
  const month = date.slice(5, 7);
  return (
    !period ||
    period === (period.startsWith("Q") ? "Q" + Math.ceil(+month / 3) : month)
  );
}

/**
 * One excluded source with blocking reasons and the years in which it may need
 * attention.
 */
export type TaxReview = TaxSource & {
  date: string;
  years: number[];
  reasons: Message[];
};

/**
 * Group confirmed contributions by form and field for one tax year.
 * The period (e.g. "02" or "Q1") narrows UStVA alone. The pending and
 * unclassified lists span years so the review screen can also show records
 * for which no worksheet exists.
 */
export function summary(data: Finance, period: string, year: number = reportingRules.year) {
  const worksheet = calculatorFor(year);
  // The cross-year review queue still needs eligibility checks when no
  // worksheet exists. Only the requested worksheet can receive amounts.
  const checks = worksheet ?? calculatorForRevision(reportingRules.id)!;
  const { expensePreview, directPreview, invoicePreview, currentConfirmation, conversionFees } = checks;
  const b = data.ledger;
  const fields = new Map<string, Field & { contributions: Contribution[] }>();
  const pending = new Map<string, TaxReview>();
  const rentYears = new Set<number>();

  /**
   * Combine reasons for saved records across all affected tax years. The unallocated
   * part of a statement row belongs to Bank alone.
   */
  function review(
    source: TaxSource,
    reasons: Message[],
    date: string,
    dates: (string | null)[] = [],
  ) {
    const key = source.kind + source.id;
    const item: TaxReview = pending.get(key) ?? {
      ...source,
      date,
      reasons: [],
      years: [],
    };
    for (const reason of reasons)
      if (!item.reasons.includes(reason)) item.reasons.push(reason);
    for (const day of [date, ...dates]) {
      if (!day) continue;
      const year = Number(day.slice(0, 4));
      if (!item.years.includes(year)) item.years.push(year);
    }
    pending.set(key, item);
  }

  /**
   * Keep each source contribution for drill-down even after summing amounts for a
   * form. Only the periodic VAT worksheet uses the requested month or quarter.
   */
  function include(entries: Field[], source: TaxSource) {
    if (!worksheet) return;
    for (const e of entries) {
      // The calculator has already assigned EÜR rent to its recognition
      // year, which may differ from the actual bank date on the contribution.
      if (e.form !== "EÜR" && !inVatPeriod(e.date, e.form === "UStVA" ? period : "", year)) continue;
      // Field numbers are local to each form. A single bank row can also
      // contribute several times, for example once per invoice line.
      const k = e.form + e.field;
      const field = fields.get(k) ?? { ...e, amount: 0, contributions: [] };
      field.amount += e.amount;
      field.contributions.push({
        ...source,
        date: e.date,
        amount: e.amount,
        difference: e.difference,
      });
      fields.set(k, field);
    }
  }
  const index = indexLedger(b);
  const fees = conversionFees(data);
  const statementFor = feeStatementIndex(data);
  for (const e of b.expenses) {
    const d = index.draft(e);
    const p = expensePreview(d, fees.get(e.id), statementFor(d));
    for (const year of p.rentYears) rentYears.add(year);
    const source = {
      kind: "expense",
      id: e.id,
      label: [e.supplier, e.reference].filter(Boolean).join(" · "),
    } as const;
    if (currentConfirmation(d) && !p.reasons.length) include(p.entries, source);
    else
      review(
        source,
        p.reasons.length
          ? p.reasons
          : [
              e.confirmed
                ? "Calculation rules changed. Review and confirm again."
                : "Awaiting confirmation",
            ],
        e.date,
        [
          ...p.vatDates,
          ...d.payments.map((p) => p.date),
          ...d.assets.map((a) => a.date),
          ...p.rentYears.map(String),
        ],
      );
  }
  const rows = new Map(data.rows.map((r) => [r.id, r]));
  const used = bankBalances(b);
  // A split row can appear here for its unallocated remainder and in
  // pending for a saved share. Counting either list alone loses work.
  const toClassify = data.rows.filter(
    (row) => (used.get(row.id) ?? 0) < Math.abs(row.amountMinor),
  );
  for (const c of b.classifications) {
    const row = rows.get(c.bankId)!;
    const p = directPreview(c, row, c.status);
    const source = {
      kind: "bank",
      id: row.id,
      label: row.description,
    } as const;
    if (p.reason || !c.confirmed || !reviewMatches(c, row.date))
      review(source, [p.reason ?? (c.confirmed
        ? "Calculation rules changed. Review and confirm again."
        : "Awaiting confirmation")], row.date, [
        c.vatDate,
      ]);
    else include(p.entries, source);
  }
  const balances = invoiceBalances(b);
  const invoices = new Map(data.invoices.map((i) => [i.id, i]));
  const conversions = new Map(b.conversions.map((c) => [c.paymentId, c]));
  const payments = new Map(b.payments.map((p) => [p.id, p]));
  // validateLedger guarantees one conversion and one statement link per
  // sale payment. Iterate allocations because a single credit can settle
  // several invoices with different tax treatments.
  for (const a of b.allocations.filter((a) => a.kind === "invoice")) {
    const invoice = invoices.get(a.target)!;
    const conversion = conversions.get(a.paymentId)!;
    const payment = payments.get(a.paymentId)!;
    const id = index.links.get(payment.id)![0].bankId;
    const source = {
      kind: "bank",
      id,
      label: invoice.number + " · " + invoice.client,
    } as const;
    const result = invoicePreview(
      invoice,
      payment,
      conversion,
      rows.get(id)!.currencyCode,
      balances.before(payment.id),
    );
    if (conversion.confirmed && reviewMatches(conversion, payment.date) && !result.reason)
      include(result.entries, source);
    else
      review(
        source,
        [
          result.reason ?? (conversion.confirmed
            ? "Calculation rules changed. Review and confirm again."
            : "Review the sale, tax period and valuations separately."),
        ],
        payment.date,
        [
          invoice.date,
          invoice.serviceDate,
          conversion.date,
          conversion.vatDate,
          rows.get(id)!.date,
        ],
      );
  }
  return {
    fields: [...fields.values()].sort((a, b) => a.line - b.line),
    toClassify,
    pending: [...pending.values()],
    rentYears: [...rentYears],
  };
}
