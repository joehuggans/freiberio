/**
 * @file Test invoice credits and competing bill suggestions in the bank browser
 * suite. The fixture deliberately mixes single and grouped settlements.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Page } from "playwright-core";
import { translator, type Locale, type Message } from "../../src/lib/i18n";
import { formatRate } from "../../src/lib/billing";
import { newExpense } from "../../src/lib/ledger";
import { receivables } from "../fixtures/receivables";
import { openInvoiceEmail } from "./invoice-email-browser";

/**
 * Create both a uniquely identifiable bill pair and competing equal amounts so a
 * guessed link would be observable.
 */
export function coreWorkspace() {
  const d = receivables(
    [56525, 50000, 10000],
    [56525, -9520, -1500, 71400, -9520, -11900, -44625, -1600],
    [0], // Only this special treatment should produce an unpaid VAT timing link.
  );
  d.businessProfile!.vatFrequency = "QUARTERLY";
  const doc = d.invoices[0].issued!;
  d.bankAccounts![0].name = "Studio EUR";
  for (const row of d.transactions!) row.account = "Studio EUR";
  const [credit, debit] = d.transactions!;
  d.transactions![3].description = "Grouped receipt";
  credit.reference = doc.number;
  credit.counterparty = doc.buyer.name;
  debit.description = "Wolkenpost";
  debit.reference = "WP-4310 WP-4311";
  d.transactions![4].description = "Competing bills";
  d.transactions![5].description = "First return";
  d.transactions![6].description = "Last return";
  d.transactions![7].description = "Rate only";
  d.transactions![7].rate = "1.12";
  d.transactions![4].reference = "Wolkenpost WP-4312 WP-4311 WP-4310";
  d.ledger!.expenses = [7140, 2380, 2380].map((n, k) => ({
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
      await row
        .getByRole("button", { name: label, exact: key !== "Unlink payment" })
        .click();
    }
  };
  const account = initial.bankAccounts![0];
  await button("Import CSV").click();
  const importer = page.locator("dialog.modal-wide");
  const picker = importer.getByRole("combobox", {
    name: t("Bank account"),
    exact: true,
  });
  await picker.selectOption("add");
  await importer.getByLabel(t("Account name")).fill("Studio  EUR");
  await importer.locator('input[type="file"]').setInputFiles({
    name: "example.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Buchungstag;Text;Betrag;Währung;ID\n10.12.2026;Services;-15,00;EUR;2",
    ),
  });
  await importer
    .getByRole("combobox", { name: t("Description"), exact: true })
    .selectOption("1");
  assert.equal(await picker.inputValue(), "add");
  assert.ok(await button("Review transactions").isDisabled());
  await page
    .getByRole("button", {
      name: t("Use {account}", {
        account: "Studio EUR · " + account.id.slice(0, 8) + " · EUR",
      }),
      exact: true,
    })
    .click();
  assert.equal(await picker.inputValue(), account.id);
  await button("Review transactions").click();
  await importer
    .getByText(t("Duplicates skipped · {count}", { count: 1 }))
    .waitFor();
  assert.ok(await button("Import transactions").isDisabled());
  await button("Cancel").click();
  await importer.waitFor({ state: "detached" });
  assert.deepEqual(await snapshot(), initial);
  const reviewBills = () =>
    action("WP-4310 WP-4311", "Link to an existing expense");
  const money = (n: number) => formatRate(n, "EUR", locale, "symbol");
  await action("Competing bills", "Link to an existing expense");
  await drawer
    .getByText(t("Several pairs match. Check both references before saving."))
    .waitFor();
  assert.equal(await button("Review both bills").count(), 2);
  await button("Cancel").click();
  await drawer.waitFor({ state: "detached" });
  await reviewBills();
  await drawer
    .getByText(
      t("These two bills add up to {amount}.", { amount: money(9520) }),
    )
    .waitFor();
  await drawer.getByText(t("Or choose an individual bill")).waitFor();
  assert.equal(
    await drawer
      .getByText(
        t(
          "Several expenses match equally well. Check the reference and select one.",
        ),
      )
      .count(),
    0,
  );
  await button("Review both bills").click();
  await drawer
    .getByText(t("Available before this match") + " · " + money(9520))
    .waitFor();
  await drawer.getByText(t("Left after saving") + " · " + money(0)).waitFor();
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
  const after = async (n: number) => {
    await drawer
      .getByText(t("Left after saving") + " · " + money(n), { exact: true })
      .waitFor();
    assert.equal(await drawer.locator(".remainder-note").count(), 0);
  };
  const unlinkPreview = async (current: number, projected: number) => {
    await drawer
      .getByRole("heading", { name: t("Unlink payment"), exact: true })
      .waitFor();
    await drawer
      .getByText(t("Currently unallocated") + " · " + money(current), {
        exact: true,
      })
      .waitFor();
    await drawer
      .getByText(t("Unallocated after unlinking") + " · " + money(projected), {
        exact: true,
      })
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
      const details = await share.getByText(t("Payment date")).boundingBox();
      const actions = await share.locator(".bank-actions").boundingBox();
      assert.ok(details && actions && details.y + details.height <= actions.y);
      await share
        .getByRole("button", {
          name: t("Unlink payment") + " · " + money(payment.amount),
          exact: true,
        })
        .click();
      assert.equal(
        await drawer.getByLabel(t("Select a payment")).inputValue(),
        payment.paymentId,
      );
      assert.equal(
        await drawer.getByText(t("Fee"), { exact: true }).count(),
        0,
      );
      await unlinkPreview(0, payment.amount);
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
  const precision = t("Enter a euro amount with up to two decimal places");
  const positive = t("Enter a positive amount.");
  const over = t("{excess} over the available amount. Maximum {maximum}.", {
    excess: money(1),
    maximum: money(56525),
  });
  const submit = drawer.getByRole("button", {
    name: t("Match invoice"),
    exact: true,
  });
  for (const [value, error] of [
    ["565.26", over],
    ["0", positive],
    ["", positive],
    ["0.001", precision],
    ["0,001", precision],
  ]) {
    await amount.fill(value);
    await drawer.getByText(error, { exact: true }).waitFor();
    assert.equal(await drawer.getByRole("status").count(), 0);
    assert.ok(await submit.isDisabled());
  }
  for (const value of ["0.01", "0,01"]) {
    await amount.fill(value);
    await after(56524);
    assert.equal(await drawer.getByRole("alert").count(), 0);
    assert.ok(await submit.isEnabled());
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
  await action(credit, "Unlink payment");
  await unlinkPreview(32725, 56525);
  await drawer.getByRole("button", { name: t("Unlink payment") }).click();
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
  for (const [current, projected] of [
    [0, 23800],
    [23800, 56525],
  ]) {
    await action(credit, "Unlink payment");
    await unlinkPreview(current, projected);
    await drawer.getByRole("button", { name: t("Unlink payment") }).click();
    await drawer.waitFor({ state: "detached" });
  }
  await routeTo("/taxes");
  const period = page.getByLabel(t("VAT period"), { exact: true });
  await period.selectOption("Q2");
  const warning = page.locator(".tax-caption a").filter({ hasText: t("View invoices") });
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
  const reason = drawer.getByLabel(t("Reason"));
  const street = drawer.getByLabel(t("Corrected street address"));
  const choice = drawer.getByRole("combobox");
  const keep = async () => {
    await button("Keep editing").click();
    await drawer.waitFor();
  };
  const review = async () => {
    await button("Review document").click();
    await button("Edit details").waitFor();
  };
  const close = () =>
    drawer.getByRole("button", { name: t("Close dialog") }).click();
  const accept = async (label: Message) => {
    assert.ok(await button(label).isDisabled());
    await drawer.getByRole("checkbox").check();
    await button(label).click();
    await drawer.waitFor({ state: "detached" });
    const saved = await snapshot();
    const doc = saved.ledger!.adjustments!.at(-1)!;
    const pdf = saved.invoicePdfs?.find((item) => item.number === doc.number);
    assert.equal(pdf?.invoiceId, doc.originalId);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#adjust-" + doc.id).getByRole("button", {
        name: t("Download PDF") + " · " + doc.number, exact: true,
      }).click(),
    ]);
    const bytes = await readFile(await download.path());
    assert.equal(createHash("sha256").update(bytes).digest("base64url"), pdf!.file.digest);
    const email = await openInvoiceEmail(page, locale, doc.number);
    assert.equal(await email.subject.inputValue(), doc.title + " " + doc.number);
    await email.checkDownload(bytes);
    assert.deepEqual(await snapshot(), saved);
    const text = execFileSync("pdftotext", [await download.path(), "-"], {
      encoding: "utf8",
    }).replace(/\s+/g, " ");
    for (const field of [
      doc.number,
      doc.originalNumber,
      doc.title,
      doc.reason,
      doc.kind === "details" ? doc.address : "-565.25",
    ])
      assert.ok(text.includes(field), field);
  };
  const narrow = page.viewportSize()!.width < 500;
  await button("Correct invoice").click();
  await close();
  await drawer.waitFor({ state: "detached" });
  await button("Correct invoice").click();
  await street.fill("Example Lane 23");
  await reason.fill("Street updated");
  await button("Cancel").click();
  await keep();
  assert.equal(await street.inputValue(), "Example Lane 23");
  await page.keyboard.press("Escape");
  await keep();
  assert.equal(await reason.inputValue(), "Street updated");
  await review();
  await button("Edit details").click();
  await choice.selectOption("replace");
  await drawer.getByRole("checkbox").check();
  await review();
  await button("Reverse and create draft").waitFor();
  await close();
  await keep();
  if (!narrow) {
    await page.mouse.click(10, 100);
    await keep();
  }
  await button("Edit details").click();
  assert.ok(await drawer.getByRole("checkbox").isChecked());
  assert.equal(await reason.inputValue(), "Street updated");
  await choice.selectOption("details");
  assert.equal(await street.inputValue(), "Example Lane 23");
  await review();
  await page.keyboard.press("Escape");
  await button("Discard changes").click();
  await drawer.waitFor({ state: "detached" });
  await button("Correct invoice").click();
  assert.equal(await street.inputValue(), "");
  await street.fill("Example Lane 23");
  await reason.fill("Street updated");
  await review();
  await accept("Issue correction");
  assert.deepEqual((await snapshot()).invoices, initial.invoices);
  assert.equal((await allocations(0))[0].amount, 56525);
  const refundWarning = page.getByText(
    t("Only linked refunds are deducted. Check your bank records before issuing a refund."),
    { exact: true },
  );
  assert.equal(await refundWarning.count(), 0);
  if (narrow) {
    await button("Correct invoice").click();
    await choice.selectOption("replace");
    await drawer.getByRole("checkbox").check();
  } else await button("Cancel invoice").click();
  await reason.fill(narrow ? "Pricing error" : "Order withdrawn");
  await review();
  await accept(narrow ? "Reverse and create draft" : "Issue cancellation");
  const final = await snapshot();
  assert.equal(final.ledger!.adjustments?.length, 2);
  assert.equal(final.invoicePdfs?.length, 2);
  assert.equal(final.invoices.length, initial.invoices.length + Number(narrow));
  if (narrow) {
    const draft = final.invoices.at(-1)!;
    assert.equal(draft.replacementOf, i.id);
    assert.ok(!draft.issued);
    assert.deepEqual(draft.lines[0].sourceEntries, i.lines[0].sourceEntries);
  }
  assert.deepEqual(
    final.invoices.slice(0, initial.invoices.length),
    initial.invoices,
  );
  assert.deepEqual(final.entries, initial.entries);
  assert.equal((await allocations(0))[0].amount, 56525);
  await page
    .getByText(t("Review for refund or reassignment"), { exact: false })
    .waitFor();
  await refundWarning.waitFor();
  await routeTo("/taxes");
  const [address, cancellation] = final.ledger!.adjustments!;
  await page.locator('a[href$="#adjust-' + cancellation.id + '"]').waitFor();
  assert.equal(await page.locator('a[href$="#adjust-' + address.id + '"]').count(), 0);

  await routeTo("/bank");
  await checkRefunds(page, locale, i.id, () => action(credit, "Unlink payment"));
  const matched = await snapshot();
  assert.equal(matched.ledger!.classifications.filter((entry) => entry.refundInvoiceId === i.id).length, 2);
  assert.deepEqual(matched.ledger!.conversions, final.ledger!.conversions);
  await routeTo("/backups");
  const [backup] = await Promise.all([
    page.waitForEvent("download"),
    button("Download encrypted backup").click(),
  ]);
  const path = await backup.path();
  assert.ok(!(await readFile(path)).includes("Example Lane 23"));
  await page.locator(".backup-section summary").last().click();
  await page
    .locator('.workspace-backups input[type="file"]')
    .setInputFiles(path);
  await page.locator(".backup-preview").waitFor();
  await page.getByText(t("Original invoice PDFs"), { exact: true }).waitFor();
  await page
    .getByLabel(t("I have saved the fresh backup of my current workspace."))
    .check();
  await page
    .getByLabel(
      t("Replace all current business data with the selected backup."),
    )
    .check();
  await button("Restore and replace workspace").click();
  await page.waitForURL(new URL("/", page.url()).href);
  const restored = await snapshot();
  assert.deepEqual(restored.invoices, final.invoices);
  assert.deepEqual(restored.entries, final.entries);
  assert.deepEqual(restored.ledger!.allocations, final.ledger!.allocations);
  assert.deepEqual(restored.ledger!.adjustments, final.ledger!.adjustments);
  assert.equal(restored.invoicePdfs?.length, 2);
  for (const pdf of final.invoicePdfs) {
    const copy: typeof pdf = restored.invoicePdfs.find((item) => item.number === pdf.number)!;
    assert.equal(copy.file.id, pdf.file.id);
    assert.equal(copy.file.digest, pdf.file.digest);
    assert.notEqual(copy.file.objectId, pdf.file.objectId);
  }
  assert.deepEqual(restored.ledger!.classifications, matched.ledger!.classifications);
}

/** Exercise explicit selection, reclassification, Undo and the fully refunded invoice. */
async function checkRefunds(
  page: Page,
  locale: Locale,
  invoiceId: string,
  openReversal: () => Promise<void>,
) {
  const t = translator(locale);
  const drawer = page.locator("dialog.drawer");
  const row = (description: string) => page.locator('.bank-row[aria-label="' + description + '"]');
  const menu = async (description: string, label: Message) => {
    const bank = row(description);
    await bank.locator(".bank-action-toggle").click();
    await bank.getByRole("menuitem", { name: t(label), exact: true }).click();
  };
  const picker = drawer.getByRole("combobox", { name: t("Cancelled invoice"), exact: true });
  const category = drawer.getByRole("combobox", { name: t("Category"), exact: true });
  async function match(description: string, remaining: number) {
    await menu(description, "Refund");
    assert.equal(await picker.inputValue(), "");
    await picker.selectOption(invoiceId);
    await category.selectOption("other");
    assert.equal(await picker.count(), 0);
    await category.selectOption("refund");
    assert.equal(await picker.inputValue(), invoiceId);
    const preview = drawer.locator(".finance-total").filter({ hasText: t("Credit after refund") });
    await preview.getByText(formatRate(remaining, "EUR", locale, "symbol")).waitFor();
    assert.equal(await drawer.locator('button[value="confirm"]').count(), 0);
    await drawer.locator(".save-review").click();
    await drawer.waitFor({ state: "detached" });
    await row(description).getByText(t("Refund"), { exact: true }).first().waitFor();
  }

  await menu("Rate only", "Refund");
  await drawer.getByText(t("Only EUR debits without fees or currency conversion can be linked to a cancelled invoice.")).waitFor();
  assert.equal(await picker.count(), 0);
  assert.ok(await drawer.locator(".save-review").isEnabled());
  await drawer.getByRole("button", { name: t("Cancel"), exact: true }).click();
  await drawer.waitFor({ state: "detached" });

  await match("First return", 44625);
  await menu("First return", "Clear classification");
  const clear = page.getByRole("dialog", { name: t("Clear classification") });
  await clear.locator(".posting-warning").waitFor();
  await clear.getByRole("button", { name: t("Clear classification"), exact: true }).click();
  await clear.waitFor({ state: "detached" });
  await page.getByRole("button", { name: t("Undo"), exact: true }).click();
  await page.locator(".finance-feedback").waitFor({ state: "hidden" });
  await menu("First return", "Edit classification");
  assert.equal(await picker.inputValue(), invoiceId);
  await drawer.getByRole("button", { name: t("Cancel"), exact: true }).click();
  await drawer.waitFor({ state: "detached" });

  await match("Last return", 0);
  await openReversal();
  await drawer.getByText(t("This payment covers a linked refund. Unlink the refund in Bank before removing the payment.")).waitFor();
  assert.ok(await drawer.getByRole("button", { name: t("Unlink payment"), exact: true }).isDisabled());
  await drawer.getByRole("button", { name: t("Close dialog") }).click();
  await drawer.waitFor({ state: "detached" });

  await row("Last return").locator(".bank-party").click();
  await row("Last return").locator('a[href="/invoices/' + invoiceId + '"]').click();
  const refunds = page.locator(".finance-item").filter({ hasText: t("Linked refunds") });
  await refunds.getByText(t("Remaining credit") + " · " + formatRate(0, "EUR", locale)).waitFor();
  await refunds.getByText("First return", { exact: false }).waitFor();
  await refunds.getByText("Last return", { exact: false }).waitFor();
}
