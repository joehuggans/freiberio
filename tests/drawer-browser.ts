import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { type Locale, type Message, translator } from "../src/lib/i18n";

// Run with BANK_TEST_DRAWERS=1 node --import tsx tests/bank-browser.ts
export async function checkDrawers(
  page: Page,
  locale: Locale,
  narrow: boolean,
  failSave: () => void,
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
}
