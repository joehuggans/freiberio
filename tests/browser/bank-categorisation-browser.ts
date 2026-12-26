/**
 * @file Exercise classification and reconciliation through the rendered Bank view.
 * Compare the resulting records and amounts with the browser fixture's decrypted
 * snapshot.
 */

import assert from "node:assert/strict";
import type { Page, Locator } from "playwright-core";
import { type Locale, type Message, translator } from "../../src/lib/i18n";
import { formatRate } from "../../src/lib/billing";
import { bankBalances, draftOf, progress } from "../../src/lib/ledger";
import { summary } from "../../src/lib/accounting";
import { finance } from "../../src/lib/ledger-validation";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";
import { writeData } from "../../src/lib/vault/data";

/**
 * Drive keyboard or touch actions by viewport. The runner supplies hooks for a failed
 * save and a competing workspace change.
 */
export async function checkCategorisation(
  page: Page,
  locale: Locale,
  narrow: boolean,
  snapshot: () => Promise<WorkspaceBackup>,
  failSave: () => void,
  conflict: (backup: WorkspaceBackup) => Promise<void>,
) {
  const t = translator(locale);
  const row = (name: string) =>
    page.getByRole("rowgroup", { name, exact: true });
  const modal = page.locator("dialog").last();
  const button = (name: Message, scope: Page | Locator = modal) =>
    scope.getByRole("button", { name: t(name), exact: true });
  const press = async (target: Locator) => {
    if (narrow) await target.tap();
    else {
      await target.focus();
      await target.press("Enter");
    }
  };
  const expose = async (target: Locator) => {
    await press(target.locator(".bank-action-toggle"));
    await target.locator("[role=menuitem]:focus").waitFor();
  };
  const action = async (desc: string, what: Message) => {
    const target = row(desc);
    if (
      narrow ||
      [
        "Edit classification",
        "Clear classification",
        "Transfer",
        "Other",
      ].includes(what)
    ) {
      await expose(target);
      await press(
        target
          .getByRole("menuitem")
          .filter({ hasText: t(what) })
          .first(),
      );
    } else
      await press(
        target.locator(".bank-quick").getByRole("button", {
          name: t(what),
          exact: what !== "Unlink payment",
        }),
      );
  };
  const save = async (name: Message) => {
    await button(name).click();
    await modal.waitFor({ state: "hidden" });
  };
  const discard = async (attempt: () => Promise<void>, accept = false) => {
    await attempt();
    await page.getByRole("dialog", { name: t("Discard changes?") }).waitFor();
    await button(accept ? "Discard changes" : "Keep editing").click();
  };
  const money = (n: number) => formatRate(n, "EUR", locale);
  const fits = async () => {
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [
            ...document.querySelectorAll(
              "dialog, .bank-table, .bank-line, .bank-amount, .bank-amount strong, .modal-footer .button",
            ),
          ].every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
    );
  };
  const screenshot = async (name: string) => {
    await fits();
    if (process.env.BANK_TEST_SCREENSHOTS)
      await page.screenshot({
        path:
          "/tmp/freiberio-bank-review-" +
          name +
          "-" +
          locale +
          (narrow ? "-mobile" : "") +
          ".png",
      });
  };
  const undo = async () => {
    await button("Undo", page).click();
    await page.locator(".finance-feedback").waitFor({ state: "hidden" });
  };
  const totals = async () =>
    summary(finance(await snapshot()), "").fields.map(({ field, amount }) => [
      field,
      amount,
    ]);
  const initial = await snapshot();
  const incomeType = modal.getByRole("combobox", { name: t("Type of income"), exact: true });
  const withoutInvoice = async () => {
    await button("Record income without an invoice").click();
    assert.equal(await incomeType.inputValue(), "");
    await incomeType.selectOption("standard");
  };
  if (process.env.BANK_TEST_INCOME) {
    await action("Sale", "Record business income");
    await modal.locator(".income-choices").waitFor();
    await modal.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => true));
    await screenshot("income-options");
    await button("Match an existing invoice").click();
    await modal.getByLabel(t("Issued invoice")).waitFor();
    await button("Back").click();
    await withoutInvoice();
    const tax = modal.getByLabel(t("VAT"), { exact: true });
    const display = (amount: string) => locale === "de" ? amount.replace(".", ",") : amount;
    assert.equal(await tax.inputValue(), display("90.25"));
    const status = modal.getByRole("combobox", {
      name: t("Your business’s VAT status at the time of sale"), exact: true,
    });
    const currentStatus = modal.getByText(t("Current VAT status in your business profile · {status}", {
      status: t("Regular VAT"),
    }), { exact: true });
    assert.equal(await status.isVisible(), false);
    await modal.getByText(t("Advanced settings"), { exact: true }).click();
    assert.equal(await status.inputValue(), "REGULAR");
    await currentStatus.waitFor();
    await status.selectOption("SMALL_BUSINESS");
    await currentStatus.waitFor();
    assert.equal(await tax.count(), 0);
    await status.selectOption("REGULAR");
    await incomeType.selectOption("reduced");
    assert.equal(await tax.inputValue(), display("36.98"));
    await tax.fill("36.97");
    await modal.getByRole("button", { name: t("Use calculated VAT · {amount}", {
      amount: formatRate(3698, "EUR", locale, "symbol"),
    }) }).click();
    assert.equal(await tax.inputValue(), display("36.98"));
    await incomeType.selectOption("export");
    assert.equal(await tax.count(), 0);
    await incomeType.selectOption("standard");
    await modal.getByLabel(t("Document reference")).fill("TEST-REF-01");
    await screenshot("income-direct");
    await save("Complete tax review");
    assert.equal((await snapshot()).ledger!.classifications.find((c) => c.bankId === initial.transactions![5].id)?.vatMinor, 9025);
    await undo();

    await action("Sale", "Record business income");
    await button("Record an invoice issued elsewhere").click();
    await modal.getByLabel(t("Invoice number"), { exact: true }).fill("EXT-SALE-42");
    const client = modal.getByRole("combobox", { name: t("Client name"), exact: true });
    const manual = modal.getByLabel(t("Name on the invoice"), { exact: true });
    const savedClient = initial.clients[0];
    const billingName = savedClient.billingName || savedClient.name;
    const selectClient = async (search: string) => {
      await client.fill(search);
      await client.press("Enter");
    };
    await client.click();
    await modal.getByRole("option", { name: t("Enter a name manually") }).waitFor();
    await screenshot("client-choices");
    await selectClient(t("Enter a name manually"));
    await manual.fill("External Example");
    await selectClient(savedClient.name);
    assert.equal(await manual.count(), 0);
    await selectClient(t("Enter a name manually"));
    assert.equal(await manual.inputValue(), "External Example");
    await selectClient(billingName);
    assert.equal(await manual.count(), 0);
    const issue = modal.getByLabel(t("Issue date"), { exact: true });
    const completed = modal.getByLabel(t("Service completion date"), { exact: true })
      .and(modal.locator('input[type="date"]'));
    await issue.fill("2026-12-02");
    assert.equal(await completed.inputValue(), "2026-12-02");
    await completed.fill("2026-12-01");
    await issue.fill("2026-12-03");
    assert.equal(await completed.inputValue(), "2026-12-01");
    await modal.getByRole("button", {
      name: t("Explain {term}", { term: t("Service completion date") }),
    }).click();
    await modal.locator(".term-definition:popover-open").waitFor();
    await screenshot("service-date");
    await page.keyboard.press("Escape");
    await fits();
    await modal.getByText(t("Advanced settings"), { exact: true }).click();
    await currentStatus.waitFor();
    await status.selectOption("SMALL_BUSINESS");
    await currentStatus.waitFor();
    await status.selectOption("REGULAR");
    await screenshot("external-fields");
    await modal.getByText(t("Advanced settings"), { exact: true }).click();
    await incomeType.selectOption("standard");
    assert.equal(await tax.inputValue(), display("90.25"));
    const amount = modal.getByLabel(t("Invoice total including VAT"), { exact: true });
    await amount.fill("119");
    assert.equal(await tax.inputValue(), display("19.00"));
    assert.ok(await button("Record invoice and payment").isDisabled());
    await incomeType.selectOption("export");
    assert.equal(await tax.count(), 0);
    await modal.getByRole("combobox", { name: t("Invoice currency"), exact: true }).selectOption("GBP");
    await amount.fill("500.50");
    await modal.getByLabel(t("Payment date") + " · GBP").fill(initial.transactions![5].date);
    const feeChoice = modal.getByRole("combobox", { name: t("Conversion fee"), exact: true });
    const feeAmount = modal.getByLabel(t("Fee amount"), { exact: true });
    const incoming = button("Record invoice and payment");
    const advanced = modal.getByText(t("Advanced conversion settings"), { exact: true });
    const override = modal.getByLabel(t("Enter the bank’s exchange rate manually"));
    const bankRate = modal.getByLabel(t("Exchange rate") + " · EUR/GBP");
    const rateSource = modal.getByLabel(t("Rate source"), { exact: true });
    assert.equal(await feeChoice.inputValue(), "");
    assert.equal(await incoming.isDisabled(), true);
    assert.equal(await bankRate.count(), 0);
    assert.equal(await rateSource.count(), 0);
    await modal.locator(".payment-amounts").getByText(t("Amount received")).waitFor();
    await modal.locator(".payment-amounts").getByText(money(56525)).waitFor();
    await feeChoice.selectOption("none");
    assert.equal(await incoming.isDisabled(), narrow);
    if (narrow) await modal.getByRole("alert").filter({ hasText: t("The statement rate doesn’t match these amounts. Check the fee or enter a corrected rate in Advanced conversion settings.") }).waitFor();
    await feeChoice.selectOption("unknown");
    assert.ok(await incoming.isEnabled());
    assert.equal(await feeAmount.count(), 0);
    assert.equal(await modal.locator(".payment-rate").count(), 0);
    await feeChoice.selectOption("known");
    const feeCurrency = modal.getByRole("combobox", { name: t("Fee currency"), exact: true });
    assert.equal(await feeCurrency.inputValue(), "GBP");
    assert.ok(await incoming.isDisabled());
    await feeAmount.fill("0");
    assert.ok(await incoming.isDisabled());
    await modal.getByText(t("Enter a positive fee or choose “No separate fee”.")).waitFor();
    await feeAmount.fill("0.50");
    await modal.getByText(t(narrow ? "Statement rate" : "Calculated rate"), { exact: true }).waitFor();
    assert.ok(await incoming.isEnabled());
    await feeAmount.fill("0.999");
    assert.ok(await incoming.isDisabled());
    await feeAmount.fill("0.50");
    await feeCurrency.selectOption("EUR");
    assert.equal(await feeAmount.inputValue(), "");
    await feeCurrency.selectOption("GBP");
    assert.equal(await feeAmount.inputValue(), display("0.50"));
    await advanced.click();
    await override.check();
    await bankRate.fill("1.1305");
    assert.ok(await incoming.isDisabled());
    await rateSource.fill("Example FX receipt");
    assert.ok(await incoming.isEnabled());
    await bankRate.fill("1.10");
    assert.ok(await incoming.isDisabled());
    await override.uncheck();
    assert.ok(await incoming.isEnabled());
    await override.check();
    assert.equal(await bankRate.inputValue(), "1.10");
    assert.equal(await rateSource.inputValue(), "Example FX receipt");
    await override.uncheck();
    await advanced.click();
    await feeChoice.scrollIntoViewIfNeeded();
    await screenshot("bank-conversion");
    await feeChoice.selectOption(narrow ? "unknown" : "none");
    assert.equal(await feeCurrency.count(), 0);
    assert.equal(await bankRate.count(), 0);
    await modal.locator('input[type="file"]').setInputFiles({
      name: "Fictional.pdf", mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.6 fictional document for the bank test"),
    });
    await screenshot("external-income");
    await button("Record invoice and payment").click();
    if (narrow) {
      await modal.waitFor({state: "hidden"});
      await page.getByText(t("Payment recorded. Check the fee later under Taxes → Tax review.")).waitFor();
    } else {
      await modal.getByRole("heading", { name: t("Review for tax") }).waitFor();
      const noFee = modal.locator(".conversion-breakdown");
      await noFee.getByText(t("No separate fee")).waitFor();
      await noFee.locator(".conversion-net").getByText(money(56525)).waitFor();
      await button("Change fee").click();
      assert.equal(await feeChoice.inputValue(), "none");
      await feeChoice.selectOption("unknown");
      await save("Save for review");
    }
    await action("Sale", "Review for tax");
    await modal.getByRole("heading", { name: t("Review for tax") }).waitFor();
    await modal.getByText(t("Payment recorded")).waitFor();
    assert.equal(await feeChoice.inputValue(), "unknown");
    assert.equal(await modal.locator(".sale-valuation").count(), 0);
    const breakdown = modal.locator(".conversion-breakdown");
    assert.equal(await breakdown.count(), 0);
    assert.equal(await button("Complete tax review").count(), 0);
    const pending = await snapshot();
    const recorded = pending.ledger!.conversions.find((c) => c.external)!;
    assert.equal(recorded.fee, null);
    assert.equal(recorded.feeExpense, null);
    assert.deepEqual(pending.ledger!.expenses, initial.ledger!.expenses);
    await modal.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => true));
    await screenshot("fee-unknown");
    await save("Done");
    await action("Sale", "Review for tax");
    assert.equal(await feeChoice.inputValue(), "unknown");
    await feeChoice.selectOption("known");
    await feeAmount.fill("0.50");
    await modal.getByText(t("Service completed on {date}", {
      date: new Date("2026-12-01").toLocaleDateString(locale === "de" ? "de-DE" : "en-GB", { timeZone: "UTC" }),
    })).waitFor();
    const valuations = modal.locator("details.sale-valuation");
    await valuations.filter({hasText: money(62563)}).waitFor();
    await valuations.filter({hasText: money(56582)}).waitFor();
    assert.equal(await modal.locator("details.sale-valuation[open]").count(), 0);
    assert.equal(await breakdown.getAttribute("open"), "");
    const lines = breakdown.locator(".finance-total");
    assert.equal(await lines.count(), 3);
    await lines.nth(0).getByText(t("Payment before fees (EÜR)")).waitFor();
    await lines.nth(0).getByText(money(56582)).waitFor();
    await lines.nth(1).getByText(formatRate(50, "GBP", locale)).waitFor();
    await lines.nth(1).getByText("− " + money(57)).waitFor();
    await lines.nth(2).getByText(t("Amount received")).waitFor();
    await lines.nth(2).getByText(money(56525)).waitFor();
    const reviewed = modal.getByLabel(t("I’ve checked the figures. This conversion covers only invoice {number}.", {
      number: "EXT-SALE-42",
    }), { exact: true });
    const comparison = valuations.locator(".valuation-comparison");
    assert.equal(await comparison.count(), 2);
    const rateText = (n: number) => "1 EUR ≈ " + n.toLocaleString(locale === "de" ? "de-DE" : "en-GB", { maximumSignificantDigits: 7 }) + " GBP";
    assert.deepEqual(await comparison.allTextContents(), [rateText(0.8), rateText(1 / 1.1305)]);
    const profitRate = valuations.last();
    await profitRate.locator("summary").click();
    await button("Edit rate", profitRate).click();
    const swap = button("Swap currencies", profitRate);
    const quote = profitRate.getByLabel(t("Exchange rate"), { exact: true });
    const equation = profitRate.locator(".rate-equation-line");
    await equation.getByText("1 EUR ≈").waitFor();
    assert.equal(await quote.inputValue(), display("0.8845644"));
    await equation.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await screenshot("exchange-equation");
    await swap.click();
    await equation.getByText("1 GBP =").waitFor();
    assert.equal(await quote.inputValue(), display(narrow ? "1.130500" : "1.1305"));
    assert.deepEqual(await comparison.allTextContents(), [rateText(0.8), rateText(1 / 1.1305)]);
    await swap.click();
    assert.equal(await quote.inputValue(), display("0.8845644"));
    await profitRate.locator("summary").click();
    const vatRate = valuations.first();
    await vatRate.locator("summary").click();
    await button("Edit rate", vatRate).click();
    await vatRate.locator(".rate-equation-line").getByText("1 EUR =").waitFor();
    await button("Swap currencies", vatRate).click();
    assert.equal(await vatRate.getByLabel(t("Exchange rate"), { exact: true }).inputValue(), display("1.25"));
    assert.equal(await vatRate.getByLabel(t("Rate source")).inputValue(), "BMF 2026-12");
    await vatRate.locator("summary").click();
    await valuations.first().evaluate((el) => el.scrollIntoView({ block: "start" }));
    await screenshot("comparison");
    await modal.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => true));
    for (const label of ["VAT valuation", "EÜR valuation"] as const) {
      const help = modal.getByRole("button", { name: t("Explain {term}", { term: t(label) }), exact: true });
      await help.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await press(help);
      const popover = modal.locator(".term-definition:popover-open");
      await popover.getByText(t(label), { exact: true }).waitFor();
      await screenshot(label === "VAT valuation" ? "vat-help" : "income-help");
      await page.keyboard.press("Escape");
      await popover.waitFor({ state: "hidden" });
      assert.equal(await modal.locator("details.sale-valuation[open]").count(), 0);
      assert.equal(await reviewed.isChecked(), false);
    }
    // Exercise both year-end decisions in the draft, then restore the original dates.
    const draftDates = async (date: string) => {
      await advanced.click();
      await modal.getByLabel(t("Conversion date"), { exact: true }).fill(date);
      await advanced.click();
      await modal.locator(".payment-details > summary").click();
      await modal.getByLabel(t("Payment date"), { exact: true }).fill(date);
      await modal.locator(".payment-details > summary").click();
    };
    await draftDates("2026-12-28");
    const oneOff = modal.getByLabel(t("This payment wasn’t due on a regular schedule"), { exact: true });
    assert.equal(await oneOff.isChecked(), false);
    assert.equal(await reviewed.count(), 0);
    assert.equal(await button("Complete tax review").count(), 0);
    await oneOff.check();
    await reviewed.check();
    assert.ok(await button("Complete tax review").isEnabled());
    await breakdown.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await screenshot("year-end-review");
    await oneOff.uncheck();
    assert.equal(await reviewed.count(), 0);
    await oneOff.check();
    assert.equal(await reviewed.isChecked(), false);
    await draftDates(initial.transactions![5].date);
    assert.equal(await oneOff.count(), 0);
    assert.equal(await reviewed.isChecked(), false);
    await draftDates("2026-12-28");
    await oneOff.check();
    await save("Save for review");
    const saved = await snapshot();
    const conversion = saved.ledger!.conversions.find((c) => c.external)!;
    assert.equal(conversion.oneOff, true);
    assert.equal(recorded.id, conversion.id);
    assert.equal(recorded.paymentId, conversion.paymentId);
    assert.deepEqual(saved.ledger!.documents, pending.ledger!.documents);
    assert.equal(saved.ledger!.expenses.length, initial.ledger!.expenses.length + 1);
    assert.equal(conversion.external!.number, "EXT-SALE-42");
    assert.equal(conversion.external!.client, billingName);
    assert.equal(conversion.external!.date, "2026-12-03");
    assert.equal(conversion.external!.serviceDate, "2026-12-01");
    assert.deepEqual(saved.clients, initial.clients);
    assert.deepEqual(saved.businessProfile, initial.businessProfile);
    assert.equal(conversion.external!.total, 50050);
    assert.equal(conversion.fee, 50);
    assert.equal(conversion.rate, narrow ? "1.130500" : "1.1305");
    assert.equal(conversion.rateMethod, narrow ? "statement" : "calculated");
    assert.equal(conversion.source, initial.transactions![5].account);
    assert.deepEqual(conversion.valuations, []);
    assert.equal(conversion.external!.documentId, saved.ledger!.documents.at(-1)?.id);
    assert.deepEqual(saved.invoices, initial.invoices);
    assert.deepEqual(saved.entries, initial.entries);
    await action("Sale", "Review for tax");
    await valuations.filter({hasText: money(62563)}).waitFor();
    await valuations.filter({hasText: money(56582)}).waitFor();
    await modal.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => true));
    assert.ok(await button("Complete tax review").isDisabled());
    assert.equal(await breakdown.getAttribute("open"), "");
    await screenshot("suggested-review");
    await breakdown.locator("summary").click();
    assert.equal(await breakdown.getAttribute("open"), null);
    await save("Finish later");
    assert.deepEqual(await snapshot(), saved);
    await action("Sale", "Review for tax");
    await valuations.filter({hasText: money(62563)}).waitFor();
    await modal.locator(".payment-details > summary").click();
    await modal.locator(".receipt-file summary").click();
    const downloading = page.waitForEvent("download");
    await button("Download").click();
    assert.equal((await downloading).suggestedFilename(), "Fictional.pdf");
    await screenshot("external-review");
    await modal.locator(".payment-details > summary").click();
    assert.ok(await oneOff.isChecked());
    await reviewed.check();
    await save("Complete tax review");
    const confirmed = (await snapshot()).ledger!.conversions.find((c) => c.external)!;
    assert.equal(confirmed.confirmed, true);
    assert.equal(confirmed.valuations.find((v) => v.purpose === "vat")?.source, "BMF 2026-12");
    assert.equal(confirmed.valuations.find((v) => v.purpose === "income")?.rate, conversion.rate);
    await action("Sale", "Review for tax");
    assert.deepEqual(await comparison.allTextContents(), [rateText(0.8), rateText(1 / 1.1305)]);
    await button("Review fee").click();
    const feeCheck = modal.getByLabel(t("This fee was charged only for this conversion"), { exact: true });
    await feeCheck.waitFor();
    assert.equal(await feeCheck.isChecked(), false);
    await modal.getByLabel(t("I’ve kept a statement showing this fee")).check();
    assert.equal(await button("Complete tax review").count(), 0);
    await modal.locator(".expense-checks").getByText(t("Check whether this fee was charged for just this conversion.")).click();
    await modal.locator(".year-end-check input:focus").waitFor();
    await screenshot("year-end-fee");
    await feeCheck.check();
    await modal.getByText(t("The fee will count as an expense in your {year} EÜR.", { year: 2026 })).waitFor();
    await save("Complete tax review");
    const checkedFee = (await snapshot()).ledger!.expenses.find((e) => e.id === confirmed.feeExpense)!;
    assert.equal(checkedFee.oneOffConversionFee, true);
    assert.ok(checkedFee.confirmed);
    await action("Sale", "Unlink payment");
    await save("Reverse payment and linked fee");
    assert.equal((await snapshot()).ledger!.conversions.some((c) => c.external), false);
    await undo();
    assert.equal((await snapshot()).ledger!.conversions.find((c) => c.external)?.external?.number, "EXT-SALE-42");
    return;
  }
  // BANK_TEST_VAT=1 BANK_TEST_MATRIX=1 covers all four profile settings.
  if (process.env.BANK_TEST_VAT) {
    const frequency = initial.businessProfile!.vatFrequency;
    const [expected, other] = frequency === "YEARLY" ? ["2026", "2025"]
      : frequency === "QUARTERLY" ? ["2026-Q4", "2026-Q3"] : ["2026-12", "2026-11"];
    if (narrow) await page.evaluate(() => document.documentElement.style.fontSize = "125%");
    await action("Sale", "Record business income");
    await withoutInvoice();
    const control = modal.getByRole("combobox", { name: t("VAT reporting period"), exact: true });
    assert.equal(await control.inputValue(), expected);
    if (frequency === "MONTHLY")
      assert.equal(await control.locator("option:checked").innerText(), "Dezember 2026");
    assert.equal(await modal.getByText(t("Showing months until you set your VAT frequency in Business profile.")).count(),
      frequency === "NOT_SET" ? 1 : 0);
    await control.scrollIntoViewIfNeeded();
    await fits();
    await modal.getByRole("button", {
      name: t("Explain {term}", { term: t("VAT reporting period") }),
    }).click();
    await modal.locator(".term-definition:popover-open").waitFor();
    await page.keyboard.press("Escape");
    await control.selectOption(other);
    const category = incomeType;
    await category.selectOption("reduced");
    assert.equal(await control.inputValue(), other);
    await category.selectOption("standard");
    assert.equal(await control.inputValue(), other);
    await modal.locator(".vat-period-field .expense-link").click();
    assert.equal(await control.inputValue(), expected);
    await modal.getByLabel(t("VAT"), { exact: true }).clear();
    await save("Save for review");
    const sale = (await snapshot()).ledger!.classifications.find((c) => c.bankId === initial.transactions![5].id);
    assert.equal(sale?.vatDate, "2026-12-10");
    await action("Sale", "Edit classification");
    assert.equal(await control.inputValue(), expected);
    await control.selectOption(other);
    await control.selectOption(expected);
    await button("Cancel").click();
    await modal.waitFor({ state: "hidden" });
    return;
  }
  const original = await totals();
  const debit = row("Wolkenpost");
  await debit.waitFor();
  if (narrow) {
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const size of [100, 125]) {
        await page.evaluate((size) => {
          document.documentElement.style.fontSize = size + "%";
          window.scrollTo(0, 0);
        }, size);
        const rect = await page.locator(".bank-line").first().boundingBox();
        assert.ok(
          rect && rect.y >= 0 && rect.y + rect.height <= 800,
          JSON.stringify(rect),
        );
        await fits();
        console.log(
          locale,
          colorScheme,
          size,
          "first row bottom",
          rect.y + rect.height,
        );
      }
    }
    await page.evaluate(() =>
      document.documentElement.style.removeProperty("font-size"),
    );
    await page.emulateMedia({ colorScheme: "dark" });
    if (process.env.BANK_TEST_LAYOUT) return;
  }
  const search = page.getByLabel(t("Search transactions"), { exact: true });
  const sort = page.getByLabel(t("Sort by"), { exact: true });
  const line = debit.locator(".bank-line");
  const table = page.locator(".bank-table");
  const status = (name: string, label: string) =>
    row(name).locator(".bank-status").filter({ hasText: label }).waitFor();
  const split = t("{count} linked expenses", { count: 2 });
  const remainder = locale === "de" ? "23,80 €" : "€23.80";
  const left = t("{amount} left to classify", { amount: remainder });
  const untouched = t("Needs classification");
  await status("Wolkenpost", split);
  assert.equal(await line.getByText(t("Fully matched")).count(), 0);
  assert.equal((await line.innerText()).match(/95[,.]20/g)?.length, 1);
  assert.match(await line.locator(".bank-amount").innerText(), /^−/);
  assert.match(await row("Sale").locator(".bank-amount").innerText(), /^\+/);
  assert.equal(await sort.inputValue(), "latest");
  await table.scrollIntoViewIfNeeded();
  const originalViewport = page.viewportSize()!;
  if (!narrow) {
    for (const width of [960, 1024, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await row("Cloud hosting").hover();
      await fits();
      const area = await row("Cloud hosting")
        .locator(".bank-assignment")
        .boundingBox();
      const actions = await row("Cloud hosting")
        .locator(".bank-quick")
        .boundingBox();
      assert.ok(
        area && actions && actions.x + actions.width <= area.x + area.width,
      );
    }
    await page.setViewportSize(originalViewport);
    await page.mouse.move(0, 0);
  }
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.locator('html[data-theme="' + colorScheme + '"]').waitFor();
    assert.equal(
      await button("Import CSV", page).evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      ),
      "rgb(255, 171, 120)",
    );
    await screenshot("overview-" + colorScheme);
  }
  await page.emulateMedia({ colorScheme: locale === "en" ? "dark" : "light" });
  if (!narrow) {
    assert.equal(await table.getByRole("columnheader").count(), 4);
    const header = button("Date", table);
    await header.click();
    assert.equal(await sort.inputValue(), "oldest");
    assert.equal(
      await table.locator("time").first().getAttribute("datetime"),
      "2026-11-18",
    );
    await header.click();
    assert.equal(await sort.inputValue(), "latest");
    const heights = await table
      .locator(".bank-line")
      .evaluateAll((rows) =>
        rows.map((el) => el.getBoundingClientRect().height),
      );
    assert.ok(
      heights.every((h) => h >= 56 && h <= 64),
      JSON.stringify(heights),
    );
    const sample = row("Cloud hosting");
    const box = () => sample.locator(".bank-amount").boundingBox();
    const before = await box();
    const opacity = () =>
      sample
        .locator(".bank-quick")
        .evaluate((el) => getComputedStyle(el).opacity);
    assert.equal(await opacity(), "0");
    await sample.locator(".bank-party").focus();
    await page.keyboard.press("Tab");
    assert.equal(await opacity(), "1");
    assert.ok(
      await button("Create expense", sample).evaluate(
        (el) => el === document.activeElement,
      ),
    );
    await sample.hover();
    const after = await box();
    assert.equal(before?.height, after?.height);
    assert.equal(before?.x, after?.x);
    assert.equal(
      after?.x,
      (await row("Card transaction").locator(".bank-amount").boundingBox())?.x,
    );
    await screenshot("shortcuts");
  }
  const trigger = row("Cloud hosting").locator(".bank-action-toggle");
  await expose(row("Cloud hosting"));
  await page.keyboard.press("End");
  assert.equal(
    await page.locator('[role="menuitem"]:focus').innerText(),
    t("Remove transaction"),
  );
  await page.keyboard.press("Escape");
  await row("Cloud hosting").locator(".bank-action-toggle:focus").waitFor();
  await action("Cloud hosting", "Transfer");
  assert.equal(
    await modal
      .getByRole("combobox", { name: t("Category"), exact: true })
      .inputValue(),
    "transfer",
  );
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "hidden" });
  assert.ok(await trigger.evaluate((el) => el === document.activeElement));
  assert.deepEqual(await snapshot(), initial);
  if (narrow)
    await page.locator('[aria-controls="bank-filters bank-order"]').click();
  await sort.selectOption("amount");
  await search.fill("ref-end");
  assert.equal(await table.locator("tbody").count(), 1);
  const long = row("Card transaction");
  await long.locator(".bank-party").click();
  await long
    .locator(".bank-expanded")
    .getByText("ref-end", { exact: false })
    .waitFor();
  await fits();
  await long.locator(".bank-party").click();
  assert.equal(await search.inputValue(), "ref-end");
  assert.equal(await sort.inputValue(), "amount");
  await search.fill("domain-123");
  assert.equal(await table.locator("tbody").count(), 1);
  await search.clear();
  await sort.selectOption("latest");
  await debit.scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => scrollY);
  await debit.locator(".bank-party").click();
  assert.equal(await table.locator(".bank-expanded").count(), 1);
  assert.equal(await page.evaluate(() => scrollY), scroll);
  const domain = debit
    .locator(".bank-share")
    .filter({ hasText: t("Domain registrations") });
  await domain.getByText(money(2380), { exact: false }).waitFor();
  await screenshot("split");
  for (const remove of [false, true]) {
    await press(button("Undo classification", domain));
    await modal
      .locator(".unlink-choice")
      .getByText("domain-123", { exact: false })
      .waitFor();
    await screenshot("unlink");
    await save(remove ? "Undo classification and delete expense" : "Undo match and keep expense");
    await status("Wolkenpost", left);
    await debit
      .locator(".bank-share")
      .filter({ hasText: t("Server hosting") })
      .getByText(money(7140), { exact: false })
      .waitFor();
    const b = await snapshot();
    const l = b.ledger!;
    const bill = l.expenses.find((e) => e.reference === "domain-123")!;
    assert.equal(!!bill, !remove);
    if (bill) {
      assert.equal(progress(draftOf(l, bill).payments, bill.total).paid, 0);
      assert.equal(bill.confirmed, false);
    }
    assert.equal(bankBalances(l).get(b.transactions![0].id), 7140);
    assert.equal((await totals()).find(([n]) => n === 66)![1], 2850);
    await undo();
    await status("Wolkenpost", split);
    assert.deepEqual(await totals(), original);
    if (!(await domain.isVisible())) await debit.locator(".bank-party").click();
  }
  await press(button("Undo classification", domain));
  await save("Undo match and keep expense");
  await status("Wolkenpost", left);
  await debit.locator(".bank-party").click();
  assert.equal(await debit.locator(".bank-expanded").count(), 0);
  await action("Wolkenpost", "Link to an existing expense");
  await modal
    .getByText(t("{amount} will stay unclassified.", { amount: remainder }))
    .waitFor();
  await button("Close").click();
  await modal.waitFor({ state: "hidden" });
  await status("Wolkenpost", left);
  assert.equal(
    bankBalances((await snapshot()).ledger!).get(initial.transactions![0].id),
    7140,
  );
  await action("Wolkenpost", "Link to an existing expense");
  const suggestion = modal
    .locator(".finance-picker .finance-info")
    .filter({ hasText: "domain-123" });
  await button("Create payment from transaction", suggestion).click();
  await save("Complete tax review");
  await status("Wolkenpost", split);
  assert.deepEqual(await totals(), original);
  if (!(await domain.isVisible())) await debit.locator(".bank-party").click();
  await press(button("Undo match", domain));
  await save("Undo match");
  await status("Wolkenpost", left);
  const existing = (await snapshot()).ledger!;
  assert.ok(existing.expenses.some((e) => e.reference === "domain-123"));
  await undo();
  await action("First debit", "Undo match");
  assert.equal(await button("Undo classification and delete expense").count(), 0);
  await save("Undo match");
  await status("First debit", untouched);
  await status("Second debit", t("Server hosting"));
  await undo();
  await action("Office bill", "Edit expense");
  assert.equal(
    await modal.getByLabel(t("Supplier"), { exact: true }).inputValue(),
    "Office",
  );
  await screenshot("edit");
  assert.ok(await button("Done").isEnabled());
  assert.equal(await button("Complete tax review").count(), 0);
  await modal.locator(".expense-notes summary").click();
  await modal.locator(".expense-notes textarea").fill("Updated filing note");
  await save("Save changes");
  const amended = await snapshot();
  const office = amended.ledger!.expenses.find((e) => e.supplier === "Office")!;
  assert.ok(office.confirmed);
  assert.equal(office.notes, "Updated filing note");
  assert.deepEqual(await totals(), original);
  await undo();
  await action("Sale", "Record business income");
  await withoutInvoice();
  const vat = modal.getByLabel(t("VAT"), { exact: true });
  const sale = async () =>
    (await snapshot()).ledger!.classifications.find(
      (c) => c.bankId === initial.transactions![5].id,
    );
  const reopen = async () => {
    await action("Sale", "Edit classification");
  };
  assert.equal(await vat.inputValue(), locale === "de" ? "90,25" : "90.25");
  await modal.getByLabel(t("Document reference")).fill("DEMO-2026-003");
  assert.equal(await modal.getByRole("combobox", { name: t("VAT reporting period"), exact: true }).inputValue(), "2026-Q4");
  await vat.fill("90.25");
  assert.ok(await button("Complete tax review").isEnabled());
  await vat.selectText();
  await page.keyboard.insertText("90,25.00");
  await vat.blur();
  assert.equal(await vat.inputValue(), "90,25.00");
  assert.equal(await vat.getAttribute("aria-invalid"), "true");
  assert.ok(await button("Save for review").isDisabled());
  assert.equal(await button("Complete tax review").count(), 0);
  await vat.press("Enter");
  assert.equal(await sale(), undefined);
  await screenshot("invalid-vat");
  await vat.clear();
  await save("Save for review");
  assert.equal((await sale())!.vatMinor, null);
  await reopen();
  assert.equal(await vat.inputValue(), "");
  await vat.fill("0");
  await save("Save for review");
  assert.equal((await sale())!.vatMinor, 0);
  await reopen();
  assert.equal(await vat.inputValue(), locale === "de" ? "0,00" : "0.00");
  await vat.fill("90,25.00");
  await vat.fill("90,25");
  await save("Complete tax review");
  assert.equal((await sale())!.vatMinor, 9025);
  assert.equal((await sale())!.vatDate, "2026-12-10");
  assert.equal((await sale())!.confirmed, true);
  await reopen();
  assert.equal(await vat.inputValue(), locale === "de" ? "90,25" : "90.25");
  await button("Done").click();
  await modal.waitFor({ state: "hidden" });
  await action("Sale", "Clear classification");
  await save("Clear classification");
  await action("Sale", "Mark as personal");
  await row("Sale").getByText(t("Personal"), { exact: true }).waitFor();
  await action("Sale", "Reclassify");
  await button("Record business income").click();
  await withoutInvoice();
  await modal.getByLabel(t("VAT"), { exact: true }).clear();
  await save("Save for review");
  await status("Sale", t("Business income"));
  await undo();
  await action("Sale", "Clear classification");
  await save("Clear classification");
  await status("Sale", untouched);

  // A tied amount is only a suggestion. The unpaid expense needs a payment,
  // while the paid one has an existing unmatched payment to reuse.
  const cloud = "Cloud hosting";
  await search.fill(cloud);
  await button("Start classifying", page).click();
  const possible = modal.locator(".bank-suggestions");
  const heading = possible.locator("summary");
  await heading
    .getByText(t("Review {count} possible matches", { count: 2 }))
    .waitFor();
  assert.match(await heading.innerText(), /KiezCloud.*KC-2026-12/);
  await screenshot("possible-matches");
  await heading.click();
  await possible
    .getByText(
      t(
        "Several expenses match equally well. Check the reference and select one.",
      ),
    )
    .waitFor();
  const unpaid = possible
    .locator(".finance-info")
    .filter({ hasText: "KC-2026-12" });
  const paid = possible
    .locator(".finance-info")
    .filter({ hasText: "OC-2026-12" });
  await button("Create payment from transaction", unpaid).waitFor();
  const recorded = paid.getByRole("button", {
    name: new RegExp(t("Link to recorded payment")),
  });
  await recorded.waitFor();
  assert.equal(
    await button("Create payment from transaction", paid).count(),
    0,
  );
  const supplierField = modal.getByLabel(t("Supplier"), { exact: true });
  assert.equal(await supplierField.inputValue(), cloud);
  await heading.click();
  await supplierField.fill("Changed supplier");
  await modal.locator('input[type="file"]').setInputFiles({
    name: "queued.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.6 fictional document for the bank test"),
  });
  const queued = modal.getByText("queued.pdf", { exact: false }).first();
  await queued.waitFor();
  await button("Expense category").click();
  await modal.getByLabel(t("Search all categories")).fill("VPS");
  await modal.getByText(t("1 result"), { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".category-trigger:focus").waitFor();
  for (const attempt of [
    () => button("Exit").click(),
    () => button("Cancel").click(),
    () => button("Close dialog").click(),
    ...(!narrow ? [() => page.mouse.click(5, 5)] : []),
    () => page.keyboard.press("Escape"),
    () => button("Skip for now").click(),
    () => button("More actions").click(),
  ]) {
    await discard(attempt);
    await modal
      .getByText(
        t("Transaction {current} of {total}", { current: 1, total: 1 }),
      )
      .waitFor();
    assert.equal(await supplierField.inputValue(), "Changed supplier");
    assert.ok(await queued.isVisible());
  }
  await heading.click();
  await discard(() => recorded.click());
  assert.equal(await supplierField.inputValue(), "Changed supplier");
  await discard(() => button("Exit").click(), true);
  await modal.waitFor({ state: "hidden" });
  assert.equal(await search.inputValue(), cloud);
  await action(cloud, "Create expense");
  assert.equal(await supplierField.inputValue(), cloud);
  await heading.click();
  await button("Create payment from transaction", unpaid).click();
  assert.equal(await supplierField.inputValue(), "KiezCloud");
  await button("Cancel").click();
  await modal.waitFor({ state: "hidden" });
  await action(cloud, "Create expense");
  await heading.click();
  await recorded.click();
  assert.equal(await supplierField.inputValue(), "Other Cloud");
  await save("Save for review");
  const linked = (await snapshot()).ledger!;
  assert.equal(linked.expenses.length, initial.ledger!.expenses.length);
  assert.equal(linked.payments.length, initial.ledger!.payments.length);
  await undo();
  await search.clear();

  const paymentRow = row("Example FX");
  await paymentRow.locator(".bank-party").click();
  const fee = paymentRow
    .locator(".bank-share")
    .filter({ hasText: formatRate(500, "GBP", locale) });
  await fee
    .getByText(t("Evidence stored externally"), { exact: false })
    .waitFor();
  await button("Edit expense", fee).waitFor();
  await paymentRow.locator(".bank-party").click();
  if (narrow) await expose(paymentRow);
  assert.equal(
    await paymentRow
      .getByRole(narrow ? "menuitem" : "link", {
        name: t("View issued invoice"),
      })
      .getAttribute("href"),
    "/invoices/" + initial.invoices[0].id,
  );
  await press(
    paymentRow.getByRole(narrow ? "menuitem" : "link", {
      name: t("View issued invoice"),
    }),
  );
  await page.waitForURL("**/invoices/" + initial.invoices[0].id);
  await page.getByRole("link", { name: t("Download PDF") }).waitFor();
  await page.goBack();
  await page.waitForURL("**/bank");
  const beforeSale = await snapshot();
  await action("Example FX", "Edit payment details");
  await save("Done");
  assert.deepEqual(await snapshot(), beforeSale);
  await action("Example FX", "Edit payment details");
  await modal.locator(".payment-details > summary").click();
  await modal.getByLabel(t("Payment date"), { exact: true }).fill("2026-12-06");
  await save("Save for review");
  assert.equal((await snapshot()).ledger!.conversions[0].confirmed, false);
  await undo();
  await action("Example FX", "Unlink payment");
  await modal.getByText(t("The linked fee will also be removed.")).waitFor();
  await modal
    .getByText(initial.invoices[0].issued!.number, { exact: false })
    .waitFor();
  await modal.getByText(money(1000), { exact: true }).waitFor();
  await modal
    .getByText(formatRate(500, "GBP", locale), { exact: true })
    .waitFor();
  await screenshot("reverse");
  await save("Reverse payment and linked fee");
  await status("Example FX", untouched);
  assert.equal((await snapshot()).ledger!.conversions.length, 0);
  await undo();
  assert.deepEqual(await totals(), original);
  await action("Example FX", "Unlink payment");
  await save("Reverse payment and linked fee");
  await action("Example FX", "Match invoice");
  await modal
    .getByLabel(t("Issued invoice"))
    .selectOption(initial.invoices[0].id);
  await modal.getByLabel(t("Payment date") + " · GBP").fill("2026-12-05");
  await modal.getByRole("combobox", { name: t("Conversion fee"), exact: true }).selectOption("known");
  await modal.getByLabel(t("Fee amount"), { exact: true }).fill("5");
  await button("Match invoice").click();
  assert.equal(await modal.getByRole("combobox", { name: t("VAT reporting period"), exact: true }).inputValue(), "2026-Q4");
  const rematched = await snapshot();
  assert.equal(rematched.ledger!.conversions[0].rate, "1.16");
  assert.equal(rematched.ledger!.conversions[0].rateMethod, "calculated");
  assert.equal(
    rematched.ledger!.expenses.length,
    initial.ledger!.expenses.length,
  );
  assert.equal(
    rematched.ledger!.allocations.filter((a) => a.kind === "invoice").length,
    1,
  );
  assert.deepEqual(rematched.invoices, initial.invoices);
  await save("Undo");
  await status("Example FX", untouched);
  assert.equal((await snapshot()).ledger!.conversions.length, 0);

  await search.fill("Queue");
  if (narrow && !(await sort.isVisible()))
    await page.locator('[aria-controls="bank-filters bank-order"]').click();
  await page
    .getByLabel(t("Bank account"), { exact: true })
    .selectOption(initial.bankAccounts!.find((a) => a.name === "Demo")!.id);
  await page.getByLabel(t("Booking month")).selectOption("2026-12");
  await page.getByLabel(t("Filter by category")).selectOption("unclassified");
  await page.getByLabel(t("Sort by"), { exact: true }).selectOption("oldest");
  assert.equal(await page.locator(".bank-row").count(), 4);
  await button("Start classifying", page).click();
  const position = (current: number, total = 4) =>
    modal
      .getByText(t("Transaction {current} of {total}", { current, total }))
      .waitFor();
  await position(1);
  const supplier = () => modal.getByLabel(t("Supplier"), { exact: true });
  assert.equal(await supplier().inputValue(), "Wolkenpost");
  await button("Expense category").click();
  const suggestions = page.locator(".category-suggestions");
  await suggestions.getByText(t("Recent choices")).waitFor();
  await suggestions.getByText(t("Frequently used")).waitFor();
  const supplierChoices = suggestions.filter({ hasText: "Wolkenpost" });
  await screenshot("suggestions");
  await press(button("Server hosting", supplierChoices));
  await page.locator(".category-trigger:focus").waitFor();
  assert.equal(await button("Complete tax review").count(), 0);
  failSave();
  await button("Save and next").click();
  await modal
    .locator('[role="alert"]:focus')
    .filter({ hasText: t("Unable to save.") })
    .waitFor();
  await position(1);
  assert.equal(await supplier().inputValue(), "Wolkenpost");
  await button("Expense category").getByText(t("Server hosting")).waitFor();
  await page.keyboard.press("Control+Enter");
  await position(2);
  assert.equal(await supplier().inputValue(), "Queue B");
  assert.equal((await snapshot()).ledger!.expenses.at(-1)?.confirmed, false);
  await button("Skip for now").click();
  await position(3);
  assert.equal(await supplier().inputValue(), "Queue C");
  await modal.getByLabel(t("Amount") + " · EUR", { exact: true }).fill("71.40");
  await screenshot("batch");
  await button("Save for review").click();
  await button("Skip for now").waitFor();
  await position(3);
  for (const name of [
    "Add another expense",
    "Link to an existing expense",
    "Mark the remainder as personal",
  ] as const)
    await button(name).waitFor();
  await modal
    .locator(".split-balance")
    .getByText(t("{amount} will stay unclassified.", { amount: remainder }))
    .waitFor();
  await button("Skip for now").click();
  await position(4);
  await modal.getByLabel(t("Issued invoice")).waitFor();
  await button("More actions").click();
  await button("Mark as personal").click();
  await modal.getByText(t("Batch complete")).waitFor();
  for (const [status, n] of [
    ["Skipped", 1],
    ["Partially allocated", 1],
    ["Fully matched", 2],
  ] as const) {
    const total = modal
      .locator(".finance-total")
      .filter({ hasText: t(status) });
    assert.equal(await total.locator("strong").innerText(), String(n));
  }
  await screenshot("complete");
  await button("Resume unfinished").click();
  await position(1, 2);
  await button("Exit").click();
  await modal.waitFor({ state: "hidden" });
  assert.equal(await search.inputValue(), "Queue");
  assert.equal(await page.locator(".bank-row").count(), 1);
  await action("Queue B", "Mark as personal");
  await button("Undo", page).waitFor();
  const old = await snapshot();
  const current = old.ledger!.classifications.find(
    (c) => c.bankId === old.transactions![8].id,
  )!;
  await conflict(
    writeData(old, "/api/bank", {
      action: "classify",
      revision: old.ledger!.revision,
      bankId: current.bankId,
      entry: { ...current, reference: "Later edit" },
    }).backup,
  );
  await page
    .getByText(
      t(
        "Undo is unavailable because the workspace changed. Your newer changes are safe.",
      ),
    )
    .waitFor();
  assert.equal(await button("Undo", page).count(), 0);
  assert.equal(
    (await snapshot()).ledger!.classifications.at(-1)?.reference,
    "Later edit",
  );
  await fits();
}
