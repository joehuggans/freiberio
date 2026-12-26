/**
 * @file Drive the CSV and import profile controls in the bank suite. Include a failed
 * write to check that a retry still uses the reviewed revision.
 */

import type { Page } from "playwright-core";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { translator, type Locale, type Message } from "../../src/lib/i18n";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";

export async function checkImports(
  page: Page,
  locale: Locale,
  secret: string,
  snapshot: () => Promise<WorkspaceBackup>,
  failNextSave: () => void,
) {
  const t = translator(locale);
  const button = (key: Message) =>
    page.getByRole("button", { name: t(key), exact: true });
  const field = (key: Message) =>
    ["Bank account", "Import profile", "Balance currency"].includes(key)
      ? modal.getByRole("combobox", { name: t(key), exact: true })
      : page.getByLabel(t(key), { exact: true });
  const modal = page.locator("dialog.modal-wide");
  const closed = () => modal.waitFor({ state: "detached" });
  const checkLayout = async () => {
    assert.ok(
      await modal.evaluate((el) =>
        [el, el.querySelector(".import-body")!, document.documentElement].every(
          (n) => n.scrollWidth <= n.clientWidth + 1,
        ),
      ),
    );
    if (process.env.BANK_TEST_IMPORT_SCREEN)
      await page.screenshot({
        path:
          process.env.BANK_TEST_IMPORT_SCREEN +
          "-" +
          locale +
          "-" +
          page.viewportSize()!.width +
          ".png",
      });
  };
  async function importAction(key: Message) {
    const more = button("More");
    if (await more.isVisible()) {
      await more.click();
      await page.getByRole("menuitem", { name: t(key), exact: true }).click();
    } else await button(key).click();
  }
  const initial = await snapshot();
  await button("Import CSV").click();
  await field("CSV file").setInputFiles("tests/fixtures/wise-history.csv");
  assert.equal(await field("Bank account").inputValue(), "");
  await field("Bank account").selectOption("add");
  await field("Account name").fill("Studio EUR");
  assert.ok(await button("Import transactions").isDisabled());
  await field("Balance currency").selectOption("EUR");
  await modal.locator(".import-example").waitFor();
  assert.equal(await modal.locator(".bank-preview>div").count(), 1);
  await field("Save as import profile").check();
  await field("Profile name").fill("Monthly");
  await checkLayout();
  assert.deepEqual(await snapshot(), initial);
  // The account, profile and row share one encrypted write. Retrying the
  // open preview must still work against the original ledger revision.
  failNextSave();
  await button("Import transactions").click();
  await modal
    .getByRole("alert")
    .filter({ hasText: t("Unable to save.") })
    .waitFor();
  assert.deepEqual(await snapshot(), initial);
  assert.equal(await field("Profile name").inputValue(), "Monthly");
  assert.equal(await modal.locator(".bank-preview>div").count(), 1);
  await button("Import transactions").click();
  await closed();
  const first = await snapshot();
  assert.equal(first.ledger!.revision, 1);
  assert.equal(first.ledger!.profiles!.length, 1);
  assert.equal(first.transactions!.length, 1);
  assert.deepEqual(
    first.ledger!.imports!.map((batch) => batch.rowIds),
    [[first.transactions![0].id]],
  );
  const p = first.ledger!.profiles![0];
  assert.equal(first.transactions![0].amountMinor, 7761);
  assert.equal(first.bankAccounts?.length, 1);
  assert.equal(p.balance, "EUR");
  await page.reload();
  await field("Recovery key").fill(secret);
  await field("Remember an encrypted key on this device").uncheck();
  await button("Unlock workspace").click();
  await button("Import CSV").click();
  await field("CSV file").setInputFiles("tests/fixtures/wise-balance.csv");
  await modal.locator(".import-summary").waitFor();
  await modal.locator(".import-example").waitFor();
  assert.equal(await field("Import profile").count(), 0);
  const csv = readFileSync("tests/fixtures/wise-history.csv", "utf8")
    .trim()
    .split("\n");
  const reversed = csv
    .concat(
      csv[1].replace("demo-convert", "demo-next").replace("77.61", "92.13"),
    )
    .map((line) => line.split(",").reverse().join(","))
    .join("\n");
  const load = (text: string) =>
    field("CSV file").setInputFiles({
      name: "overlap.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(text),
    });
  await load(reversed);
  await modal
    .getByText(t("Duplicates skipped · {count}", { count: 1 }))
    .waitFor();
  assert.equal(await field("Import profile").inputValue(), p.id);
  assert.equal(await field("Bank account").inputValue(), p.accountId);
  assert.equal(await field("Balance currency").inputValue(), "EUR");
  assert.deepEqual(await snapshot(), first);
  await load(reversed.replace("Finished on", "Settled"));

  await modal.getByRole("alert").waitFor();
  assert.ok(await button("Review transactions").isDisabled());
  await modal
    .getByRole("combobox", { name: t("Booking date"), exact: true })
    .selectOption(
      String(reversed.split("\n")[0].split(",").indexOf("Finished on")),
    );
  await button("Review transactions").click();
  await button("Import transactions").click();
  await closed();
  const after = await snapshot();
  assert.equal(after.ledger!.revision, 2);
  assert.equal(after.transactions?.length, 2);
  assert.deepEqual(after.ledger!.profiles, [p]);
  await importAction("Manage import profiles");
  await button("Rename or edit").click();
  await field("Profile name").fill("Monthly EUR");
  await button("Update profile").click();
  await closed();
  assert.equal((await snapshot()).ledger!.profiles![0].name, "Monthly EUR");
  await importAction("Manage import profiles");
  await button("Delete profile").click();
  await button("Delete profile").click();
  await closed();
  assert.deepEqual((await snapshot()).transactions, after.transactions);
  await importAction("Import history");
  await button("Undo this import").first().click();
  await modal.getByText("demo-next").waitFor();
  assert.equal(await modal.getByText("demo-convert").count(), 0);
  await button("Confirm undo").click();
  await closed();
  const undone = await snapshot();
  assert.equal(undone.ledger!.revision, 5);
  assert.deepEqual(undone.ledger!.profiles, []);
  assert.deepEqual(
    undone.ledger!.history.map(({ action, record }) => [action, record]),
    [["undoImport", after.ledger!.imports![1].id]],
  );
  assert.deepEqual(undone.transactions, first.transactions);
  assert.deepEqual(undone.entries, initial.entries);
  assert.equal(undone.ledger!.imports!.length, 2);
  await button("Import CSV").click();
  await load("Day;Partner text;Paid;Received\n31.03.2026;Sample;3,50;");
  const select = async (key: Message, index: string) =>
    modal
      .getByRole("combobox", { name: t(key), exact: true })
      .selectOption(index);
  await select("Booking date", "0");
  await select("Description", "1");
  await select("Amount columns", "split");
  await select("Credit (money in)", "3");
  await select("Debit (money out)", "2");
  await select("Decimal separator", ",");
  await button("Review transactions").click();
  await field("Save as import profile").check();
  await field("Profile name").fill("Custom");
  await button("Import transactions").click();
  await closed();
  const custom = await snapshot();
  assert.equal(custom.transactions!.at(-1)?.amountMinor, -350);
  await button("Import CSV").click();
  await load("Received;Day;Paid;Partner text\n;31.03.2026;3,50;Sample");
  await modal.getByText(t("All transactions are already imported.")).waitFor();
  assert.equal(
    await field("Import profile").inputValue(),
    custom.ledger!.profiles![0].id,
  );
  await button("Edit mapping").click();
  await select("Date format", "mdy");
  await select("Date format", "dmy");
  await button("Review transactions").click();
  await modal
    .getByRole("checkbox", { name: new RegExp(t("Update profile")) })
    .check();
  await button("Save profile").click();
  await closed();
  assert.deepEqual((await snapshot()).transactions, custom.transactions);
}
