import { category2026, rules2026 as rules, vatLines } from "./rules-2026";
import { ratio, euros, settlement, valuationSchema } from "./exchange";
import { maxBankAmount } from "./bank";
import {
  bankBalances,
  indexLedger,
  evidence,
  exemptFee,
  feeCategory,
  feeStatementIndex,
  progress,
  type Asset,
  type Draft,
  type Expense,
  type Finance,
  type Item,
  type Classification,
  invoiceBalances,
  type SalesInvoice,
  type Conversion,
  type Payment,
} from "./ledger";
import type { Message } from "./i18n";
import type { BankTransaction } from "./bank";

export const supported = (date: string) =>
  date.slice(0, 5) === rules.year + "-";
export function isReverse(v: Item["vat"]) {
  return v === "eu" || v === "outside" || v === "domestic";
}
export function inputVatApplies(item: Item, status: Expense["status"]) {
  return status === "REGULAR" &&
    (isReverse(item.vat) || item.vat === "standard" || item.vat === "reduced");
}
export function impact(i: Item, status: Expense["status"]) {
  const rate =
    i.vat === "standard"
      ? rules.standard
      : i.vat === "reduced"
        ? rules.reduced
        : i.vat === "foreign"
          ? i.foreignRate
          : 0;
  const vat = ratio(i.amount, rate, i.inclusive ? 10000 + rate : 10000);
  const gross = i.inclusive ? i.amount : i.amount + vat;
  const business = ratio(gross, i.business, 10000);
  const reverse = isReverse(i.vat) ? ratio(gross, rules.standard, 10000) : 0;
  const input =
    inputVatApplies(i, status)
      ? ratio(vat + reverse, i.business * i.input, 100000000)
      : 0;
  const cost = business - (reverse ? 0 : input);
  const deductible = ratio(cost, i.deduction, 10000);
  return {
    gross,
    vat,
    net: gross - vat,
    business,
    private: gross - business,
    reverse,
    input,
    cost,
    deductible,
    disallowed: cost - deductible,
  };
}
export function categoryChange(item: Item, category: Item["category"], status: Expense["status"]): Partial<Item> {
  if (category === item.category) return {};
  if (category === "homeRent") {
    return {
      category,
      amount: impact(item, status).gross,
      inclusive: true,
      vat: "exempt",
      foreignRate: 0,
      business: 10000,
    };
  }
  const leavingRent = item.category === "homeRent";
  if (feeCategory(category) && (item.vat === "pending" || leavingRent))
    return { category, vat: "exempt", rentPeriod: undefined, rentDueDate: undefined };
  if (leavingRent || (feeCategory(item.category) && !feeCategory(category) && item.vat === "exempt"))
    return { category, vat: "pending", rentPeriod: undefined, rentDueDate: undefined };
  return { category };
}

// Split each cumulative payment across a balanced tree of item totals. Each
// split rounds one child half-up and assigns the exact remainder to the other.
// Both children are monotone, so even one-cent instalments cannot claw back
// a cent already assigned. Item order breaks ties, independent of chunk size.
type Impact = ReturnType<typeof impact>;
const part = (amount: number, weight: number, total: number) =>
  total ? ratio(amount, weight, total) : 0;
function distribute(items: { gross: number }[], paid: number) {
  const sums = [0];
  for (const i of items) sums.push(sums.at(-1)! + i.gross);
  const gross = Array<number>(items.length);
  function split(start: number, end: number, amount: number) {
    if (end - start <= 1) {
      gross[start] = amount;
      return;
    }
    const mid = Math.floor((start + end) / 2);
    const left = part(amount, sums[mid] - sums[start], sums[end] - sums[start]);
    split(start, mid, left);
    split(mid, end, amount - left);
  }
  split(0, items.length, paid);
  return gross;
}
export function cumulativeShares(items: Impact[], paid: number) {
  const gross = distribute(items, paid);
  return items.map((item, k) => {
    const business = part(gross[k], item.business, item.gross);
    // Reverse charge tax is settled separately from the supplier payment.
    const cost = part(business, item.cost, item.business);
    const deductible = part(cost, item.deductible, item.cost);
    return {
      deductible,
      input: business - cost,
      disallowed: cost - deductible,
      private: gross[k] - business,
    };
  });
}
export function assetOptions(item: Item, e: Expense) {
  const k = category2026[item.category];
  if (typeof k === "number" || k === "review") return null;
  const it = k === "it" || k === "peripheral" || k === "software";
  const { net } = impact(item, e.status);
  return {
    it,
    life: rules.life[k],
    register: net > rules.register,
    gwg: k !== "software" && k !== "peripheral" && net <= rules.gwg,
    standalone: k !== "peripheral",
  };
}
export function assetSchedule(asset: Asset, cost: number) {
  if (
    asset.method === "review" ||
    asset.years < 1 ||
    asset.years > 100 ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(asset.date)
  )
    return [];
  const year = Number(asset.date.slice(0, 4));
  if (asset.method !== "linear") return [{ year, amount: cost, remaining: 0 }];
  const firstMonth = Number(asset.date.slice(5, 7));
  let remaining = cost;
  const result = [];
  for (let n = 0; n <= asset.years && remaining > 0; n++) {
    const months = Math.min(12 * (n + 1) - firstMonth + 1, asset.years * 12);
    const balance = cost - ratio(cost, months, asset.years * 12);
    result.push({
      year: year + n,
      amount: remaining - balance,
      remaining: balance,
    });
    remaining = balance;
  }
  return result;
}
export function nearBoundary(day: string) {
  return day.slice(5) <= "01-10" || day.slice(5) >= "12-22";
}
// Only the fee generated for a single conversion has a fixed, linked
// payment. A category label alone cannot establish that relationship.
export function yearEndConversionFee({ expense, payments }: Draft) {
  const [payment] = payments;
  return payments.length === 1 && payment.method === "conversion" &&
    payment.amount === expense.total && payment.currency === expense.currency &&
    expense.items.length === 1 && expense.items[0].category === "conversion" &&
    nearBoundary(payment.date);
}

// Both payment and contractual due date must fall in the same year-end window.
export function rentEuerYear(item: Item, paidOn: string): number | null {
  if (!paidOn) return null;
  const paidYear = Number(paidOn.slice(0, 4));
  if (!nearBoundary(paidOn)) return paidYear;
  if (!item.rentPeriod || !item.rentDueDate) return null;
  const januaryYear = paidOn.slice(5, 7) === "01" ? paidYear : paidYear + 1;
  const rentYear = Number(item.rentPeriod.slice(0, 4));
  if (
    (rentYear === januaryYear || rentYear === januaryYear - 1) &&
    item.rentDueDate >= `${januaryYear - 1}-12-22` &&
    item.rentDueDate <= `${januaryYear}-01-10`
  ) return rentYear;
  return paidYear;
}

export type Field = {
  form: "EÜR" | "UStVA" | "USt 2 A";
  line: number;
  field: number;
  amount: number;
  date: string;
  difference?: boolean;
};
function collector() {
  const entries: Field[] = [];
  function euer(line: number, amount: number, date: string) {
    const field = rules.euer[line as keyof typeof rules.euer];
    if (!field) throw new Error("Check the tax treatment.");
    if (amount) entries.push({ form: "EÜR", line, field, amount, date });
  }
  function vat(key: keyof typeof rules.vat, amount: number, date: string) {
    const [a, b] = rules.vat[key];
    const [advance, annual] = vatLines[key];
    if (amount)
      entries.push(
        { form: "UStVA", line: advance, field: a, amount, date },
        { form: "USt 2 A", line: annual, field: b, amount, date },
      );
  }
  return { entries, euer, vat };
}
const unknown = "No verified rules for this tax year.";
const check = "Check the tax treatment.";
const yearEnd = "Review the year-end allocation for recurring payments.";
const foreign =
  "Automatic reporting is unavailable for this currency or transaction. Record it here and report it separately.";
const unsupportedPurchase =
  "Foreign purchases are for reconciliation only. EUR valuations cannot enable reporting.";
const unsupportedSale =
  "Automatic GBP reporting requires one VAT treatment on a regular VAT invoice settled in EUR.";
const assetReview = "Review the asset, business use and depreciation.";
// Only a fee paid from a linked GBP receipt into EUR qualifies. The euro
// equivalent is the difference of the two rounded settlement legs, so a
// half-cent on the principal never becomes a second exchange gain or loss.
export function conversionFees({ ledger, rows }: Finance) {
  const values = new Map<string, number>();
  const accounts = new Map(rows.map((r) => [r.id, r.currencyCode]));
  const targets = new Map(
    ledger.matches.map((m) => [m.paymentId, accounts.get(m.bankId)]),
  );
  const payments = new Map(ledger.payments.map((p) => [p.id, p]));
  for (const c of ledger.conversions) {
    const p = payments.get(c.paymentId);
    if (
      c.fee === null || !c.feeExpense ||
      c.feeCurrency !== "GBP" ||
      p?.currency !== "GBP" ||
      targets.get(c.paymentId) !== "EUR"
    )
      continue;
    const { fee } = settlement(
      p.amount,
      p.currency,
      "EUR",
      c.rate,
      c.fee,
      c.feeCurrency,
    );
    if (fee > 0 && fee <= maxBankAmount) values.set(c.feeExpense, fee);
  }
  return values;
}
// Use the same timing rules for the editor suggestion and the monthly checks.
function expenseVatDay(e: Expense, vat: Item["vat"]) {
  if (!e.serviceDate) return null;
  if (!isReverse(vat))
    return e.received ? [e.received, e.serviceDate].sort()[1] : null;
  if (vat === "eu") return e.serviceDate;
  if (!e.date) return null;
  const limit = new Date(e.serviceDate + "T00:00:00Z");
  if (!Number.isFinite(limit.getTime())) return null;
  limit.setUTCMonth(limit.getUTCMonth() + 2, 0);
  return [e.date, limit.toISOString().slice(0, 10)].sort()[0];
}

export function suggestedExpenseVatDate(e: Expense) {
  let day: string | null = null;
  for (const item of e.items) {
    if (!isReverse(item.vat) && !impact(item, e.status).input) continue;
    const expected = expenseVatDay(e, item.vat);
    if (!expected || (day && day.slice(0, 7) !== expected.slice(0, 7))) return null;
    day = expected;
  }
  return day;
}

export function expensePreview(d: Draft, feeValue?: number, statement?: BankTransaction) {
  const { expense: e, assets, payments } = d;
  const items = e.items.map((i) => impact(i, e.status));
  const vatDates = items.some((v, k) => isReverse(e.items[k].vat) || v.input > 0)
    ? [e.serviceDate, e.received, e.vatDate]
    : [];
  const total = items.reduce(
    (t, v) => ({
      gross: t.gross + v.gross,
      net: t.net + v.net,
      vat: t.vat + v.vat,
    }),
    { gross: 0, net: 0, vat: 0 },
  );
  const { entries, vat, euer } = collector();
  const reasons = new Set<Message>();
  const add = (m: Message) => reasons.add(m);
  const rentYears = new Set<number>();
  const rentOnly = e.items.every((i) => i.category === "homeRent");
  // A monthly rent bill in scope can have instalments in either year. Confirm
  // their allocation together, then post only the shares belonging to 2026.
  const inRentScope = rentOnly && payments.length > 0 && (
    payments.some((p) => supported(p.date)) ||
    e.items.some((i) => i.rentPeriod?.slice(0, 4) === String(rules.year))
  );
  if (!inRentScope && (
    !supported(e.date) || payments.some((p) => !supported(p.date)) ||
    vatDates.some((v) => v && !supported(v))
  )) add(unknown);
  if (!e.supplier.trim() || total.gross !== e.total || !e.total)
    add("Check the supplier and item total.");
  if (evidence(e, statement) === "Missing evidence")
    add(exemptFee(e) ? "Confirm that you kept the fee statement or add evidence." : "Missing evidence");
  if (e.status !== "REGULAR" && e.status !== "SMALL_BUSINESS")
    add("Check your VAT status.");
  const gbpFee =
    e.currency === "GBP" &&
    feeValue !== undefined &&
    payments.length === 1 &&
    payments[0].method === "conversion" &&
    payments[0].amount === e.total &&
    e.items.length === 1 &&
    e.items[0].category === "conversion";
  if (e.currency !== "EUR" && !gbpFee) add(unsupportedPurchase);
  if (gbpFee && e.valuations.length)
    add(
      "Separate fee valuations are unsupported. Keep them for review or clear them only if the settlement value applies.",
    );
  if (
    gbpFee &&
    (e.items[0].vat !== "exempt" ||
      e.items[0].business !== 10000 ||
      e.date !== payments[0].date)
  )
    add(
      "Only wholly business, exempt GBP fees dated on conversion are supported. Verify the fee statement first.",
    );
  if (!rentOnly && payments.some((p) => nearBoundary(p.date))) {
    if (!yearEndConversionFee(d)) add(yearEnd);
    else if (!e.oneOffConversionFee)
      add("Check whether this fee was charged for just this conversion.");
  }
  const paid = progress(payments, e.total).paid;
  if (paid > e.total) add("Payment exceeds the remaining balance.");
  for (const [index, i] of e.items.entries()) {
    const line = category2026[i.category],
      v = items[index],
      rc = isReverse(i.vat);
    if (i.vat === "foreign" && !i.foreignRate)
      add("Enter the foreign VAT rate to save this purchase.");
    if (i.vat === "pending") add("Choose a VAT treatment for each item.");
    if (i.vat === "import")
      add("Check the reason for no VAT. Freiberio can’t complete tax review for imports or other special cases.");
    if (i.vat === "foreign")
      add("Check the foreign VAT on the invoice. Freiberio can’t include purchases with foreign VAT in the tax preview.");
    if (i.vat === "domestic")
      add("Check the reverse charge treatment. Freiberio can’t include domestic reverse charge purchases in the tax preview.");
    if (i.category === "homeRent") {
      for (const payment of payments) {
        const year = rentEuerYear(i, payment.date);
        if (year === null) add("Enter the rent period and due date to determine the EÜR year.");
        else rentYears.add(year);
      }
    }
    if (i.category === "homeRent" && !i.business)
      add("Enter the business-use percentage of your rent.");
    if (i.deduction !== 10000)
      add("Check the income tax deduction limit in advanced settings. Restricted deductions require separate reporting.");
    if (!i.business && i.category !== "homeRent")
      add("Enter the share you use for work. If the purchase is entirely private, classify it as personal in Bank.");
    if (line === "review")
      add("Check the expense category. Freiberio can’t include this category in the tax preview.");
    if (
      (v.vat || rc) &&
      inputVatApplies(i, e.status) &&
      i.input !== 0 &&
      i.input !== 10000
    )
      add("Check partial input VAT entitlement.");
    if (rc || v.input) {
      if (
        !e.invoiceChecked ||
        !e.serviceDate ||
        !e.received ||
        !e.vatDate ||
        e.received < e.date
      )
        add("Check the document, supply date, receipt date and VAT period.");
      else if (rc) {
        if (
          i.business !== 10000 ||
          (i.vat === "outside" && e.date < e.serviceDate)
        )
          add(check);
        const expected = expenseVatDay(e, i.vat);
        if (!expected) {
          add(unknown);
          continue;
        }
        if (e.vatDate.slice(0, 7) !== expected.slice(0, 7))
          add("Check the VAT reporting period.");
        vat(i.vat === "eu" ? "euBase" : "otherBase", v.net, e.vatDate);
        vat(i.vat === "eu" ? "euTax" : "otherTax", v.reverse, e.vatDate);
        vat("reverseInput", v.input, e.vatDate);
      } else {
        if (e.vatDate.slice(0, 7) !== expenseVatDay(e, i.vat)?.slice(0, 7))
          add("Check the VAT reporting period.");
        vat("input", v.input, e.vatDate);
      }
      if (e.serviceDate && payments.some((p) => p.date < e.serviceDate!))
        add("Check advance payments separately.");
    }
    const options = assetOptions(i, e);
    if (options) {
      const a = assets.find((a) => a.itemId === i.id);
      if (
        !a ||
        !a.name.trim() ||
        !supported(a.date) ||
        a.method === "review" ||
        i.business !== 10000 ||
        rc ||
        (a.method === "gwg" && (!options.gwg || !a.standalone)) ||
        (a.method === "it" && !options.it) ||
        (a.method === "linear" &&
          (!a.years || (a.years !== options.life && !a.basis?.trim())))
      )
        add(assetReview);
      else
        euer(
          a.method === "gwg" ? 37 : line === "software" ? 33 : 34,
          assetSchedule(a, v.cost)[0]?.amount ?? 0,
          a.date,
        );
    }
  }
  if (!reasons.size && gbpFee) {
    euer(61, feeValue, payments[0].date);
  } else if (!reasons.size) {
    let cumulative = 0;
    let previous = cumulativeShares(items, 0);
    for (const p of [...payments].sort(
      (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
    )) {
      cumulative += p.amount;
      const next = cumulativeShares(items, cumulative);
      next.forEach((value, k) => {
        const item = e.items[k];
        // Only the 2026 worksheet has verified field mappings. Keep the actual
        // payment date on its contribution even when it falls in an adjacent year.
        if (item.category === "homeRent" && rentEuerYear(item, p.date) !== rules.year) return;
        const line = category2026[item.category];
        if (typeof line === "number")
          euer(line, value.deductible - previous[k].deductible, p.date);
        euer(58, value.input - previous[k].input, p.date);
      });
      previous = next;
    }
  }
  return {
    items,
    total,
    vatDates,
    rentYears: [...rentYears],
    entries: reasons.size ? [] : entries,
    reasons: [...reasons],
    paid,
  };
}
export function directPreview(
  c: Pick<
    Classification,
    "kind" | "amount" | "reference" | "vatDate" | "vatMinor"
  >,
  r: Pick<BankTransaction, "date" | "currencyCode" | "amountMinor">,
  status: Expense["status"],
) {
  const { euer, vat, entries } = collector();
  const hold = (reason: Message) => ({ entries: [] as Field[], reason });
  if (c.kind === "transfer") return { entries, reason: null };
  if (!supported(r.date) || (c.vatDate && !supported(c.vatDate)))
    return hold(unknown);
  if (r.currencyCode !== "EUR") return hold(foreign);
  if (c.kind === "personal" || c.kind === "personalTax")
    euer(r.amountMinor > 0 ? 108 : 107, c.amount, r.date);
  else if (c.kind === "tax") {
    if (nearBoundary(r.date)) return hold(yearEnd);
    if (!c.reference)
      return hold(
        "Enter the supporting document reference for this transaction.",
      );
    euer(r.amountMinor < 0 ? 59 : 18, c.amount, r.date);
  } else if (c.kind === "small") {
    if (r.amountMinor < 0 || status !== "SMALL_BUSINESS" || c.vatMinor)
      return hold(check);
    if (nearBoundary(r.date)) return hold(yearEnd);
    if (!c.reference.trim())
      return hold(
        "Enter the supporting document reference for this transaction.",
      );
    euer(12, c.amount, r.date);
  } else if (
    c.kind === "other" ||
    c.kind === "refund" ||
    r.amountMinor < 0 ||
    status !== "REGULAR"
  )
    return hold(check);
  else {
    if (!c.reference || !c.vatDate)
      return hold("Check the document and VAT reporting period.");
    if (nearBoundary(r.date)) return hold(yearEnd);
    if (c.kind === "standard" || c.kind === "reduced") {
      const rate = rules[c.kind];
      if (
        !c.vatMinor ||
        c.vatMinor >= c.amount ||
        Math.abs(ratio(c.amount, rate, 10000 + rate) - c.vatMinor) > 1
      )
        return hold("Check the VAT amount and category.");
      euer(15, c.amount - c.vatMinor, r.date);
      euer(17, c.vatMinor, r.date);
      vat(c.kind, c.amount - c.vatMinor, c.vatDate);
    } else {
      if (c.vatMinor) return hold(check);
      euer(16, c.amount, r.date);
      vat(c.kind, c.amount, c.vatDate);
    }
  }
  return { entries, reason: null };
}
// Restrict GBP to one documented business receipt converted in full. Three
// distinct clocks: access to the funds, VAT period, and actual exchange.
function sterlingPreview(
  invoice: SalesInvoice,
  p: Payment,
  c: Conversion,
  kind: "standard" | "reduced" | "eu" | "export" | "domestic",
) {
  const { entries, vat, euer } = collector();
  const hold = (reason: Message) => ({ entries: [] as Field[], reason });
  if (invoice.status !== "REGULAR") return hold(unsupportedSale);
  if (!supported(invoice.serviceDate) || (c.vatDate && !supported(c.vatDate)))
    return hold(unknown);
  if (c.fee === null) return hold("Check the conversion fee before completing tax review.");
  if ((nearBoundary(p.date) || nearBoundary(c.date)) && !c.oneOff)
    return hold("Check whether this invoice payment was due on a regular schedule.");
  const income = c.valuations.find((v) => v.purpose === "income");
  const tax = c.valuations.find((v) => v.purpose === "vat");
  if (
    !income ||
    !valuationSchema.safeParse(income).success ||
    income.currency !== "GBP" ||
    income.date !== p.date
  )
    return hold(
      "Enter the GBP receipt rate and source for the payment date under EÜR valuation.",
    );
  if (
    !c.vatDate ||
    ![invoice.serviceDate, p.date].some(
      (day) => day.slice(0, 7) === c.vatDate!.slice(0, 7),
    ) ||
    (kind === "eu" && c.vatDate.slice(0, 7) !== invoice.serviceDate.slice(0, 7))
  )
    return hold(
      "Set the VAT reporting month for the service or, where permitted, receipt. EU B2B services use the service month.",
    );
  if (
    !tax ||
    !valuationSchema.safeParse(tax).success ||
    tax.currency !== "GBP" ||
    tax.date.slice(0, 7) !== c.vatDate.slice(0, 7)
  )
    return hold(
      "Enter the VAT rate and source for the reporting month under VAT valuation.",
    );
  let proceeds, base, before;
  const net = invoice.lines.reduce((a, l) => a + l.net, 0);
  try {
    proceeds = euros(p.amount, income);
    base = euros(net, tax);
    before = settlement(
      p.amount,
      "GBP",
      "EUR",
      c.rate,
      c.fee,
      c.feeCurrency,
    ).before;
  } catch {
    return hold("Check the amount and rate.");
  }
  if ([proceeds, base, before].some((v) => !v || v > maxBankAmount))
    return hold("Check the amount and rate.");
  if (!c.fxReviewed)
    return hold(
      "Verify the receipt, both valuations and attribution of the full conversion before confirming.",
    );
  if (kind === "standard" || kind === "reduced") {
    const receivedNet = ratio(proceeds, net, p.amount);
    euer(15, receivedNet, p.date);
    euer(17, proceeds - receivedNet, p.date);
  } else euer(16, proceeds, p.date);
  vat(kind, base, c.vatDate);
  const difference = before - proceeds;
  if (difference) {
    euer(difference > 0 ? 16 : 61, Math.abs(difference), c.date);
    entries.at(-1)!.difference = true;
  }
  return { entries, reason: null };
}
// Matching proves payment, while posting needs a separately reviewed tax date.
// Use the original invoice lines, never the post-fee bank credit.
export function invoicePreview(
  invoice: SalesInvoice,
  payment: Payment,
  conversion: Conversion,
  bankCurrency: BankTransaction["currencyCode"],
  before = 0,
) {
  const entries: Field[] = [];
  const hold = (reason: Message) => ({ entries: [] as Field[], reason });
  if (
    !supported(invoice.date) ||
    !supported(payment.date) ||
    !supported(conversion.date)
  )
    return hold(unknown);
  if (conversion.fee === null) return hold("Check the conversion fee before completing tax review.");
  if (
    payment.currency !== "EUR" &&
    (payment.currency !== "GBP" || bankCurrency !== "EUR")
  )
    return hold(foreign);
  if (payment.date < invoice.date)
    return hold("Check advance payments separately.");
  if (
    invoice.currency !== payment.currency ||
    before < 0 ||
    payment.amount <= 0 ||
    before + payment.amount > invoice.total ||
    (payment.currency !== "EUR" && payment.amount !== invoice.total) ||
    !invoice.lines.length ||
    invoice.lines.reduce((a, l) => a + l.net + l.vat, 0) !== invoice.total
  )
    return hold(check);
  // Difference of cumulative shares conserves every line and VAT cent.
  const weights = invoice.lines.map((l) => ({ gross: l.net + l.vat }));
  const start = distribute(weights, before),
    end = distribute(weights, before + payment.amount);
  for (const [k, line] of invoice.lines.entries()) {
    const kind =
      line.reason === "REVERSE_CHARGE_EU"
        ? "eu"
        : line.reason === "REVERSE_CHARGE_DOMESTIC"
          ? "domestic"
          : line.reason === "OUTSIDE_GERMANY"
            ? "export"
            : line.reason === "SMALL_BUSINESS" && invoice.country === "DE"
              ? "small"
              : !line.reason && line.rate === 1900
                ? "standard"
                : !line.reason && line.rate === 700
                  ? "reduced"
                  : null;
    if (payment.currency === "GBP") {
      if (
        !kind ||
        kind === "small" ||
        invoice.lines.some(
          (l) => l.reason !== line.reason || l.rate !== line.rate || l.net <= 0,
        )
      )
        return hold(unsupportedSale);
      return sterlingPreview(invoice, payment, conversion, kind);
    }
    if (!kind || line.net <= 0) return hold(check);
    const preview = directPreview(
      {
        kind,
        amount: line.net + line.vat,
        reference: invoice.number,
        vatDate: conversion.vatDate,
        vatMinor: line.vat,
      },
      {
        date: payment.date,
        currencyCode: payment.currency,
        amountMinor: payment.amount,
      },
      invoice.status,
    );
    if (preview.reason) return hold(preview.reason);
    const gross = end[k] - start[k];
    if (!gross) continue;
    const tax =
      ratio(end[k], line.vat, weights[k].gross) -
      ratio(start[k], line.vat, weights[k].gross);
    // directPreview validates the original line. Only the receipt share is posted.
    for (const entry of preview.entries)
      entries.push({
        ...entry,
        amount: entry.form === "EÜR" && entry.line === 17 ? tax : gross - tax,
      });
  }
  return { entries, reason: null };
}
// Preserve historical confirmations. Ask for review if a changed rule can
// affect a previously confirmed posting, without rewriting the saved record.
export function currentConfirmation(d: Draft) {
  const { expense: e, payments } = d;
  return (
    e.confirmed &&
    (e.rule === rules.id ||
      (e.rule === "DE-2026.1" &&
        !e.items.some((i) => category2026[i.category] === 42) &&
        !payments.some((p) => p.amount < e.total)))
  );
}
export type TaxSource = { kind: "expense" | "bank"; id: string; label: string };
type Contribution = TaxSource & {
  date: string;
  amount: number;
  difference?: boolean;
};
export function inVatPeriod(date: string, period: string) {
  const month = date.slice(5, 7);
  return (
    !period ||
    period === (period.startsWith("Q") ? "Q" + Math.ceil(+month / 3) : month)
  );
}
export type TaxReview = TaxSource & {
  date: string;
  years: number[];
  reasons: Message[];
};
export function summary(data: Finance, period: string) {
  const b = data.ledger;
  const fields = new Map<string, Field & { contributions: Contribution[] }>();
  const pending = new Map<string, TaxReview>();
  const rentYears = new Set<number>();
  // Combine reasons for saved records across all affected tax years.
  // The unallocated part of a statement row belongs to Bank alone.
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
  function include(entries: Field[], source: TaxSource) {
    for (const e of entries) {
      if (e.form === "UStVA" && !inVatPeriod(e.date, period)) continue;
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
    if (p.reason || !c.confirmed)
      review(source, [p.reason ?? "Awaiting confirmation"], row.date, [
        c.vatDate,
      ]);
    else include(p.entries, source);
  }
  const balances = invoiceBalances(b);
  const invoices = new Map(data.invoices.map((i) => [i.id, i]));
  const conversions = new Map(b.conversions.map((c) => [c.paymentId, c]));
  const payments = new Map(b.payments.map((p) => [p.id, p]));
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
    if (conversion.confirmed && !result.reason) include(result.entries, source);
    else
      review(
        source,
        [
          result.reason ??
            "Review the sale, tax period and valuations separately.",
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
