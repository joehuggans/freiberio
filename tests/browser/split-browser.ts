/**
 * @file Exercise shared debits and partial payments through the expense and bank
 * drawers. Include a conflicting update while an editor still holds an older
 * revision.
 */

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import type { Page } from "playwright-core";
import { translator, type Locale, type Message } from "../../src/lib/i18n";
import { formatRate } from "../../src/lib/billing";
import { bankBalances, draftOf } from "../../src/lib/ledger";
import { taxOverview } from "../../src/lib/tax-overview";
import { finance } from "../../src/lib/ledger-validation";
import { writeData } from "../../src/lib/vault/data";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";

export async function checkSplits(
  page: Page,
  locale: Locale,
  narrow: boolean,
  snapshot: () => Promise<WorkspaceBackup>,
  routeTo: (path: string) => Promise<void>,
  conflict: (b: WorkspaceBackup) => Promise<void>,
) {
  const t = translator(locale);
  const amount = (n: number) => formatRate(n, "EUR", locale, "symbol");
  const row = page.getByRole("rowgroup", { name: "Wolkenpost", exact: true });
  const dialog = page.locator("dialog").last();
  const button = (name: Message) =>
    dialog.getByRole("button", { name: t(name), exact: true });
  const input = dialog.getByLabel(t("Personal amount"), { exact: true });
  const confirm = (n: number) =>
    dialog.getByRole("button", {
      name: t("Confirm {amount} as personal", { amount: amount(n) }),
      exact: true,
    });
  const close = () => dialog.waitFor({ state: "hidden" });
  const menu = async (name: Message) => {
    await row.locator(".bank-action-toggle").click();
    await row.locator("[role=menuitem]:focus").waitFor();
    await row
      .getByRole("menuitem")
      .filter({ hasText: t(name) })
      .first()
      .click();
  };
  const undo = async () => {
    await page.getByRole("button", { name: t("Undo"), exact: true }).click();
    await page.locator(".finance-feedback").waitFor({ state: "hidden" });
    await close();
  };
  const initial = await snapshot();
  const id = initial.transactions![0].id;
  const bill = initial.ledger!.expenses.find((e) => e.reference === "WP-4310")!;
  assert.equal(bill.documents.length, 1);
  const dir =
    "docs/local/split-review/" + locale + (narrow ? "-mobile" : "-desktop");
  if (!narrow) await page.setViewportSize({ width: 1605, height: 899 });
  await mkdir(dir, { recursive: true });
  const shot = async (name: string) => {
    const frame = await dialog.evaluate((el) => {
      const body = el.querySelector(".drawer-body")!;
      const footer = el.querySelector("footer")!;
      return {
        overflow: body.scrollHeight - body.clientHeight,
        fits:
          el.scrollWidth <= el.clientWidth + 1 &&
          body.scrollWidth <= body.clientWidth + 1 &&
          footer.scrollWidth <= footer.clientWidth + 1 &&
          footer.getBoundingClientRect().bottom <= innerHeight + 1 &&
          el.querySelector("header button")!.getBoundingClientRect().top >= 0,
      };
    });
    assert.ok(frame.fits, name);
    if (!narrow && name === "partial-expense")
      console.log("Partial expense body overflow (px)", frame.overflow);
    await page.screenshot({
      path: dir + "/" + name + ".png",
      animations: "disabled",
    });
  };
  const check = async (
    used: number,
    reasons: string[],
    withdrawn = 0,
    profit = 97570,
  ) => {
    const b = await snapshot();
    const ledger = b.ledger!;
    const report = taxOverview(finance(b), "Q4");
    assert.equal(bankBalances(ledger).get(id), used);
    assert.equal(report.toClassify.some((row) => row.id === id), used < 9520);
    assert.deepEqual(
      report.pending.find((item) => item.id === id)?.reasons ?? [],
      reasons,
    );
    assert.equal(
      report.income.fields.find((f) => f.line === 107)?.amount ?? 0,
      withdrawn,
    );
    assert.equal(report.income.totals?.profit, profit);
    const saved = ledger.expenses.find((e) => e.id === bill.id)!;
    assert.deepEqual(saved.documents, bill.documents);
    assert.ok(saved.confirmed);
    assert.deepEqual(
      draftOf(ledger, saved).payments,
      draftOf(initial.ledger!, bill).payments,
    );
    assert.deepEqual(ledger.documents, initial.ledger!.documents);
    return ledger.revision;
  };
  const review = "Awaiting confirmation";
  const revision = await check(7140, []);
  await menu("Edit expense");
  await button("Done").waitFor();
  await dialog.locator(".expense-payments[open]").waitFor();
  assert.equal(await button("Change payment").count(), 0);
  await dialog
    .locator(".split-balance")
    .getByText(amount(2380), { exact: true })
    .waitFor();
  assert.equal(
    await dialog.locator(".posting-estimate > summary").textContent(),
    t("How this affects your taxes"),
  );
  await shot("partial-expense");
  await button("Done").click();
  await close();
  assert.equal(await check(7140, []), revision);
  const mark = async () => {
    await menu("Mark the remainder as personal");
    await row
      .locator(".bank-status")
      .getByText(t("Business and personal"))
      .waitFor();
    return check(9520, [review]);
  };
  const pending = await mark();
  await menu("Edit split");
  await input.waitFor();
  await dialog.getByText(t("Edit split"), { exact: true }).waitFor();
  await dialog.getByText("WP-4310", { exact: false }).waitFor();
  await dialog
    .locator(".split-personal")
    .getByText(t("Awaiting tax review"))
    .waitFor();
  assert.equal(await dialog.getByRole("combobox").count(), 0);
  await shot("split");
  for (const [text, excess] of [
    ["23.81", 1],
    ["95,20", 7140],
    ["", 0],
    ["0", 0],
    ["3.4.5", 0],
  ] as const) {
    await input.fill(text);
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    if (excess)
      await dialog
        .getByText(
          t("Maximum {maximum}. Reduce by {excess}.", {
            maximum: amount(2380),
            excess: amount(excess),
          }),
        )
        .waitFor();
    assert.equal(
      await dialog
        .locator(
          ".posting-estimate,.split-balance,button[value=confirm]:enabled",
        )
        .count(),
      0,
    );
    assert.ok(await dialog.locator(".save-review").isDisabled());
    for (const key of ["Enter", "Control+Enter", "Meta+Enter"])
      await input.press(key);
    assert.equal(await check(9520, [review]), pending);
    if (excess === 1) await shot("over-limit");
  }
  await input.fill("10");
  await dialog
    .locator(".split-balance")
    .getByText(amount(1380), { exact: true })
    .waitFor();
  await button("Cancel").click();
  await button("Keep editing").click();
  await input.fill("23,80");
  await button("Cancel").click();
  await close();
  assert.equal(await check(9520, [review]), pending);

  await row.getByRole("link", { name: t("Awaiting tax review") }).click();
  await page.waitForURL("**/taxes/review?year=2026#transaction-" + id);
  await input.waitFor();
  assert.equal(await dialog.locator(".posting-estimate").count(), 0);
  assert.equal(await dialog.getByLabel(t("Document reference"), { exact: true }).count(), 0);
  await dialog.getByText(t("Recorded as a private withdrawal. Profit stays the same.")).waitFor();
  await confirm(2380).click();
  await close();
  const confirmed = await check(9520, [], 2380);
  await routeTo("/bank");
  await menu("Edit split");
  await button("Done").waitFor();
  await input.press("Enter");
  await input.press("Control+Enter");
  await button("Done").click();
  await close();
  assert.equal(await check(9520, [], 2380), confirmed);
  await menu("Edit split");
  await button("Edit expense").click();
  await dialog
    .locator(".expense-split .split-personal")
    .getByText(amount(2380))
    .waitFor();
  await dialog.locator(".expense-notes summary").click();
  await dialog.locator(".expense-notes textarea").fill("Filed in December");
  await button("Save changes").click();
  await close();
  await check(9520, [], 2380);
  await menu("Edit expense");
  await button("Reopen for review").click();
  await page
    .getByRole("dialog", { name: t("Reopen for review?") })
    .getByRole("button", { name: t("Reopen for review"), exact: true })
    .click();
  await close();
  const held = taxOverview(finance(await snapshot()), "Q4");
  assert.equal(held.income.totals!.profit, 97570 + 7140);
  assert.equal(held.income.fields.find((f) => f.line === 107)!.amount, 2380);
  assert.deepEqual(held.pending.find((item) => item.id === bill.id)?.reasons, [
    review,
  ]);
  await undo();
  await check(9520, [], 2380);
  await menu("Edit split");
  await button("Reopen for review").click();
  await page
    .getByRole("dialog", { name: t("Reopen for review?") })
    .getByRole("button", { name: t("Reopen for review"), exact: true })
    .click();
  await close();
  await check(9520, [review]);
  await undo();
  await check(9520, [], 2380);

  await menu("Edit split");
  await input.fill("10");
  await dialog.locator(".preview-note.posting-warning").waitFor();
  await shot("reduce");
  await input.press("Control+Enter");
  await button("Add another expense").waitFor();
  await check(8140, [review]);
  await undo();
  await check(9520, [], 2380);
  await menu("Edit split");
  await button("Remove personal allocation").click();
  await button("Remove personal allocation").click();
  await button("Link to an existing expense").waitFor();
  await check(7140, []);
  await undo();
  await check(9520, [], 2380);
  await menu("Remove personal allocation");
  await button("Remove personal allocation").click();
  await button("Link to an existing expense").click();
  await dialog
    .locator(".finance-picker .finance-info")
    .filter({ hasText: "domain-123" })
    .getByRole("button", { name: t("Create payment from transaction") })
    .click();
  await button("Complete tax review").click();
  await close();
  await check(9520, [], 0, 95190);
  await undo();
  await check(7140, []);

  await mark();
  await menu("Edit split");
  await input.fill("10");
  await input.press("Enter");
  await button("Add another expense").click();
  await check(8140, [review]);
  await button("Save for review").click();
  await close();
  await check(9520, [review]);
  await menu("Edit split");
  await input.waitFor();
  assert.equal(
    await dialog.locator(".split-share:not(.split-personal)").count(),
    2,
  );
  await input.fill("10.01");
  await dialog
    .getByText(
      t("Maximum {maximum}. Reduce by {excess}.", {
        maximum: amount(1000),
        excess: amount(1),
      }),
    )
    .waitFor();
  await input.fill("10.00");
  await shot("multiple");
  await confirm(1000).click();
  await close();
  await check(9520, [], 1000);

  // The ledger changes in another tab while this editor still has the old revision.
  await menu("Edit split");
  await input.fill("8");
  const old = await snapshot();
  const c = old.ledger!.classifications.find((c) => c.bankId === id)!;
  await conflict(
    writeData(old, "/api/bank", {
      action: "classify",
      bankId: id,
      entry: { ...c, amount: 900, confirmed: false },
      revision: old.ledger!.revision,
    }).backup,
  );
  await row
    .locator(".bank-status")
    .getByText(t("{amount} left to classify", { amount: amount(100) }))
    .waitFor();
  await input.press("Meta+Enter");
  await dialog
    .getByText(t("This transaction changed. Reopen it and try again."))
    .waitFor();
  assert.equal(await input.inputValue(), "8");
  await check(9420, [review]);
  await page.keyboard.press("Escape");
  await button("Discard changes").click();
  await close();
}
