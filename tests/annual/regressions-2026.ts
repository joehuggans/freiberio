import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse, stringify } from "yaml";
import { finance } from "../../src/lib/ledger-validation";
import { draftOf } from "../../src/lib/ledger";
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

// These mutations depend on the exact dates, invoices and amounts in the 2026 examples.
export function register2026(item: AnnualCase, expenseTest: ExpenseTest) {
  if (item.expected.year !== 2026) return;
  const { profile } = item.expected;
  const yaml = readFileSync(new URL("./professions/" + profile + "-2026.yaml", import.meta.url), "utf8");
  function editedCalendar(edit: (input: ScenarioInput) => void) {
    const input = parse(yaml);
    edit(input);
    return parseActivities(stringify(input));
  }
  switch (profile) {
    case "architect": return architectChecks(item, editedCalendar, expenseTest);
    case "consulting-engineer": return engineerChecks(item, editedCalendar);
    case "web-developer": return developerChecks(item, editedCalendar);
    case "translator": return translatorChecks(editedCalendar);
    case "journalist": return journalistChecks(item, editedCalendar);
    case "artist": return artistChecks(item, editedCalendar);
    case "interpreter": return interpreterChecks(editedCalendar);
  }
}

type Edit = (edit: (input: ScenarioInput) => void) => AnnualCase["scenario"];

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
    assert.equal(report.period?.totals?.input, journalist.expected.periods.Q2.fields[66] + 570);
    assert.equal(report.income.totals?.profit, journalist.expected.income.totals.profit - 3570);
    const checks = yearChecks(journalist);
    checks.checkPeriod(data, "Q1");
    assert.throws(() => checks.checkPeriod(data, "Q2"), /Q2 UStVA Kz 66 .*difference 570 cents/);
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
    assert.equal(report.income.totals?.profit, artist.expected.income.totals.profit - 30000);
    const checks = yearChecks(artist);
    checks.checkPeriod(data, "Q3");
    assert.equal(checks.checkPeriod(data, "Q4")?.net, -11400);
    assert.throws(() => checks.checkYear(data), /EÜR Kz 130 .*difference 30000 cents/);
  });
}

function interpreterChecks(editedCalendar: Edit) {
  test("the domestic interpreter calendar rejects output VAT and VAT dates", () => {
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "draft-invoice")!.vatPercent = 19;
    }), /correct VAT treatment/);
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "confirm-sale")!.vatDate = "2026-01-20";
    }), /whether a VAT date applies/);
  });
}

function developerChecks(developer: AnnualCase, editedCalendar: Edit) {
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
      delete vatGbpPerEur!["2026-01"];
    }), /VAT quote for 2026-01/);
    assert.throws(() => editedCalendar(({ vatGbpPerEur }) => {
      vatGbpPerEur!["2025-01"] = "0.8500";
    }), /Unexpected GBP per EUR VAT quote for 2025-01/);
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.splice(activities.findIndex((a) => a.action === "confirm-fee"), 1);
    }), /Confirm the conversion fee separately/);
  });

  test("a one-penny fee error changes gross income and expenses even with the same EUR credit and profit", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "match-payment")!.feeGbp = 5.01;
    });
    const { data } = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
    const report = taxOverview(finance(data), "Q1", calendar.year);
    const { income, annual } = developer.expected;
    assert.equal(report.income.totals?.profit, income.totals.profit);
    assert.equal(report.income.totals?.expenses, income.totals.expenses + 1);
    assert.equal(report.income.totals?.income, income.totals.income + 1);
    assert.deepEqual(report.annual?.totals, annual!.totals);
    assert.throws(() => yearChecks(developer).checkYear(data), /EÜR Kz 103 .*difference 1 cents/);
  });

  test("the VAT quote changes the UK service base independently of bank credits and EÜR", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ vatGbpPerEur }) => {
      vatGbpPerEur!["2026-01"] = "0.8400";
    });
    const { data } = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
    const report = taxOverview(finance(data), "Q1", calendar.year);
    assert.deepEqual(report.income.totals, developer.expected.income.totals);
    assert.equal(report.period?.totals?.net, 0);
    const checks = yearChecks(developer);
    assert.throws(() => checks.checkPeriod(data, "Q1"), /Q1 UStVA Kz 45/);
    assert.throws(() => checks.checkYear(data), /USt 2 A Kz 205/);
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
      sale.vatDate = "2026-06-16";
    });
    const { data } = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
    const report = taxOverview(finance(data), "07", calendar.year);
    assert.deepEqual(report.annual?.totals, engineer.expected.annual!.totals);
    assert.deepEqual(report.income.totals, engineer.expected.income.totals);
    const checks = yearChecks(engineer);
    checks.checkPeriod(data, "05");
    assert.throws(() => checks.checkPeriod(data, "06"), /06 UStVA Kz 81 .*difference 75000 cents/);
    assert.throws(() => checks.checkPeriod(data, "07"), /07 UStVA Kz 81 .*difference -75000 cents/);
    assert.throws(() => checks.checkYear(data), /USt 2 A Kz 177 sources, dates and amounts/);
  });

  test("one cent missing from an instalment is detected against the engineer's journal", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const calendar = editedCalendar(({ activities }) => {
      const credit = activities.filter((a) => a.action === "receive-payment").find((a) => a.reference === "inspection-5a")!;
      credit.amount = 356.99;
    });
    await assert.rejects(replay(t, { ...engineer, scenario: calendar }), /inspection-5a/);
  });
}

function architectChecks(architect: AnnualCase, editedCalendar: Edit, expenseTest: ExpenseTest) {
  const { scenario, expected } = architect;
  const { months, profile, periods: quarters, revision, year } = expected;
  const { delayedPurchase, earlyPayment, missingReceipt, mixed, januaryLines } = expected.variants!;
  const variants = scenario.variants!;
  const label = [profile, year, revision].join(" ");
  const { checkPeriod, checkYear, checkMonth } = yearChecks(architect);

  test("annual YAML rejects invalid references, dates, actions and incomplete results before replay", () => {
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.find((a) => a.action === "work")!.project = "Unknown";
    }), /Unknown project/);
    assert.throws(() => editedCalendar(({ activities }) => {
      activities[0].at = "2026-02-30 09:00";
    }), /Invalid calendar date/);
    assert.throws(() => editedCalendar(({ activities }) => {
      const first = activities.findIndex((a) => a.action === "work");
      activities[first + 1].at = activities[first].at;
    }), /cannot overlap/);
    assert.throws(() => editedCalendar(({ activities }) => {
      activities.splice(activities.findIndex((a) => a.action === "issue-invoice"), 1);
    }), /Missing earlier issue-invoice/);
    assert.throws(() => editedCalendar(({ business }) => { business.hourlyRate = 100.001; }), /decimal places/);
    const results = parse(readFileSync(new URL("./professions/architect-2026-expected.yaml", import.meta.url), "utf8"));
    delete results.periods.Q3;
    assert.throws(() => validatePair("architect-2026.yaml", scenario, parseResults(stringify(results)), architect.reference), /Q3/);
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
    assert.throws(() => checkYear(data), /EÜR Kz 112 sources, dates and amounts/);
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
      activities.find((a) => a.action === "receive-payment")!.invoice = "INV-2025-0001";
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
    compareSources("mixed purchases Q1", data, report.period!.fields, journal.UStVA, (date) => date < "2026-04-01");
    compareSources("mixed purchases USt 2 A", data, report.annual!.fields, journal["USt 2 A"]);
    assert.deepEqual(report.period!.totals, {
      sales: mixed.q1.sales, input: mixed.q1.fields[66], reverse: 0, net: mixed.q1.net,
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
    assert.equal(report.period?.totals?.input, quarters.Q1.fields[66] - withheld);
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
    const before = quarters.Q1.fields[66], after = delayedPurchase.Q1.fields[66];
    const diagnostic = label + " Q1 UStVA Kz 66 expected " + before +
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
