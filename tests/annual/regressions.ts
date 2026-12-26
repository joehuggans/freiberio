/**
 * @file Targeted variations on annual practice data. Change selected facts and check
 * that the corresponding financial assertions detect the difference.
 */

import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { originalInputs } from "./suite";
import { finance } from "../../src/lib/ledger-validation";
import { bankBalances, draftOf, invoiceBalances } from "../../src/lib/ledger";
import type { DraftInvoice } from "../../src/lib/invoices";
import { initialReview, prepareDocument } from "../../src/lib/invoice-issue";
import { prepareAdjustment } from "../../src/lib/invoice-adjustment";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";
import { profileOn } from "../../src/lib/profile-history";
import { rulesForYear } from "../../src/lib/tax-rules";
import { writeData } from "../../src/lib/vault/data";
import { annualBalance, taxOverview } from "../../src/lib/tax-overview";
import { replay } from "./replay";
import { runScenario } from "./run-scenario";
import {
  movePurchase, parseActivities, parseResults, validatePair, withExtraTransactions,
  type AnnualCase, type ScenarioInput,
} from "./scenario";
import { sources } from "./expected-sources";
import type { ExpenseTest } from "./expense-coverage";
import { checkPurchases, checkSettled, compareFields, compareSources, yearChecks } from "./checks";

/**
 * Each mutation starts from the same resolved inputs as this year's financial and
 * browser replay.
 */
export function registerRegressions(item: AnnualCase, expenseTest: ExpenseTest) {
  const { profile } = item.expected;
  function editedCalendar(edit: (input: ScenarioInput) => void) {
    const { calendar } = originalInputs(item.expected);
    edit(calendar);
    return parseActivities(calendar);
  }
  switch (profile) {
    case "architect": return architectChecks(item, editedCalendar, expenseTest);
    case "consulting-engineer": return engineerChecks(item, editedCalendar);
    case "web-developer": return developerChecks(item, editedCalendar);
    case "translator": return translatorChecks(editedCalendar);
    case "journalist": return journalistChecks(item, editedCalendar);
    case "artist": return artistChecks(item, editedCalendar);
    case "interpreter": return interpreterChecks(item, editedCalendar);
    case "lawyer": return lawyerChecks(item, editedCalendar);
    case "patent-attorney": return patentChecks(item, editedCalendar);
    case "tax-adviser": return adviserChecks(item, editedCalendar);
    case "physician": return physicianChecks(item, expenseTest);
  }
}

function shiftCent(amount: number, cents: 1 | -1) {
  return (Math.round(amount * 100) + cents) / 100;
}

type Edit = (edit: (input: ScenarioInput) => void) => AnnualCase["scenario"];

// Continue from the restored December books before advancing into January.
async function decemberBooks(t: TestContext, item: AnnualCase) {
  t.mock.timers.enable({ apis: ["Date"] });
  const calendar = { ...item.scenario, activities: item.scenario.activities.slice(0, -1) };
  const book = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
  yearChecks(item).checkYear(book.data);
  return book;
}

function lawyerChecks(item: AnnualCase, editedCalendar: Edit) {
  test("grouped credits require distinct invoices, a balanced split and matching journal entries", () => {
    assert.throws(() => editedCalendar(({ activities }) => {
      const first = activities.filter((a) => a.action === "receive-payment").find((a) => a.parts)!;
      first.parts![0].amount = shiftCent(first.parts![0].amount, 1);
    }), /Split the EUR credit exactly/);
    assert.throws(() => editedCalendar(({ activities }) => {
      const first = activities.filter((a) => a.action === "receive-payment").find((a) => a.parts)!;
      first.parts![1].invoice = first.parts![0].invoice;
    }), /distinct invoices/);
    const { journal } = originalInputs(item.expected);
    delete journal.months[2].invoices[1].payments[0].grouped;
    assert.throws(() => parseResults(journal), /Missing grouped invoice for combined-3/);
  });

  test("a grouped credit cannot move a cent onto a fully covered invoice", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ activities }) => {
      const parts = activities.filter((a) => a.action === "receive-payment").find((a) => a.reference === "combined-3")!.parts!;
      parts[0].amount = shiftCent(parts[0].amount, 1);
      parts[1].amount = shiftCent(parts[1].amount, -1);
    });
    await assert.rejects(runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) }),
      /match-payment .*Check payment amounts/);
  });

  test("reversing one lawyer allocation preserves the other invoice and its tax contributions", async (t) => {
    const book = await decemberBooks(t, item);
    const bankId = book.data.transactions!.find((r) => r.externalId === "combined-3")!.id;
    const [retained, reversed] = item.expected.months[2].invoices;
    const [kept] = retained.payments, [removed] = reversed.payments;
    const gross = removed.net + removed.vat;
    const invoice = book.data.invoices.find((i) => i.issued?.number === reversed.invoice)!;
    const paymentId = book.data.ledger!.allocations.find((a) => a.target === invoice.id)!.paymentId;
    book.save("bank", { action: "reverse", bankId, paymentId });
    await book.restore();
    const ledger = book.data.ledger!;
    assert.equal(bankBalances(ledger).get(bankId), kept.net + kept.vat);
    assert.equal(invoiceBalances(ledger).balance(invoice.id, gross).outstanding, gross);
    const report = taxOverview(finance(book.data), "Q1", item.expected.year);
    assert.equal(report.period?.totals?.net, item.expected.periods.Q1.net - removed.vat);
    assert.equal(report.income.totals?.income, item.expected.income.totals.income - gross);
    assert.ok(report.incomplete);
    yearChecks(item).checkPeriod(book.data, "Q2");
  });

  test("cancelling and replacing a paid lawyer invoice retains the credit and withholds the balance", async (t) => {
    const book = await decemberBooks(t, item);
    const bill = item.expected.months[11].invoices[1];
    const gross = bill.payments[0].net + bill.payments[0].vat;
    const original = book.data.invoices.find((i) => i.issued?.number === bill.invoice)!;
    const document = prepareAdjustment(original, book.data.businessProfile!.numbering!, [], {
      id: crypto.randomUUID(), kind: "replace", reason: "Correct scope of opinion", address: "",
    });
    book.save("invoices", { action: "adjust", id: original.id, document, confirmed: true, received: gross, reuse: true, format: "pdf" });
    const draft = book.data.invoices.find((i) => i.replacementOf === original.id) as DraftInvoice;
    await book.issue(draft);
    await book.restore();
    const { balance } = invoiceBalances(book.data.ledger!);
    assert.equal(balance(original.id, gross).credit, gross);
    assert.equal(balance(draft.id, gross).outstanding, gross);
    assert.deepEqual(book.data.invoices.find((i) => i.id === original.id)?.issued, original.issued);
    const report = taxOverview(finance(book.data), "Q4", item.expected.year);
    assert.deepEqual(report.income.totals, item.expected.income.totals);
    assert.equal(annualBalance(report, "0").balance, null);
  });
}

function patentChecks(item: AnnualCase, editedCalendar: Edit) {
  const { year, advance } = item.reference;
  test("unmatched review purchases and refunds without a VAT period fail before replay", () => {
    const { scenario, expected, reference } = item;
    const changed = structuredClone(expected);
    changed.reviews[0].category = "software";
    assert.throws(() => validatePair("patent-attorney-" + expected.year + ".yaml", scenario, changed, reference),
      /review purchase references and categories/);
    assert.throws(() => editedCalendar(({ activities }) => {
      delete activities.find((a) => a.action === "pay-tax")!.period;
    }), /Specify the VAT period/);
  });

  test("the patent attorney cannot substitute February's VAT quote for January's missing quote", () => {
    assert.throws(() => editedCalendar(({ vatGbpPerEur }) => {
      delete vatGbpPerEur![year + "-01"];
    }), new RegExp("VAT quote for " + year + "-01"));
  });

  test("the patent attorney's bank rate cannot replace the earlier service valuation", async (t) => {
    const book = await decemberBooks(t, item);
    const sale = item.expected.months[0].invoices[0].payments[0];
    const first = book.data.ledger!.conversions.find((c) => c.vatDate === sale.vatDate)!;
    const request = { action: "reviewSale", id: first.id, vatDate: first.vatDate,
      valuations: first.valuations.filter((v) => v.purpose !== "vat") };
    assert.throws(() => book.save("bank", { ...request, confirmed: true, fxReviewed: true }), /Check payment amounts/);
    book.save("bank", { ...request, confirmed: false });
    await book.restore();
    const report = taxOverview(finance(book.data), "Q1", item.expected.year);
    assert.equal(report.pending.length, 1);
    assert.match(report.pending[0].reasons.join(" "), /VAT rate and source/);
    assert.equal(annualBalance(report, "0").balance, null);
    assert.equal(report.income.totals?.income, item.expected.income.totals.income - sale.conversion!.incomeEur);
    assert.equal(report.period?.fields.find((f) => f.field === advance.outside)?.amount,
      item.expected.periods.Q1.fields[advance.outside] - sale.conversion!.vatBaseEur);
  });
}

function adviserChecks(item: AnnualCase, editedCalendar: Edit) {
  const { year } = item.expected;
  test("reopening the tax adviser's June backup in January preserves both addresses and the first six months", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const copies: Array<() => Promise<WorkspaceBackup>> = [];
    const book = await runScenario(item.scenario, {
      advance: (utc) => t.mock.timers.setTime(utc),
      keepBackup: (reopen) => copies.push(reopen),
    });
    assert.equal(copies.length, 2);
    const earlier = await copies[0]();
    assert.equal(profileOn(earlier.businessProfile!, year + "-06-30").addressLine1, "Musterweg 14");
    assert.equal(profileOn(earlier.businessProfile!, year + "-07-01").addressLine1, "Testallee 28");
    const checks = yearChecks(item);
    checks.checkMonth(earlier, 6);
    checks.checkPeriod(earlier, "Q1");
    checks.checkYear(book.data);
  });

  test("the tax adviser's January rent needs evidence of the year-end allocation", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ activities }) => {
      const rent = activities.filter((a) => a.action === "purchase").find((a) => a.reference === "homeRent-1")!;
      delete rent.rentDueDate;
    });
    await assert.rejects(runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) }),
      /Enter the rent period and due date/);
  });

  test("the tax adviser's December invoice paid in January stays outside December receipts", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ activities }) => {
      const keep = activities.filter((a) => !("reference" in a && a.reference === "credit-12"));
      activities.splice(0, activities.length, ...keep);
    });
    const book = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
    const bill = item.expected.months[11].invoices[0];
    const [payment] = bill.payments;
    const gross = payment.net + payment.vat;
    const date = (year + 1) + "-01-11";
    const invoice = book.data.invoices.find((i) => i.issued?.number === bill.invoice)!;
    assert.equal(invoiceBalances(book.data.ledger).balance(invoice.id, gross).outstanding, gross);
    const csv = "Date;Description;Amount;Currency;Transaction ID\n" + date + ";December advice;" + gross / 100 + ";EUR;late";
    book.importCsv(csv, calendar.business.bankAccount, 0);
    const bankId = book.data.transactions!.find((r) => r.externalId === "late")!.id;
    book.save("bank", { action: "allocate", bankId, date, parts: [{ invoiceId: invoice.id, amount: gross }] });
    await book.restore();
    const report = taxOverview(finance(book.data), "Q4", item.expected.year);
    assert.equal(report.income.totals?.income, item.expected.income.totals.income - gross);
    assert.equal(report.period?.totals?.net, item.expected.periods.Q4.net - payment.vat);
    assert.equal(report.pending.length, 1);
    assert.equal(annualBalance(report, "0").balance, null);
    if (!rulesForYear(year + 1)) {
      const next = taxOverview(finance(book.data), "Q1", year + 1);
      assert.equal(next.income.totals, null);
      assert.equal(next.annual, null);
      assert.throws(() => book.save("bank", {
        action: "reviewSale", id: book.data.ledger!.conversions.at(-1)!.id,
        confirmed: true, vatDate: date, valuations: [],
      }), /No verified rules/);
    }
  });
}

function physicianChecks(item: AnnualCase, expenseTest: ExpenseTest) {
  expenseTest("changing the physician's chamber bill to other exempt status withdraws its deduction", async (t) => {
    const book = await decemberBooks(t, item);
    const ledger = book.data.ledger!;
    const expense = ledger.expenses.find((e) => e.reference === "chamber-1")!;
    const update = {
      action: "expense", ...draftOf(ledger, expense), documents: [],
      expense: { ...expense, status: "OTHER_EXEMPT" },
    };
    assert.throws(() => book.save("bank", { ...update, confirm: "confirm" }), /Check your VAT status/);
    book.save("bank", { ...update, confirm: "review" });
    await book.restore();
    assert.throws(() => book.save("bank", { action: "confirm", ids: [expense.id] }), /Check your VAT status/);
    const report = taxOverview(finance(book.data), "Q1", item.expected.year);
    assert.deepEqual(report.pending.map((p) => p.reasons), [["Check your VAT status."]]);
    assert.equal(report.income.totals?.profit, item.expected.income.totals.profit +
      item.expected.purchases.find((p) => p.source === "chamber-1")!.deduction);
    assert.equal(annualBalance(report, "0").balance, null);
    return { review: expense.items[0].category };
  });

  test("the physician's exempt and mixed invoices stay wholly outside the tax preview", async (t) => {
    const book = await decemberBooks(t, item);
    const client = book.data.clients[0];
    const exempt = {
      description: "Fictional exempt medical service", quantity: "1", unit: "ITEM", unitRate: "100",
      entries: [], vatRate: "0", vatReason: "EXEMPT", vatReasonText: "§ 4 Nr. 14 UStG",
    };
    const taxable = {
      description: "Separate expert opinion", quantity: "1", unit: "ITEM", unitRate: "200",
      entries: [], vatRate: String(item.scenario.business.invoiceVatPercent),
    };
    for (const [index, lines] of [[exempt], [exempt, taxable]].entries()) {
      book.save("invoices", { action: "save", clientId: client.id, currencyCode: "EUR", lines });
      const draft = book.data.invoices.find((i) => !i.issued) as DraftInvoice;
      const profile = book.data.businessProfile!;
      const date = item.expected.year + "-12-31";
      const review = { ...initialReview(draft, profile, "de"), from: date, to: date };
      book.save("invoices", {
        action: "issue", id: draft.id, version: draft.version, review, confirmed: true,
        document: prepareDocument(draft, { profile, customer: client }, review),
      });
      const amount = index ? 30000 + 200 * item.reference.rates.standard : 10000;
      const csv = "Date;Description;Amount;Currency;Transaction ID\n" +
        date + ";Payment;" + amount / 100 + ";EUR;example-" + index;
      book.importCsv(csv, item.scenario.business.bankAccount, 0);
      const bankId = book.data.transactions!.find((r) => r.externalId === "example-" + index)!.id;
      book.save("bank", { action: "allocate", bankId, date, parts: [{ invoiceId: draft.id, amount }] });
      const id = book.data.ledger!.conversions.at(-1)!.id;
      assert.throws(() => book.save("bank", { action: "reviewSale", id, confirmed: true, vatDate: date, valuations: [] }),
        /Check payment amounts/);
    }
    await book.restore();
    const report = taxOverview(finance(book.data), "Q4", item.expected.year);
    assert.deepEqual(report.pending.map((p) => p.reasons), [["Check the tax treatment."], ["Check the tax treatment."]]);
    assert.deepEqual(report.income.totals, item.expected.income.totals);
    assert.deepEqual(report.annual?.totals, item.expected.annual!.totals);
    assert.equal(annualBalance(report, "0").balance, null);
    yearChecks(item).checkPeriod(book.data, "Q4");
  });
}

function translatorChecks(editedCalendar: Edit) {
  test("the translator needs both VAT IDs and distinct treatment for Austrian and UK clients", () => {
    assert.throws(() => editedCalendar(({ business }) => {
      delete business.vatId;
    }), /both VAT IDs/);
    assert.throws(() => editedCalendar(({ clients }) => {
      delete clients.find((client) => client.countryCode === "AT")!.vatId;
    }), /both VAT IDs/);
    for (const reason of ["REVERSE_CHARGE_EU", "OUTSIDE_GERMANY"]) {
      assert.throws(() => editedCalendar(({ activities }) => {
        const draft = activities.filter((a) => a.action === "draft-invoice").find((a) => a.vatReason === reason)!;
        draft.vatReason = reason === "REVERSE_CHARGE_EU" ? "OUTSIDE_GERMANY" : "REVERSE_CHARGE_EU";
      }), /correct VAT treatment/);
    }
  });
}

function journalistChecks(journalist: AnnualCase, editedCalendar: Edit) {
  test("claiming the entire June internet bill changes the journalist's input VAT and profit", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ activities }) => {
      const purchases = activities.filter((a) => a.action === "purchase");
      purchases.find((a) => a.reference === "internet-6")!.businessPercent = 100;
    });
    const { data } = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
    const report = taxOverview(finance(data), "Q2", calendar.year);
    // The journal contains the deductible half. Claiming the other half doubles it.
    const half = journalist.expected.purchases.find((p) => p.source === "internet-6")!;
    const field = journalist.reference.advance.input;
    assert.equal(report.period?.totals?.input, journalist.expected.periods.Q2.fields[field] + half.inputVat);
    assert.equal(report.income.totals?.profit, journalist.expected.income.totals.profit - half.deduction - half.inputVat);
    const checks = yearChecks(journalist);
    checks.checkPeriod(data, "Q1");
    assert.throws(() => checks.checkPeriod(data, "Q2"),
      new RegExp("Q2 UStVA Kz " + field + " .*difference " + half.inputVat + " cents"));
  });
}

function artistChecks(artist: AnnualCase, editedCalendar: Edit) {
  test("a shorter useful life changes the artist's July depreciation without changing VAT", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ activities }) => {
      const purchases = activities.filter((a) => a.action === "purchase");
      const asset = purchases.find((a) => a.reference === "equipment-7")!.asset!;
      asset.years = 3;
      asset.basis = "Fictional three-year service life";
    });
    const { data } = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
    const report = taxOverview(finance(data), "Q4", calendar.year);
    assert.deepEqual(report.annual?.totals, artist.expected.annual!.totals);
    // Three years instead of six doubles this journal's first half-year deduction.
    const row = artist.expected.purchases.find((p) => p.source === "equipment-7")!;
    assert.equal(report.income.totals?.profit, artist.expected.income.totals.profit - row.deduction);
    const checks = yearChecks(artist);
    checks.checkPeriod(data, "Q3");
    assert.equal(checks.checkPeriod(data, "Q4")?.net, artist.expected.periods.Q4.net);
    assert.throws(() => checks.checkYear(data),
      new RegExp("EÜR Kz " + row.field + " .*difference " + row.deduction + " cents"));
  });
}

function interpreterChecks(item: AnnualCase, editedCalendar: Edit) {
  test("the domestic interpreter calendar rejects output VAT and VAT dates", () => {
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "draft-invoice")!.vatPercent = item.reference.rates.standard;
    }), /correct VAT treatment/);
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "confirm-sale")!.vatDate = item.expected.year + "-01-20";
    }), /whether a VAT date applies/);
  });
}

function developerChecks(developer: AnnualCase, editedCalendar: Edit) {
  const { year, income: fields, advance, annual } = developer.reference;
  test("the web developer uses one net EUR credit per UK invoice with a separately entered GBP charge", () => {
    const { business, clients, activities } = developer.scenario;
    assert.equal(business.billingCurrency, "GBP");
    assert.ok(clients.every((client) => client.countryCode === "GB"));
    assert.equal(business.invoiceVatReason, "OUTSIDE_GERMANY");
    assert.ok(activities.every((a) => !("account" in a) || !a.account || a.account === business.bankAccount));
    const invoices = developer.expected.months.flatMap((m) => m.invoices);
    assert.equal(invoices.length, 12);
    for (const invoice of invoices) {
      assert.equal(invoice.currency, "GBP");
      assert.equal(invoice.payments.length, 1);
      assert.equal(invoice.payments[0].account, business.bankAccount);
      assert.ok(invoice.payments[0].conversion);
    }
    assert.throws(() => editedCalendar(({ activities }) => {
      delete activities.find((a) => a.action === "match-payment")!.feeGbp;
    }), /GBP fee/);
    assert.throws(() => editedCalendar(({ vatGbpPerEur }) => {
      delete vatGbpPerEur![year + "-01"];
    }), new RegExp("VAT quote for " + year + "-01"));
    assert.throws(() => editedCalendar(({ vatGbpPerEur }) => {
      vatGbpPerEur![(year - 1) + "-01"] = "0.8500";
    }), new RegExp("Unexpected GBP per EUR VAT quote for " + (year - 1) + "-01"));
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.splice(activities.findIndex((a) => a.action === "confirm-fee"), 1);
    }), /Confirm the conversion fee separately/);
  });

  test("a one-penny fee error changes gross income and expenses even with the same EUR credit and profit", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ activities }) => {
      const payment = activities.find((a) => a.action === "match-payment")!;
      payment.feeGbp = shiftCent(payment.feeGbp!, 1);
    });
    const { data } = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
    const report = taxOverview(finance(data), "Q1", calendar.year);
    const { income, annual } = developer.expected;
    assert.equal(report.income.totals?.profit, income.totals.profit);
    assert.equal(report.income.totals?.expenses, income.totals.expenses + 1);
    assert.equal(report.income.totals?.income, income.totals.income + 1);
    assert.deepEqual(report.annual?.totals, annual!.totals);
    assert.throws(() => yearChecks(developer).checkYear(data), new RegExp("EÜR Kz " + fields.outside + " .*difference 1 cents"));
  });

  test("the VAT quote changes the UK service base independently of bank credits and EÜR", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ vatGbpPerEur }) => {
      const january = year + "-01";
      vatGbpPerEur![january] = Number(vatGbpPerEur![january]) === 0.84 ? "0.8500" : "0.8400";
    });
    const { data } = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
    const report = taxOverview(finance(data), "Q1", calendar.year);
    assert.deepEqual(report.income.totals, developer.expected.income.totals);
    assert.equal(report.period?.totals?.net, 0);
    const checks = yearChecks(developer);
    assert.throws(() => checks.checkPeriod(data, "Q1"), new RegExp("Q1 UStVA Kz " + advance.outside));
    assert.throws(() => checks.checkYear(data), new RegExp("USt 2 A Kz " + annual.outside));
    checks.checkPeriod(data, "Q2");
  });
}

function engineerChecks(engineer: AnnualCase, editedCalendar: Edit) {
  test("monthly calendars reject ambiguous payments, invalid transfers and missing account imports", () => {
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "pay-tax")!.period = "Q1";
    }), /VAT period/);
    assert.throws(() => editedCalendar(({ activities }) => {
      delete activities.find((a) => a.action === "receive-payment")!.invoice;
    }), /invoice number/);
    assert.throws(() => editedCalendar(({ activities }) => {
      delete activities.filter((a) => a.action === "match-payment")[1].reference;
    }), /payment reference/);
    assert.throws(() => editedCalendar(({ activities }) => {
      const transfer = activities.find((a) => a.action === "transfer")!;
      transfer.to = transfer.from;
    }), /accounts must be different/);
    assert.throws(() => editedCalendar(({ activities }) => {
      const index = activities.findIndex((a) => a.action === "import-statement" && a.account === "Projektkonto");
      activities.splice(index, 1);
    }), /Missing earlier import-statement for transfer/);
  });

  test("backdating the engineer's July receipt for VAT fails June and July even with unchanged annual totals", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ activities }) => {
      const sale = activities.filter((a) => a.action === "confirm-sale").find((a) => a.reference === "inspection-6")!;
      sale.vatDate = engineer.expected.year + "-06-16";
    });
    const { data } = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
    const report = taxOverview(finance(data), "07", calendar.year);
    assert.deepEqual(report.annual?.totals, engineer.expected.annual!.totals);
    assert.deepEqual(report.income.totals, engineer.expected.income.totals);
    const checks = yearChecks(engineer);
    checks.checkPeriod(data, "05");
    const field = engineer.reference.advance.standard;
    const base = engineer.expected.months[5].invoices.flatMap((bill) => bill.payments)
      .find((p) => p.source === "inspection-6")!.net;
    assert.throws(() => checks.checkPeriod(data, "06"), new RegExp("06 UStVA Kz " + field + " .*difference " + base + " cents"));
    assert.throws(() => checks.checkPeriod(data, "07"), new RegExp("07 UStVA Kz " + field + " .*difference -" + base + " cents"));
    assert.throws(() => checks.checkYear(data), new RegExp("USt 2 A Kz " + engineer.reference.annual.standard + " sources, dates and amounts"));
  });

  test("one cent missing from an instalment is detected against the engineer's journal", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ activities }) => {
      const credit = activities.filter((a) => a.action === "receive-payment").find((a) => a.reference === "inspection-5a")!;
      credit.amount = shiftCent(credit.amount, -1);
    });
    await assert.rejects(replay(t, { ...engineer, scenario: calendar }), /inspection-5a/);
  });
}

function architectChecks(architect: AnnualCase, editedCalendar: Edit, expenseTest: ExpenseTest) {
  const { scenario, expected } = architect;
  const { months, profile, periods: quarters, revision, year } = expected;
  const { delayedPurchase, earlyPayment, missingReceipt, mixed, januaryLines } = expected.variants!;
  const variants = scenario.variants!;
  const inputField = architect.reference.advance.input;
  const label = [profile, year, revision].join(" ");
  const { checkPeriod, checkYear, checkMonth } = yearChecks(architect);

  test("annual YAML rejects invalid references, dates, actions and incomplete results before replay", () => {
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "work")!.project = "Unknown";
    }), /Unknown project/);
    assert.throws(() => editedCalendar(({ activities }) => {
      activities[0].at = year + "-02-30 09:00";
    }), /Invalid calendar date/);
    assert.throws(() => editedCalendar(({ activities }) => {
      const first = activities.findIndex((a) => a.action === "work");
      activities[first + 1].at = activities[first].at;
    }), /cannot overlap/);
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.splice(activities.findIndex((a) => a.action === "issue-invoice"), 1);
    }), /Missing earlier issue-invoice/);
    assert.throws(() => editedCalendar(({ business }) => { business.hourlyRate = 100.001; }), /decimal places/);
    const { journal: results } = originalInputs(expected);
    delete results.periods.Q3;
    assert.throws(() => validatePair("architect-" + year + ".yaml", scenario, parseResults(results), architect.reference), /Q3/);
  });

  test("an edited payment date reaches the ledger and fails the unchanged EÜR source check", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const first = months[0].invoices[0].payments[0];
    const earlier = new Date(Date.parse(first.paid) - 86400000).toISOString().slice(0, 10);
    const changed = editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "receive-payment")!.at = earlier + " 09:00";
    });
    const { data } = await runScenario(changed, { advance: (utc) => t.mock.timers.setTime(utc) });
    assert.equal(data.transactions?.find((r) => r.externalId === first.source)?.date, earlier);
    assert.throws(() => checkYear(data), new RegExp("EÜR Kz " + architect.reference.income.fees + " sources, dates and amounts"));
  });

  test("annual actions reject retired categories, inconsistent tax details and invalid links", () => {
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "match-payment")!.feeGbp = 5;
    }), /GBP fee/);
    for (const category of ["stock", "not-a-category", undefined]) {
      assert.throws(() => editedCalendar(({ activities }) => {
        Object.assign(activities.find((a) => a.action === "purchase")!, { category });
      }), /category/);
    }
    assert.throws(() => editedCalendar(({ activities }) => {
      delete activities.find((a) => a.action === "pay-tax")!.period;
    }), /Specify the VAT period/);
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "pay-tax")!.type = "personal";
    }), /VAT period does not apply/);
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "draft-invoice")!.client = "Unknown";
    }), /Invoice client/);
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.filter((a) => a.action === "import-statement")[1].account = "Different account";
    }), /No previous payment/);
  });

  test("replay rejects inconsistent purchase amounts, missing asset details and unrelated payments", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const driver = { advance: (utc: number) => t.mock.timers.setTime(utc) };
    const wrongVat = editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "purchase")!.vat += 1;
    });
    await assert.rejects(runScenario(wrongVat, driver), /VAT amount does not match/);
    const missingAsset = editedCalendar(({ variants }) => {
      for (const step of variants!.mixed) if (step.action === "purchase") delete step.asset;
    });
    await assert.rejects(runScenario(withExtraTransactions(missingAsset), driver), /check asset details/);
    const wrongInvoice = editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "receive-payment")!.invoice = "INV-" + (year - 1) + "-0001";
    });
    await assert.rejects(runScenario(wrongInvoice, driver), /Payment does not match/);
  });

  test("per-visit billing and an account change preserve the same payment and tax totals", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const changed = editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "work")!.description = "Site visit";
      const draft = activities.find((a) => a.action === "draft-invoice")!;
      draft.groupBy = "entry";
      draft.notes = "January design";
      const lastImport = activities.findLast((a) => a.action === "import-statement")!;
      lastImport.account = "Second account";
      activities.findLast((a) => a.action === "purchase")!.account = lastImport.account;
      activities.findLast((a) => a.action === "receive-payment")!.account = lastImport.account;
      lastImport.includePreviousPayment = false;
    });
    const { data } = await runScenario(changed, { advance: (utc) => t.mock.timers.setTime(utc) });
    checkSettled(data, revision);
    checkYear(data);
    const invoice = data.invoices.find((i) => i.issued?.number === months[0].invoices[0].invoice)!;
    assert.equal(invoice.notes, "January design");
    assert.deepEqual(invoice.lines.map((line) => ({ net: line.amountMinor, vat: line.vatAmountMinor })),
      januaryLines);
    assert.equal(invoice.lines[0].description, "Site visit");
    assert.equal(data.transactions!.find((r) => r.externalId === months[11].invoices[0].payments[0].source)!.account, "Second account");
  });

  expenseTest("the mixed calendar preserves purchases, evidence and tax classifications across restore", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = withExtraTransactions(scenario);
    const { data } = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
    checkSettled(data, revision);
    checkPurchases(data, calendar);
    const report = taxOverview(finance(data), "Q1", year);
    assert.equal(report.incomplete, false);
    const journal = sources(architect, mixed);
    compareFields("mixed purchases EÜR", report.income.fields, mixed.income.fields);
    compareFields("mixed purchases Q1", report.period!.fields, mixed.q1.fields);
    compareFields("mixed purchases USt 2 A", report.annual!.fields, mixed.annual.fields);
    compareSources("mixed purchases EÜR", data, report.income.fields, journal["EÜR"]);
    compareSources("mixed purchases Q1", data, report.period!.fields, journal.UStVA, (date) => date < year + "-04-01");
    compareSources("mixed purchases USt 2 A", data, report.annual!.fields, journal["USt 2 A"]);
    assert.deepEqual(report.period!.totals, {
      sales: mixed.q1.sales, input: mixed.q1.fields[inputField], reverse: 0, net: mixed.q1.net,
    });
    assert.deepEqual(report.annual!.totals, mixed.annual.totals);
    assert.deepEqual(report.income.totals, mixed.income.totals);
    return { verified: data.ledger!.expenses };
  });

  expenseTest("a purchase without a receipt stays in review and creates no attachment", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const { reference } = variants.earlyPayment;
    const changed = editedCalendar(({ activities }) => {
      for (const step of activities)
        if (step.action === "purchase" && step.reference === reference) step.receipt = false;
    });
    const { data } = await runScenario(changed, { advance: (utc) => t.mock.timers.setTime(utc) });
    checkPurchases(data, changed);
    const expense = data.ledger!.expenses.find((e) => e.reference === reference)!;
    assert.equal(expense.confirmed, false);
    const report = taxOverview(finance(data), "Q1", year);
    assert.ok(report.pending.some((p) => p.id === expense.id && p.reasons.includes("Missing evidence")));
    const withheld = expected.purchases.find((p) => p.source === reference)!.inputVat;
    assert.equal(report.period?.totals?.input, quarters.Q1.fields[inputField] - withheld);
    return { review: expense.items[0].category };
  });

  test(label + " moving the March purchase changes only Q1 and Q2 VAT", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const shifted = structuredClone(expected);
    shifted.purchases.find((p) => p.source === delayedPurchase.source)!.date = delayedPurchase.date;
    shifted.months[2].yearToDate = delayedPurchase.march;
    shifted.periods.Q1 = delayedPurchase.Q1;
    shifted.periods.Q2 = delayedPurchase.Q2;
    const { data } = await replay(t, {
      ...architect, scenario: movePurchase(scenario, variants.delayedPurchase), expected: shifted,
    });
    const before = quarters.Q1.fields[inputField], after = delayedPurchase.Q1.fields[inputField];
    const diagnostic = label + " Q1 UStVA Kz " + inputField + " expected " + before +
      ", actual " + after + ", difference " + (after - before) + " cents";
    assert.throws(() => checkPeriod(data, "Q1"), (e: Error) => e.message.startsWith(diagnostic));
  });

  expenseTest(label + " January 5 materials require year-end review", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const purchase = scenario.activities.find((step) =>
      step.action === "purchase" && step.reference === variants.earlyPayment.reference);
    assert.ok(purchase?.action === "purchase");
    await assert.rejects(replay(t, { ...architect, scenario: movePurchase(scenario, variants.earlyPayment) }),
      (error: Error) => error.message.endsWith("confirm-expenses — " + earlyPayment.reason));
    return { review: purchase.category };
  });

  expenseTest(label + " removing December evidence excludes the bill until reconfirmed", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const { data } = await replay(t, architect);
    const ledger = data.ledger!;
    const { reference, removeAt, reattachAt } = variants.missingReceipt;
    const original = ledger.expenses.find((e) => e.reference === reference)!;
    const edit = {
      action: "expense", ...draftOf(ledger, original), revision: ledger.revision,
      expense: { ...original, documents: [] }, documents: [],
    };
    t.mock.timers.setTime(removeAt);
    assert.throws(() => writeData(data, "/api/bank", { ...edit, confirm: "confirm" }), { message: missingReceipt.reason });
    const pending = writeData(data, "/api/bank", { ...edit, confirm: "review" }).backup;
    const report = taxOverview(finance(pending), "Q4", year);
    assert.ok(report.incomplete);
    assert.deepEqual(report.pending.map((p) => p.reasons), [[missingReceipt.reason]]);
    assert.equal(annualBalance(report, String(scenario.annualReview!.declaredAdvances / 100)).balance, null);
    compareFields(label + " missing receipt Q4", report.period!.fields, missingReceipt.q4);
    compareFields(label + " missing receipt annual", report.annual!.fields, missingReceipt.annual);
    compareFields(label + " missing receipt EÜR", report.income.fields, missingReceipt.income);
    checkPeriod(pending, "Q3");

    t.mock.timers.setTime(reattachAt);
    const corrected = writeData(pending, "/api/bank", {
      ...edit, expense: original, revision: pending.ledger!.revision, confirm: "confirm",
    }).backup;
    checkMonth(corrected, 12);
    checkYear(corrected);
    return { review: original.items[0].category };
  });
}
