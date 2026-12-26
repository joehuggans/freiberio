/**
 * @file DE-2026.2 preview engine for purchases, direct bank classifications and
 * invoice payments. Outputs dated contributions, never filings. For BMF and ELSTER
 * sources and unverified assumptions see
 * docs/accounting.md#form-definitions-and-assumptions.
 */

import { covers } from "./tax-rules";
import { category2026, rules2026 as rules, vatLines } from "./rules-2026";
import { ratio, euros, settlement, valuationSchema } from "./exchange";
import { maxBankAmount } from "./bank";
import {
  evidence,
  exemptFee,
  feeCategory,
  progress,
  type Asset,
  type Draft,
  type Expense,
  type Finance,
  type Item,
  type Classification,
  type SalesInvoice,
  type Conversion,
  type Payment,
} from "./ledger";
import type { Message } from "./i18n";
import type { BankTransaction } from "./bank";

export const revision = rules.id;
export const collectedVatLine = 17;

const supported = (date: string) => covers(rules, date);

/**
 * Group self-assessed VAT choices for the form and preview. Membership alone does not
 * establish a supported posting.
 */
export function isReverse(v: Item["vat"]) {
  return v === "eu" || v === "outside" || v === "domestic";
}

/**
 * Decide whether the item needs the input entitlement field under the expense’s saved
 * VAT status.
 */
export function inputVatApplies(item: Item, status: Expense["status"]) {
  return status === "REGULAR" &&
    (isReverse(item.vat) || item.vat === "standard" || item.vat === "reduced");
}

/**
 * Calculate one line’s gross, business share, recoverable input and cost in minor
 * units. This arithmetic can run on a draft that is still ineligible to post.
 */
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
  // 2026 preview, §§ 13b and 15 UStG. Reverse charge creates a liability
  // outside the supplier price. Deducting its input VAT from that price
  // would understate the expense. Eligibility is checked in expensePreview.
  const reverse = isReverse(i.vat) ? ratio(gross, rules.standard, 10000) : 0;
  // Both percentages use basis points. Apply them together to avoid
  // rounding away a cent between business use and input entitlement.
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

/**
 * Return only the fields affected by a category change. Preserve gross value when
 * switching to rent, and clear assumptions that no longer apply when leaving it.
 */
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

/**
 * Amounts for one purchase line before allocation across payments, including the
 * gross value used as its weight.
 */
type Impact = ReturnType<typeof impact>;

const part = (amount: number, weight: number, total: number) =>
  total ? ratio(amount, weight, total) : 0;

/**
 * Split cumulative payments across a balanced tree of item totals. Prefix sums give
 * each branch's gross weight. Round one child half up and assign the exact remainder
 * to the other. Both shares grow monotonically, so a later instalment cannot take a
 * cent back. Item order breaks ties.
 */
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

/**
 * Split each line’s paid share into cost, input VAT and private use.
 * @param paid - Total paid through this instalment in minor units. Subtract the prior
 *   result to get the postings for this payment alone.
 */
export function cumulativeShares(items: Impact[], paid: number) {
  const gross = distribute(items, paid);
  return items.map((item, k) => {
    const business = part(gross[k], item.business, item.gross);
    // Divide the business share into cost and residual input VAT. For
    // €9.99 of a €19.98 purchase at 19%, this assigns €8.40 to cost
    // and €1.59 to input VAT. The next instalment gets the other cent.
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

/**
 * Return the choices and thresholds for asset categories. Return null for ordinary
 * postings and categories requiring separate review. Eligibility still depends on the
 * item's circumstances.
 */
export function assetOptions(item: Item, e: Expense) {
  const k = category2026[item.category];
  if (typeof k === "number" || k === "review") return null;
  const it = k === "it" || k === "peripheral" || k === "software";
  // 2026, § 6(2) EStG. The thresholds use net acquisition value, while
  // the schedule below uses cost. Category eligibility is a product
  // assumption documented in docs/accounting.md.
  const { net } = impact(item, e.status);
  return {
    it,
    life: rules.life[k],
    register: net > rules.register,
    gwg: k !== "software" && k !== "peripheral" && net <= rules.gwg,
    standalone: k !== "peripheral",
  };
}

/**
 * Calculate annual depreciation and residual balances from the acquisition date.
 * @param cost - Depreciable basis in minor units after the input VAT calculation.
 */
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
  // 2026, § 7(1) EStG. Include the acquisition month. Rounding cumulative
  // depreciation keeps the final instalment equal to the remaining cost.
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

/**
 * Flag 22 December through 10 January for additional review. A date inside the window
 * alone cannot determine the recognition year.
 */
export function nearBoundary(day: string) {
  return day.slice(5) <= "01-10" || day.slice(5) >= "12-22";
}

/**
 * Only the fee generated for a single conversion has a fixed, linked payment. A
 * category label alone cannot establish that relationship.
 */
export function yearEndConversionFee({ expense, payments }: Draft) {
  const [payment] = payments;
  return payments.length === 1 && payment.method === "conversion" &&
    payment.amount === expense.total && payment.currency === expense.currency &&
    expense.items.length === 1 && expense.items[0].category === "conversion" &&
    nearBoundary(payment.date);
}

/**
 * The 2026 preview applies the timing test from § 11 EStG and BFH X R 2/21 to monthly
 * rent. A shift requires both payment and due date to fall in the same year-end
 * window (22 December through 10 January). A missing fact leaves the decision open
 * instead of defaulting to cash year.
 * @returns The recognition year or null when the editor must supply missing facts.
 */
export function rentEuerYear(item: Item, paidOn: string): number | null {
  if (!paidOn) return null;
  const paidYear = Number(paidOn.slice(0, 4));
  if (!nearBoundary(paidOn)) return paidYear;
  if (!item.rentPeriod || !item.rentDueDate) return null;
  // Name each window by its January year so a December payment can be compared with a
  // January due date across the calendar boundary.
  const januaryYear = paidOn.slice(5, 7) === "01" ? paidYear : paidYear + 1;
  const rentYear = Number(item.rentPeriod.slice(0, 4));
  if (
    (rentYear === januaryYear || rentYear === januaryYear - 1) &&
    item.rentDueDate >= `${januaryYear - 1}-12-22` &&
    item.rentDueDate <= `${januaryYear}-01-10`
  ) return rentYear;
  return paidYear;
}

/**
 * One dated contribution in euro cents. The printed line and electronic field number
 * have meaning only within their form.
 */
export type Field = {
  form: "EÜR" | "UStVA" | "USt 2 A";
  line: number;
  field: number;
  amount: number;
  date: string;
  difference?: boolean;
};

/**
 * A 2026 posting carries both its printed form line and its Kennzahl. Emit both VAT
 * forms from the same amount so summary() can filter the advance period without
 * dropping the amount from the annual return.
 */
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

/**
 * Only a fee paid from a linked GBP receipt into EUR qualifies. The euro equivalent
 * is the difference of the two rounded settlement legs, so a half-cent on the
 * principal never becomes a second exchange gain or loss.
 * @returns Eligible euro-cent amounts keyed by the generated fee expense ID.
 */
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

/**
 * 2026 preview, §§ 15 and 13b(1)–(2) UStG. Ordinary input VAT waits for supply and
 * invoice receipt. For the supported non-EU service, cap the invoice date at the end
 * of the month after supply. See docs/business-rules.md.
 */
function expenseVatDay(e: Expense, vat: Item["vat"]) {
  if (!e.serviceDate) return null;
  if (!isReverse(vat))
    return e.received ? [e.received, e.serviceDate].sort()[1] : null;
  if (vat === "eu") return e.serviceDate;
  if (!e.date) return null;
  const limit = new Date(e.serviceDate + "T00:00:00Z");
  if (!Number.isFinite(limit.getTime())) return null;
  // Day zero of the second following month gives the last day of the first, including
  // 29 February in a leap year.
  limit.setUTCMonth(limit.getUTCMonth() + 2, 0);
  return [e.date, limit.toISOString().slice(0, 10)].sort()[0];
}

/**
 * Return a candidate day only when the relevant lines agree on one month and their
 * required dates are known. With no applicable VAT line there is no suggestion.
 */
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

/**
 * Evaluate the entire draft, including evidence, dated payments and assets.
 * @param feeValue - Euro cents established by conversionFees for a linked charge.
 * @param statement - Qualifying proof from feeStatementIndex, when available.
 * @returns Totals and review reasons even when an issue suppresses all postings.
 */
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
    // Subtract successive cumulative shares. Rounding each payment on
    // its own would make the total depend on the number of instalments.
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
        // Asset principal was already handled by the schedule above.
        // Its paid input VAT still belongs on 2026 EÜR line 58.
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
    revision,
    rentYears: [...rentYears],
    // Confirmation covers the whole bill. A blocked item must also
    // suppress postings collected from earlier, individually valid items.
    entries: reasons.size ? [] : entries,
    reasons: [...reasons],
    paid,
  };
}

/**
 * Translate a direct classification into 2026 form contributions or a blocking
 * reason. A transfer can reconcile a statement row without posting income or cost.
 */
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
  if (!supported(r.date) || (c.vatDate && !supported(c.vatDate)))
    return hold(unknown);
  if (c.kind === "transfer") return { entries, reason: null };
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
    // The 2026 EUR path accepts a manually chosen period within the year.
    // It does not check the month against service or payment as the GBP
    // path does. See docs/codebase-review.md#financial-decisions.
    if (!c.reference || !c.vatDate)
      return hold("Check the document and VAT reporting period.");
    if (nearBoundary(r.date)) return hold(yearEnd);
    if (c.kind === "standard" || c.kind === "reduced") {
      const rate = rules[c.kind];
      // The 2026 preview accepts a one-cent difference from VAT calculated on the
      // full gross amount. Treat this tolerance as an application rule pending
      // independent review.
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

/**
 * Evaluate one GBP receipt converted in full. Keep receipt valuation, VAT period and
 * exchange date separate. The gain and loss mappings are product assumptions awaiting
 * independent review.
 */
function sterlingPreview(
  invoice: SalesInvoice,
  p: Payment,
  c: Conversion,
  kind: "standard" | "reduced" | "eu" | "export" | "domestic",
) {
  const { entries, vat, euer } = collector();
  const hold = (reason: Message) => ({ entries: [] as Field[], reason });
  if (invoice.status !== "REGULAR") return hold(unsupportedSale);
  if (!supported(invoice.serviceDate))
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
    // Keep gross value on receipt, net VAT base for the reporting month
    // (§ 16(6) UStG) and pre-fee exchange proceeds separate. The 2026
    // EÜR valuation method still needs independent review.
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
  // Compare before fees because the fee has its own expense. The 2026
  // gain/loss line choices are assumptions requiring independent review
  // (docs/accounting.md, “Confirming a GBP receipt in 2026”).
  const difference = before - proceeds;
  if (difference) {
    euer(difference > 0 ? 16 : 61, Math.abs(difference), c.date);
    entries.at(-1)!.difference = true;
  }
  return { entries, reason: null };
}

/**
 * Matching proves payment, while posting needs a separately reviewed tax date. Use
 * the original invoice lines, never the post-fee bank credit.
 * @param before - Cumulative minor units allocated to this invoice before this
 *   payment. The order determines which share receives a rounding cent.
 */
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
  if (conversion.vatDate && !supported(conversion.vatDate)) return hold(unknown);
  if (conversion.fee === null) return hold("Check the conversion fee before completing tax review.");
  // This gate uses the invoice payment currency. An EUR invoice credited
  // to a foreign bank balance still takes the ordinary EUR path below.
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
              : !line.reason && line.rate === rules.standard
                ? "standard"
                : !line.reason && line.rate === rules.reduced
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
    // Apportion the issued VAT itself. Recomputing VAT on each small
    // receipt can make the settled invoice differ from its frozen total.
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

/**
 * Preserve historical confirmations. Ask for review if a changed rule can affect a
 * previously confirmed posting, without rewriting the saved record.
 */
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

/**
 * Sum only profit-relevant EÜR lines. Return null if no such line was posted,
 * distinguishing no entries from a zero result.
 */
export function businessTotals(entries: Field[]) {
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

/**
 * Estimate VAT from already grouped fields for one form. Supplying individual
 * contributions would lose repeated fields.
 * @param column - Zero selects UStVA codes and one selects annual USt 2 A codes.
 */
export function vatTotals(entries: Field[], column: 0 | 1) {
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
