import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { translator, type Locale, type Message } from "../src/lib/i18n";
import { formatRate } from "../src/lib/billing";
import { newExpense } from "../src/lib/ledger";
import { receivables } from "./fixtures/receivables";

export function coreWorkspace() {
  const d = receivables([47500], [56525, -9520, -1500]);
  d.businessProfile!.vatFrequency = "QUARTERLY";
  const doc = d.invoices[0].issued!;
  const [credit, debit] = d.transactions!;
  credit.reference = doc.number;
  credit.counterparty = doc.buyer.name;
  debit.description = "Wolkenpost";
  debit.reference = "WP-4310 WP-4311";
  d.ledger!.expenses = [7140, 2380].map((n, k) => ({
    ...newExpense("REGULAR", "2026-12-01", n),
    supplier: "Wolkenpost",
    reference: "WP-" + (4310 + k),
    external: true,
  }));
  return d;
}
export async function checkCore(
  page: Page,
  locale: Locale,
  routeTo: (path: string) => Promise<void>,
  snapshot: () => Promise<ReturnType<typeof coreWorkspace>>,
) {
  const t = translator(locale),
    button = (key: Message) =>
      page.getByRole("button", { name: t(key), exact: true });
  const drawer = page.locator("dialog.drawer");
  const initial = await snapshot(),
    i = initial.invoices[0];
  const action = async (text: string, key: Message) => {
    const row = page.locator(".bank-row").filter({ hasText: text });
    const label = t(key);
    if (page.viewportSize()!.width < 500) {
      await row.locator(".bank-action-toggle").click();
      await row
        .getByRole("menuitem")
        .filter({ hasText: label })
        .first()
        .click();
    } else {
      await row.hover();
      await row.getByRole("button", { name: label, exact: true }).click();
    }
  };
  const reviewBills = () => action("Wolkenpost", "Link to an existing expense");
  await reviewBills();
  await button("Review both bills").click();
  await button("Cancel").click();
  await drawer.waitFor({ state: "detached" });
  assert.deepEqual(await snapshot(), initial);
  await reviewBills();
  await button("Review both bills").click();
  await button("Link both bills").click();
  await drawer.waitFor({ state: "detached" });
  assert.equal((await snapshot()).ledger!.matches.length, 2);
  await button("Undo").click();
  await page.locator(".finance-feedback").waitFor({ state: "hidden" });
  const money = (n: number) => formatRate(n, "EUR", locale, "symbol");
  const after = async (n: number) => {
    await drawer
      .getByText(t("Left after saving") + " · " + money(n), { exact: true })
      .waitFor();
    assert.equal(await drawer.locator(".remainder-note").count(), 0);
  };
  const credit = i.issued!.number;
  const match = async () => {
    await action(credit, "Match invoice");
    await drawer
      .getByLabel(t("Issued invoice"))
      .selectOption(i.id);
  };
  const amount = drawer.locator('input[inputmode="decimal"]');
  const savePayment = async () => {
    await drawer
      .getByRole("button", { name: t("Match invoice"), exact: true })
      .click();
    await drawer.waitFor({ state: "detached" });
  };
  await match();
  await after(0);
  assert.equal(await drawer.getByLabel(t("Add another invoice")).count(), 0);
  for (const value of ["565.26", "0", ""]) {
    await amount.fill(value);
    const error =
      value === "565.26"
        ? t("{excess} over the available amount. Maximum {maximum}.", {
            excess: money(1),
            maximum: money(56525),
          })
        : t("Enter a positive amount.");
    await drawer.getByText(error, { exact: true }).waitFor();
    assert.equal(await drawer.getByRole("status").count(), 0);
    assert.ok(
      await drawer
        .getByRole("button", { name: t("Match invoice"), exact: true })
        .isDisabled(),
    );
  }
  await amount.fill("238,00");
  await after(32725);
  await savePayment();
  assert.equal((await snapshot()).ledger!.allocations[0].amount, 23800);
  await match();
  await after(0);
  await amount.fill("100");
  await after(22725);
  await button("Cancel").click();
  await page
    .getByText(
      t("If you discard these changes, {amount} will remain available.", {
        amount: money(32725),
      }),
    )
    .waitFor();
  await button("Discard changes").click();
  await drawer.waitFor({ state: "detached" });
  await action(credit, "Unlink invoice");
  await after(56525);
  await button("Reverse payment and linked fee").click();
  await drawer.waitFor({ state: "detached" });
  assert.equal((await snapshot()).ledger!.allocations.length, 0);
  await routeTo("/taxes");
  const period = page.getByLabel(t("VAT period"), { exact: true });
  await period.selectOption("Q2");
  const warning = page.locator("#review a.invoice-check");
  await warning.scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => scrollY);
  await warning.click();
  await page.waitForURL("**/invoices/" + i.id);
  await button("Review matching credit").click();
  assert.equal((await snapshot()).ledger!.matches.length, 0);
  assert.equal(await drawer.getByLabel(t("Issued invoice")).inputValue(), i.id);
  await drawer
    .getByRole("button", { name: t("Match invoice"), exact: true })
    .click();
  await drawer.waitFor({ state: "detached" });
  assert.equal((await snapshot()).ledger!.allocations[0].amount, 56525);
  await page.goBack();
  await period.waitFor();
  assert.equal(await period.inputValue(), "Q2");
  await page.waitForFunction(
    (y) =>
      Math.abs(
        window.scrollY -
          Math.min(y, document.documentElement.scrollHeight - innerHeight),
      ) < 5,
    y,
  );
  assert.equal(await warning.count(), 0);
  await page.goForward();
  await page
    .locator("summary")
    .filter({ hasText: t("More actions") })
    .click();
  await button("Cancel invoice").click();
  await drawer.getByLabel(t("Reason")).fill("Order withdrawn");
  await button("Review document").click();
  await drawer.getByRole("checkbox").check();
  await button("Issue document").click();
  await drawer.waitFor({ state: "detached" });
  const final = await snapshot();
  assert.equal(final.ledger!.adjustments?.length, 1);
  assert.deepEqual(final.invoices, initial.invoices);
  assert.deepEqual(final.entries, initial.entries);
  assert.equal(final.ledger!.allocations[0].amount, 56525);
  await page
    .getByText(t("Review for refund or reassignment"), { exact: false })
    .waitFor();
}
