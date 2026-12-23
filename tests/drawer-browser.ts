import { goToSection } from "./workspace-navigation";
import type { WorkspaceBackup } from "../src/lib/workspace-backup";
import { bankBalances } from "../src/lib/ledger";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { type Locale, type Message, translator } from "../src/lib/i18n";

// Run with BANK_TEST_DRAWERS=1 node --import tsx tests/bank-browser.ts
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
  await search.fill(t("Rent (home office as main workplace)"));
  await search.press("Enter");
  await drawer.getByText(t("No VAT charged"), { exact: true }).waitFor();
  assert.equal(await drawer.getByLabel(t("VAT treatment"), { exact: true }).count(), 0);
  await drawer.getByLabel(t("Add invoice or receipt (optional)")).waitFor({ state: "attached" });
  assert.equal(await drawer.getByText(t("Upload a receipt or confirm an external reference."), {exact: true}).count(), 0);
  const share = drawer.getByLabel(t("Business use of rent") + " %", { exact: true });
  assert.equal(await share.inputValue(), locale === "de" ? "100,00" : "100.00");
  await drawer.getByLabel(t("Full rent") + " · EUR").fill("1000");
  await share.fill(locale === "de" ? "12,5" : "12.5");
  await share.blur();
  const breakdown = await drawer.locator(".item-breakdown").innerText();
  assert.match(breakdown, /125/);
  assert.match(breakdown, /875/);
  await supplier.fill("Unsaved supplier");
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
  await drawer.locator(".expense-payments summary").click();
  await drawer.getByLabel(t("Payment date"), {exact: true}).fill("2026-01-01");
  const period = drawer.getByLabel(t("Rent period (month)"), {exact: true});
  const due = drawer.getByLabel(t("Rent due date"), {exact: true});
  assert.equal(await period.inputValue(), "");
  assert.equal(await due.inputValue(), "");
  assert.equal(await button("Confirm for tax preview").count(), 0);
  await period.fill("2025-12");
  await due.fill("2025-12-30");
  await drawer.getByText(t("Outside the available EÜR preview"), {exact: false}).first().waitFor();
  await period.fill("2026-01");
  await due.fill("2026-01-03");
  await drawer.locator(".rent-period-fields p").filter({hasText: "2026"}).waitFor();
  await button("Confirm for tax preview").click();
  await drawer.waitFor({state: "detached"});

  // Reopen the saved expense from Bookkeeping and verify cancellation, deletion and undo.
  await goToSection(page, "/expenses");
  const bill = page.locator(".expense-row").filter({ hasText: "Cloud hosting" }).first();
  await bill.locator(".expense-primary .expense-link").click();
  await drawer.getByRole("button", { name: t("Delete expense"), exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: t("Delete expense?") });
  await confirmation.getByText(t("These bank amounts will be available to classify again.")).waitFor();
  await confirmation.getByRole("button", { name: t("Cancel") }).click();
  await drawer.getByRole("button", { name: t("Close dialog") }).click();
  await bill.locator(".expense-toggle").click();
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
