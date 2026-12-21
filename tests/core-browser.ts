import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { translator, type Locale, type Message } from "../src/lib/i18n";
import { formatRate } from "../src/lib/billing";
import { newExpense } from "../src/lib/ledger";
import { receivables } from "./fixtures/receivables";

export function coreWorkspace() {
  const d = receivables([47500, 50000, 10000], [56525, -9520, -1500, 71400]);
  d.businessProfile!.vatFrequency = "QUARTERLY";
  const doc = d.invoices[0].issued!;
  const [credit, debit] = d.transactions!;
  d.transactions![3].description = "Grouped receipt";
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
    await drawer.getByLabel(t("Issued invoice")).selectOption(i.id);
  };
  const amount = drawer.locator('input[inputmode="decimal"]');
  const savePayment = async () => {
    await drawer
      .getByRole("button", { name: t("Match invoice"), exact: true })
      .click();
    await drawer.waitFor({ state: "detached" });
  };
  const rowFor = (text: string) =>
    page.locator(".bank-row").filter({ hasText: text });
  const allocations = async (row: number) => {
    const ledger = (await snapshot()).ledger!;
    const ids = new Set(
      ledger.matches
        .filter((m) => m.bankId === initial.transactions![row].id)
        .map((m) => m.paymentId),
    );
    return ledger.allocations.filter((a) => ids.has(a.paymentId));
  };
  const checkPayments = async (
    row: number,
    text: string,
    label: string,
    expected: number[],
  ) => {
    const line = rowFor(text);
    await line.getByText(label, { exact: true }).waitFor();
    await line.locator(".bank-party").click();
    const shares = page.locator(".bank-expanded .bank-share");
    const saved = await allocations(row);
    assert.deepEqual(
      saved.map((a) => a.amount),
      expected,
    );
    for (const payment of saved) {
      const share = shares.filter({
        hasText: formatRate(payment.amount, "EUR", locale),
      });
      await share
        .getByRole("button", { name: t("Unlink invoice"), exact: true })
        .click();
      assert.equal(
        await drawer.getByLabel(t("Select a payment")).inputValue(),
        payment.paymentId,
      );
      assert.equal(
        await drawer.getByText(t("Fee"), { exact: true }).count(),
        0,
      );
      await after(payment.amount);
      await drawer
        .getByRole("button", { name: t("Unlink payment"), exact: true })
        .click();
      await drawer.waitFor({ state: "detached" });
      assert.deepEqual(
        await allocations(row),
        saved.filter((a) => a.paymentId !== payment.paymentId),
      );
      await line
        .getByText(
          t("{amount} left to classify", { amount: money(payment.amount) }),
        )
        .waitFor();
      await button("Undo").click();
      await line.getByText(label, { exact: true }).waitFor();
      assert.deepEqual(await allocations(row), saved);
    }
    await line.locator(".bank-party").click();
  };
  await action("Grouped receipt", "Match invoice");
  await drawer
    .getByLabel(t("Issued invoice"))
    .selectOption(initial.invoices[1].id);
  await after(11900);
  await drawer
    .getByLabel(t("Add another invoice"))
    .selectOption(initial.invoices[2].id);
  await after(0);
  await savePayment();
  await checkPayments(
    3,
    "Grouped receipt",
    t("{count} linked invoices", { count: 2 }),
    [59500, 11900],
  );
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
  assert.equal((await allocations(0))[0].amount, 23800);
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
  await button("Unlink payment").click();
  await drawer.waitFor({ state: "detached" });
  assert.equal((await allocations(0)).length, 0);
  await match();
  await amount.fill("238");
  await savePayment();
  await match();
  await after(0);
  await savePayment();
  await checkPayments(
    0,
    credit,
    t("1 invoice · {count} payments", { count: 2 }),
    [23800, 32725],
  );
  for (const n of [23800, 56525]) {
    await action(credit, "Unlink invoice");
    await after(n);
    await button("Unlink payment").click();
    await drawer.waitFor({ state: "detached" });
  }
  await routeTo("/taxes");
  const period = page.getByLabel(t("VAT period"), { exact: true });
  await period.selectOption("Q2");
  const warning = page.locator("#review a.invoice-check");
  await warning.scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => scrollY);
  await warning.click();
  await page.waitForURL("**/invoices/" + i.id);
  await button("Review matching credit").click();
  assert.equal((await allocations(0)).length, 0);
  assert.equal(await drawer.getByLabel(t("Issued invoice")).inputValue(), i.id);
  await drawer
    .getByRole("button", { name: t("Match invoice"), exact: true })
    .click();
  await drawer.waitFor({ state: "detached" });
  assert.equal((await allocations(0))[0].amount, 56525);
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
  assert.equal((await allocations(0))[0].amount, 56525);
  await page
    .getByText(t("Review for refund or reassignment"), { exact: false })
    .waitFor();
}
