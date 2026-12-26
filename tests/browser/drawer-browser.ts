/**
 * @file Exercise financial drawers inside the bank browser fixture, including focus
 * and draft state as the user moves between records.
 */

import { goToSection } from "./workspace-navigation";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";
import { formatRate } from "../../src/lib/billing";
import { bankBalances } from "../../src/lib/ledger";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { type Locale, type Message, translator } from "../../src/lib/i18n";

/**
 * Keep the first line intact while a second one changes VAT and asset
 * treatment. Hiding a field must leave its value available on return.
 */
async function checkMixedPurchase(page: Page, locale: Locale) {
  const t = translator(locale);
  const drawer = page.locator("dialog.drawer");
  const lines = drawer.locator(".purchase-item");
  const first = lines.first();
  const second = lines.nth(1);
  const amount = t("Amount") + " · EUR";
  const original = await first.getByLabel(amount, { exact: true }).inputValue();
  await drawer.getByRole("button", { name: t("Add item") }).click();
  await second.getByLabel(amount, { exact: true }).fill("119");

  const vat = second.getByRole("combobox", { name: t("VAT treatment"), exact: true });
  const rate = second.getByLabel(t("Foreign VAT") + " %", { exact: true });
  await vat.selectOption("foreign");
  await rate.fill("12.5");
  await vat.selectOption("standard");
  assert.equal(await rate.count(), 0);
  await vat.selectOption("foreign");
  assert.equal((await rate.inputValue()).replace(",", "."), "12.50");
  await vat.selectOption("standard");

  await second.getByRole("button", { name: t("Expense category"), exact: true }).click();
  const search = page.getByLabel(t("Search all categories"));
  await search.fill(t("Office furniture"));
  await search.press("Enter");
  const method = second.getByRole("combobox", { name: t("Depreciation"), exact: true });
  const years = second.getByLabel(t("Useful life in years"));
  const source = second.getByLabel(t("Reason or source for the useful life"));
  await second.getByLabel(t("Asset name")).fill("Desk");
  await method.selectOption("linear");
  await years.fill("8");
  await source.fill("Example schedule");
  await method.selectOption("review");
  assert.equal(await years.count(), 0);
  assert.equal(await source.count(), 0);
  await method.selectOption("linear");
  assert.equal(await years.inputValue(), "8");
  assert.equal(await source.inputValue(), "Example schedule");
  assert.equal(await first.locator(".asset-name").count(), 0);

  await second.getByRole("button", { name: t("Remove"), exact: true }).click();
  assert.equal(await lines.count(), 1);
  assert.equal(await first.getByLabel(amount, { exact: true }).inputValue(), original);
  assert.equal(await first.getByRole("combobox", { name: t("VAT treatment"), exact: true }).inputValue(), "standard");
  assert.equal(await drawer.locator(".split-running, .asset-name").count(), 0);
}

// Run with BANK_TEST_DRAWERS=1 node --import tsx tests/browser/bank-browser.ts
export async function checkDrawers(
  page: Page,
  locale: Locale,
  narrow: boolean,
  failSave: () => void,
  snapshot: () => Promise<WorkspaceBackup>,
) {
  const t = translator(locale);
  const row = page.getByRole("rowgroup", { name: "Cloud hosting" });
  const trigger = row.locator(".bank-action-toggle");
  const drawer = page.locator("dialog.drawer");
  const button = (label: Message) =>
    page.getByRole("button", { name: t(label), exact: true });
  await trigger.waitFor();
  const definition = page.locator(".term-definition:popover-open");
  async function explain(scope: string, term: Message, keyboard = false) {
    const control = page.locator(scope).getByRole("button", {
      name: t("Explain {term}", { term: t(term) }), exact: true,
    });
    if (keyboard) await control.press("Enter");
    else await control.click();
    await definition.getByText(t(term), { exact: true }).waitFor({ timeout: 5000 });
    assert.ok(await definition.evaluate((panel) => {
      const box = panel.getBoundingClientRect();
      return panel === document.activeElement && panel.scrollWidth <= panel.clientWidth &&
        box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
    }));
    if (process.env.BANK_TEST_SCREENSHOTS && (term === "Bank transaction" || term === "Expense"))
      await page.screenshot({ path: "/tmp/freiberio-term-" + term + "-" + locale + ".png" });
    await page.keyboard.press("Escape");
    await definition.waitFor({ state: "detached" });
    assert.ok(await control.evaluate((el) => el === document.activeElement));
  }
  await explain(".bank-list > header", "Bank transaction", true);
  // Only count transitions that finish while the native dialog is still open.
  const events = await page.evaluateHandle(() => {
    const log: string[] = [];
    document.addEventListener("transitionend", (event) => {
      const el = event.target;
      if (!(el instanceof HTMLDialogElement) || !el.matches(".drawer[open]"))
        return;
      const position = el.getBoundingClientRect();
      const value =
        event.pseudoElement === "::backdrop"
          ? getComputedStyle(el, "::backdrop").opacity
          : position.left >= innerWidth
            ? "out"
            : "in";
      log.push([event.propertyName, value, event.elapsedTime].join(" "));
    });
    return log;
  });
  const takeEvents = () => events.evaluate((list) => list.splice(0).sort());
  async function open(action: Message, reduced = false) {
    if (action === "Transfer" || narrow) {
      await trigger.click();
      await row.getByRole("menuitem", { name: t(action), exact: true }).click();
    } else {
      await row.hover();
      await row.getByRole("button", { name: t(action), exact: true }).click();
    }
    await drawer.waitFor();
    const backdrop = await drawer.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished));
      const style = getComputedStyle(el, "::backdrop");
      return [style.backdropFilter, style.backgroundColor, style.opacity];
    });
    assert.deepEqual(backdrop, ["none", "rgba(0, 0, 0, 0.24)", "1"]);
    assert.deepEqual(
      await takeEvents(),
      reduced ? [] : ["opacity 1 0.25", "transform in 0.25"],
    );
  }
  async function closed(reduced = false) {
    await drawer.waitFor({ state: "detached" });
    assert.deepEqual(
      await takeEvents(),
      reduced ? [] : ["opacity 0 0.25", "transform out 0.25"],
    );
    assert.notEqual(
      await page.evaluate(
        () => getComputedStyle(document.documentElement).overflow,
      ),
      "hidden",
    );
  }
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
    await page.locator('html[data-theme="' + colorScheme + '"]').waitFor();
    await open("Transfer");
    await page.keyboard.press("Escape");
    await closed();
    assert.ok(await trigger.evaluate((el) => el === document.activeElement));
    await open("Create expense");
    await button("Cancel").click();
    await closed();
    await open("Transfer");
    const category = drawer.getByRole("combobox", { name: t("Category"), exact: true });
    const reference = drawer.getByLabel(t("Document reference"), { exact: true });
    const originalReference = await reference.inputValue();
    await reference.fill("DEMO-REFERENCE");
    await category.selectOption("personal");
    assert.equal(await reference.count(), 0);
    await category.selectOption("transfer");
    assert.equal(await reference.inputValue(), "DEMO-REFERENCE");
    await reference.fill(originalReference);
    await button("Close dialog").click();
    await closed();
    if (!narrow) {
      await open("Transfer");
      await page.mouse.click(5, 400);
      await closed();
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open("Create expense", true);
    await page.keyboard.press("Escape");
    await closed(true);
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open("Create expense");
  const supplier = drawer.getByLabel(t("Supplier"), { exact: true });
  await drawer.getByRole("button", { name: t("Expense category"), exact: true }).click();
  const search = page.getByLabel(t("Search all categories"));
  await button("Client work").click();
  await button("Project materials").waitFor();
  assert.equal(await button("Stock for resale").count(), 0);
  await search.fill(t("Stock for resale"));
  await page.locator(".category-results").getByText(t("No matches found")).waitFor();
  await search.fill(t("Software subscriptions"));
  await search.press("Enter");
  const vat = drawer.getByRole("combobox", { name: t("VAT treatment"), exact: true });
  const vatDate = drawer.getByRole("combobox", { name: t("VAT reporting period"), exact: true });
  await vat.selectOption("standard");
  const advanced = drawer.locator(".finance-advanced");
  await advanced.locator("summary").first().click();
  const status = drawer.getByRole("combobox", { name: t("Your VAT status at purchase"), exact: true });
  assert.equal(await status.inputValue(), "REGULAR");
  const currency = drawer.getByRole("combobox", { name: t("Expense currency"), exact: true });
  const business = drawer.getByLabel(t("Professional use") + " %", { exact: true });
  const limit = drawer.getByLabel(t("Deductible share of business cost") + " %", { exact: true });
  const inputVat = drawer.getByLabel(t("Input VAT entitlement") + " %", { exact: true });
  assert.equal(await currency.count(), 0);
  assert.equal(await limit.count(), 0);
  assert.equal(await inputVat.count(), 0);
  await business.fill("60");
  const captureSettings = async (label: string) => {
    await advanced.evaluate((el) => el.scrollIntoView({ block: "center" }));
    assert.ok(await advanced.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    if (process.env.BANK_TEST_SCREENSHOTS)
      await page.screenshot({path: "/tmp/freiberio-purchase-" + label + "-" + locale + ".png"});
  };
  await captureSettings("defaults");
  await advanced.getByText(t("Based on {share}% professional use.", { share: 60 }), { exact: false }).waitFor();
  await button("Invoice in another currency?").click();
  assert.equal(await currency.inputValue(), "EUR");
  assert.ok(await currency.evaluate((el) => el === document.activeElement));
  await button("Adjust deductions").click();
  await limit.waitFor();
  assert.ok(await limit.evaluate((el) => el === document.activeElement));
  assert.equal(await limit.inputValue(), locale === "de" ? "100,00" : "100.00");
  await limit.fill("50");
  await limit.blur();
  await captureSettings("limits");
  const warning = (part: Message) => drawer.locator(".expense-checks").getByRole("button", {name: t(part), exact: true});
  await warning("Check the income tax deduction limit in advanced settings. Restricted deductions require separate reporting.").click();
  assert.ok(await limit.evaluate((el) => el === document.activeElement));
  await limit.fill("100");
  await inputVat.fill("50");
  await status.selectOption("SMALL_BUSINESS");
  assert.equal(await inputVat.count(), 0);
  await status.selectOption("REGULAR");
  assert.equal(await inputVat.inputValue(), locale === "de" ? "50,00" : "50.00");
  await inputVat.fill("100");
  await business.fill("100");
  await vat.selectOption("zero");
  const reason = drawer.getByRole("combobox", { name: t("Reason for no VAT"), exact: true });
  await reason.selectOption("import");
  assert.equal(await inputVat.count(), 0);
  await warning("Check the reason for no VAT. Freiberio can’t complete tax review for imports or other special cases.").click();
  assert.ok(await reason.evaluate((el) => el === document.activeElement));
  await vat.selectOption("standard");
  assert.equal(await vatDate.inputValue(), "2026-Q4");
  await explain(".tax-dates", "VAT reporting period", true);
  const received = drawer.getByLabel(t("Invoice received"), { exact: true });
  const originalDay = await received.inputValue();
  await received.clear();
  assert.equal(await vatDate.inputValue(), "");
  await received.fill("2027-01-04");
  assert.equal(await vatDate.inputValue(), "2027-Q1");
  await received.fill(originalDay);
  assert.equal(await vatDate.inputValue(), "2026-Q4");
  await vatDate.selectOption("2026-Q3");
  await received.fill("2026-12-21");
  assert.equal(await vatDate.inputValue(), "2026-Q3");
  await vat.selectOption("zero");
  await drawer.getByRole("combobox", { name: t("Reason for no VAT"), exact: true }).selectOption("exempt");
  assert.equal(await drawer.locator(".tax-dates").count(), 0);
  await vat.selectOption("standard");
  assert.equal(await vatDate.inputValue(), "2026-Q3");
  await drawer.locator(".vat-period-field .expense-link").click();
  assert.equal(await vatDate.inputValue(), "2026-Q4");
  await checkMixedPurchase(page, locale);
  assert.equal(await vatDate.inputValue(), "2026-Q4");
  await drawer.getByRole("button", { name: t("Expense category"), exact: true }).click();
  await search.fill(t("Rent (home office as main workplace)"));
  await search.press("Enter");
  assert.equal(await vatDate.count(), 0);
  assert.equal(await drawer.locator(".finance-advanced").count(), 0);
  await drawer.getByText(t("No VAT charged"), { exact: true }).waitFor();
  assert.equal(await vat.count(), 0);
  await drawer.getByLabel(t("Add invoice or receipt (optional)")).waitFor({ state: "attached" });
  assert.equal(await drawer.getByText(t("Upload a receipt or confirm an external reference."), {exact: true}).count(), 0);
  const share = drawer.getByLabel(t("Business use of rent") + " %", { exact: true });
  assert.equal(await share.inputValue(), locale === "de" ? "100,00" : "100.00");
  await drawer.getByLabel(t("Full rent") + " · EUR").fill("1000");
  await drawer.locator(".expense-payments[open]").waitFor();
  assert.equal(await button("Change payment").count(), 0);
  await share.fill(locale === "de" ? "12,5" : "12.5");
  await share.blur();
  const breakdown = await drawer.locator(".item-breakdown").innerText();
  assert.match(breakdown, /125/);
  assert.match(breakdown, /875/);
  await supplier.fill("Unsaved supplier");
  await explain("dialog.drawer > header", "Expense", true);
  await explain(".purchase-proof", "Supplier invoice or receipt");
  await explain(".payment-section", "Payment");
  await drawer.locator(".expense-payments[open]").waitFor();
  await explain(".bank-allocation", "Bank transaction");
  await explain(".bank-allocation", "Allocated amount");
  assert.equal(await supplier.inputValue(), "Unsaved supplier");
  await button("Cancel").click();
  await button("Keep editing").click();
  assert.equal(await supplier.inputValue(), "Unsaved supplier");
  assert.deepEqual(await takeEvents(), []);
  await page.keyboard.press("Escape");
  await button("Discard changes").click();
  await closed();
  await open("Create expense");
  failSave();
  await button("Save for review").click();
  await drawer.getByText(t("Unable to save."), { exact: true }).waitFor();
  assert.deepEqual(await takeEvents(), []);
  await button("Save for review").click();
  await closed();

  // Enter through the same status link as a user reviewing a saved expense.
  await row.getByRole("link", { name: t("Awaiting tax review") }).click();
  await drawer.waitFor();
  await drawer.getByRole("button", { name: t("Expense category"), exact: true }).click();
  await search.fill(t("Rent (home office as main workplace)"));
  await search.press("Enter");
  const paid = drawer.locator(".matched-payment");
  await paid.getByText(t("Paid"), { exact: true }).waitFor();
  await paid.getByText("Cloud hosting", { exact: true }).waitFor();
  assert.ok((await paid.innerText()).includes("Demo"));
  assert.ok(await paid.evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert.equal(await drawer.getByLabel(t("Payment date"), { exact: true }).count(), 0);
  await explain(".matched-payment", "Payment");
  await button("Change payment").click();
  await drawer.locator(".expense-payments[open] summary:focus").waitFor();
  await drawer.getByRole("button", { name: t("Unlink"), exact: true }).waitFor();
  await drawer.getByLabel(t("Payment date"), {exact: true}).fill("2026-01-01");
  const period = drawer.getByLabel(t("Rent period (month)"), {exact: true});
  const due = drawer.getByLabel(t("Rent due date"), {exact: true});
  assert.equal(await period.inputValue(), "");
  assert.equal(await due.inputValue(), "");
  const guide = drawer.locator(".drawer-footer .review-guide");
  assert.equal(await button("Complete tax review").count(), 0);
  assert.equal(await guide.count(), 0);
  await period.fill("2025-12");
  await due.fill("2025-12-30");
  await drawer.getByText(t("Outside the available EÜR preview"), {exact: false}).first().waitFor();
  await period.fill("2026-01");
  await due.fill("2026-01-03");
  await drawer.locator(".rent-period-fields p").filter({hasText: "2026"}).waitFor();
  await guide.waitFor();
  await explain(".review-guide", "Tax review");
  assert.deepEqual(await guide.locator("strong").allTextContents(), [
    t("Save for later"),
    t("Complete tax review"),
  ]);
  assert.ok(await guide.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await button("Complete tax review").click();
  await drawer.waitFor({state: "detached"});

  // Reopen the saved expense from Bookkeeping and verify cancellation, deletion and undo.
  await goToSection(page, "/expenses");
  await page.locator(".new-expense-action .term-help").click();
  await definition.waitFor();
  await page.locator(".expenses-heading h1").click();
  await definition.waitFor({ state: "detached" });
  assert.equal(await drawer.count(), 0);
  const bill = page.locator(".expense-row").filter({ hasText: "Cloud hosting" }).first();
  const choice = page.getByRole("dialog", { name: t("Unlink bank transaction"), exact: true });
  const method = choice.getByRole("combobox", { name: t("Payment method"), exact: true });
  const keep = choice.getByRole("radio", { name: t("Keep as paid"), exact: true });
  const apply = choice.getByRole("button", { name: t("Apply"), exact: true });
  const original = (await snapshot()).ledger!;
  const expense = original.expenses.find((e) => e.supplier === "Cloud hosting")!;
  const paymentId = original.allocations.find((a) => a.target === expense.id)!.paymentId;
  const payment = original.payments.find((p) => p.id === paymentId)!;
  for (const outcome of ["unpaid", "cash", "other", "bank"] as const) {
    const revision = (await snapshot()).ledger!.revision;
    await bill.locator(".expense-primary .expense-link").click();
    await button("Unlink").click();
    if (outcome === "unpaid") {
      await choice.getByText(t("After saving, you can classify the {amount} bank transaction again.", {
        amount: formatRate(5950, "EUR", locale, "symbol"),
      })).waitFor();
      await keep.check();
      await method.selectOption("cash");
      await explain(".payment-choice", "Expense");
      await explain(".payment-choice", "Payment");
      assert.equal(await method.inputValue(), "cash");
      await choice.getByRole("button", { name: t("Cancel"), exact: true }).click();
      await button("Unlink").click();
    }
    await choice.getByRole("group", { name: t("What happens to the expense?") }).waitFor();
    const unpaid = choice.getByRole("radio", { name: t("Mark as unpaid") });
    assert.ok(await unpaid.isChecked());
    await unpaid.press("Enter");
    assert.ok(await choice.isVisible());
    assert.equal(await method.count(), 0);
    if (outcome !== "unpaid") {
      await keep.check();
      assert.equal(await method.inputValue(), "bank");
      await method.selectOption(outcome);
    }
    assert.ok(await choice.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await apply.click();
    await choice.waitFor({ state: "detached" });
    assert.equal((await snapshot()).ledger!.revision, revision);
    await drawer.locator(".save-review").click();
    await drawer.waitFor({ state: "detached" });
    const saved = (await snapshot()).ledger!;
    assert.deepEqual(saved.payments.find((p) => p.id === paymentId),
      outcome === "unpaid" ? undefined : { ...payment, method: outcome });
    assert.equal(saved.matches.some((m) => m.paymentId === paymentId), false);
    assert.equal(saved.expenses.find((e) => e.id === expense.id)!.confirmed, outcome === "bank");
    await button("Undo").click();
    await page.locator(".finance-feedback").waitFor({ state: "hidden" });
  }

  // A split debit releases just the share linked to this expense.
  const split = page.locator(".expense-row").filter({ hasText: "Wolkenpost" })
    .filter({ hasText: formatRate(7140, "EUR", locale) });
  await split.locator(".expense-primary .expense-link").click();
  await button("Unlink").click();
  await choice.getByText(t("After saving, you can classify {amount} of the {total} bank transaction again.", {
    amount: formatRate(7140, "EUR", locale, "symbol"),
    total: formatRate(9520, "EUR", locale, "symbol"),
  })).waitFor();
  await choice.getByRole("button", { name: t("Cancel"), exact: true }).click();
  await drawer.getByRole("button", { name: t("Close dialog") }).click();
  await drawer.waitFor({ state: "detached" });

  // Removing just one of two links must leave the other bank match intact.
  const twin = page.locator(".expense-row").filter({ hasText: "Twin" });
  await twin.locator(".expense-primary .expense-link").click();
  await button("Unlink").first().click();
  await choice.waitFor();
  assert.equal(await choice.getByRole("radio").count(), 0);
  assert.equal(await method.count(), 0);
  await apply.click();
  await drawer.locator(".save-review").click();
  await drawer.waitFor({ state: "detached" });
  const partial = (await snapshot()).ledger!;
  assert.equal(partial.matches.length, original.matches.length - 1);
  const removed = original.matches.find((m) => !partial.matches.some((link) => link.id === m.id))!;
  assert.ok(partial.matches.some((m) => m.paymentId === removed.paymentId));
  assert.equal(partial.payments.find((p) => p.id === removed.paymentId)!.method, "bank");
  await button("Undo").click();
  await page.locator(".finance-feedback").waitFor({ state: "hidden" });

  await bill.locator(".expense-primary .expense-link").click();
  await drawer.waitFor();
  assert.equal(await guide.count(), 0);
  assert.equal(await drawer.locator(".finance-advanced, .tax-dates").count(), 0);
  // The saved payment now has a different date from the bank transaction.
  await drawer.locator(".expense-payments[open]").waitFor();
  assert.equal(await paid.count(), 0);
  await drawer.getByRole("button", { name: t("Delete expense"), exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: t("Delete expense?") });
  await confirmation.getByText(t("These bank amounts will be available to classify again.")).waitFor();
  await confirmation.getByRole("button", { name: t("Cancel") }).click();
  await drawer.getByRole("button", { name: t("Close dialog") }).click();
  await bill.locator(".expense-toggle").click();
  await explain(".expense-issues", "Matching status");
  await bill.getByRole("button", { name: t("Delete expense") }).click();
  await confirmation.getByRole("button", { name: t("Delete expense"), exact: true }).click();
  await bill.waitFor({ state: "detached" });
  await button("Undo").click();
  await bill.waitFor();

  await goToSection(page, "/bank");
  await trigger.click();
  await row.getByRole("menuitem", { name: t("Undo classification"), exact: true }).click();
  await drawer.getByRole("button", { name: t("Undo classification and delete expense") }).click();
  await drawer.waitFor({ state: "detached" });
  const after = await snapshot();
  const cloud = after.transactions!.find((r) => r.description === "Cloud hosting")!;
  assert.ok(cloud);
  assert.equal(bankBalances(after.ledger!).get(cloud.id) ?? 0, 0);
  assert.ok(!after.ledger!.expenses.some((expense) => expense.supplier === "Cloud hosting"));

  const existing = page.getByRole("rowgroup", { name: "First debit" });
  await existing.locator(".bank-action-toggle").click();
  await existing.getByRole("menuitem", { name: t("Undo match"), exact: true }).click();
  assert.equal(await drawer.getByRole("button", { name: t("Undo classification and delete expense") }).count(), 0);
  await drawer.getByRole("button", { name: t("Undo match"), exact: true }).click();
  await drawer.waitFor({ state: "detached" });
  const unlinked = await snapshot();
  assert.equal(unlinked.ledger!.expenses.length, after.ledger!.expenses.length);
  assert.equal(unlinked.ledger!.matches.length, after.ledger!.matches.length - 1);

}
