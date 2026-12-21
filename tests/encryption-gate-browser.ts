// Host-only, against local DDEV. All vault responses and writes stay in this fixture.
import "dotenv/config";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chromium, type Page } from "playwright-core";
import { translator, type Locale, type Message } from "../src/lib/i18n";
import { envelopeSchema } from "../src/lib/vault/format";
import { createEmptyWorkspace } from "../src/lib/vault/setup";
import {
  encryptWorkspace,
  generateRecoveryKey,
  importRecoveryKey,
} from "../src/lib/vault/crypto";

async function check(page: Page, locale: Locale, workspaceId: string) {
  const t = translator(locale);
  const gate = page.locator(".encryption-gate");
  const button = (label: Message) =>
    page.getByRole("button", { name: t(label), exact: true });
  const setup = gate.getByRole("heading", {
    name: t("Set up workspace encryption"),
  });
  const unlock = gate.getByRole("heading", {
    name: t("Unlock your workspace"),
  });
  const retry = button("Retry");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Catch a flash before hydration or between checks, even on a full reload.
  await page.addInitScript((heading) => {
    new MutationObserver(() => {
      if (
        document.querySelector(".encryption-gate h1")?.textContent === heading
      )
        document.documentElement.dataset.setupShown = "yes";
    }).observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, t("Set up workspace encryption"));
  const noSetup = async () => {
    assert.equal(await page.locator("html[data-setup-shown]").count(), 0);
    assert.equal(await button("Generate recovery key").count(), 0);
  };
  const secret = generateRecoveryKey();
  let envelope = await encryptWorkspace(
    await importRecoveryKey(secret),
    createEmptyWorkspace(),
    { workspaceId, keyId: randomUUID(), revision: 1 },
  );
  let mode: "existing" | "offline" | "failed" | "missing" | "new" = "existing";
  const loseSetupReadback = locale === "en";
  let held: Promise<void> | undefined;
  let writes = 0;
  await page.route("**/api/vault", async (route) => {
    assert.equal(route.request().method(), "GET");
    const response = mode;
    await held;
    if (response === "offline") return route.abort("failed");
    if (response === "failed")
      return route.fulfill({
        status: 503,
        json: { workspaceId, envelope: null },
      });
    if (response === "missing") return route.fulfill({ json: { workspaceId } });
    return route.fulfill({
      json: { workspaceId, envelope: response === "new" ? null : envelope },
    });
  });
  await page.route("**/api/vault/setup", async (route) => {
    assert.equal(route.request().method(), "POST");
    const body = route.request().postDataJSON();
    assert.deepEqual(Object.keys(body), ["envelope"]);
    envelope = envelopeSchema.parse(body.envelope);
    assert.equal(envelope.workspaceId, workspaceId);
    assert.equal(envelope.revision, 1);
    writes++;
    // Simulate a lost read after the server already accepted initialization.
    mode = loseSetupReadback ? "failed" : "existing";
    await route.fulfill({ json: { ok: true } });
  });
  async function delayed(action: () => Promise<unknown>) {
    let release!: () => void;
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await Promise.all([page.waitForRequest("**/api/vault"), action()]);
      await gate.getByText(t("Loading workspace…"), { exact: true }).waitFor();
      assert.equal(
        await gate
          .locator("form, input[type=password], textarea, h1, [role=alert]")
          .count(),
        0,
      );
      await noSetup();
    } finally {
      release();
      held = undefined;
    }
  }
  await delayed(() => page.goto("/tracker"));
  await unlock.waitFor();
  await noSetup();
  await gate.getByLabel(t("Recovery key"), { exact: true }).fill(secret);
  await gate
    .getByLabel(t("Remember an encrypted key on this device"))
    .uncheck();
  await button("Unlock workspace").click();
  await button("Lock workspace").waitFor();
  // A full reload must lock the workspace. Repeat from the locked page.
  for (let n = 0; n < 2; n++) {
    await delayed(() => page.reload());
    await unlock.waitFor();
    await noSetup();
  }
  for (const failure of ["offline", "failed", "missing"] as const) {
    mode = failure;
    await delayed(() =>
      failure === "offline" ? page.reload() : retry.click(),
    );
    await gate.getByRole("alert").waitFor();
    assert.equal(
      await gate.getByRole("alert").innerText(),
      t("Could not load your workspace."),
    );
    assert.equal(await gate.locator("form").count(), 0);
    assert.ok(await retry.isEnabled());
    await noSetup();
  }
  mode = "existing";
  await delayed(() => retry.click());
  await unlock.waitFor();
  await noSetup();
  await button("Lost every key? Recover from a backup").click();
  assert.ok(await button("Recover and replace workspace").isDisabled());
  assert.equal(await setup.count(), 0);
  await button("Back to unlock").click();
  await unlock.waitFor();
  assert.equal(writes, 0);

  mode = "new";
  await delayed(() => page.reload());
  await setup.waitFor();
  await button("Generate recovery key").click();
  const generated = await gate
    .getByLabel(t("Your new recovery key"))
    .inputValue();
  await gate
    .getByLabel(t("Remember an encrypted key on this device"))
    .uncheck();
  await gate
    .getByLabel(
      t(
        "I saved my recovery key safely and understand that Freiberio cannot recover it.",
      ),
    )
    .check();
  assert.ok(await button("Enable encryption").isDisabled());
  await gate.getByLabel(t("Verify your saved recovery key")).fill(generated);
  await button("Enable encryption").click();
  if (loseSetupReadback) {
    await gate.getByRole("alert").waitFor();
    assert.equal(await gate.locator("form").count(), 0);
    mode = "existing";
    await retry.click();
  } else {
    await button("Lock workspace").waitFor();
    await delayed(() => page.reload());
    await noSetup();
  }
  await unlock.waitFor();
  await gate.getByLabel(t("Recovery key"), { exact: true }).fill(generated);
  const remember = gate.getByLabel(
    t("Remember an encrypted key on this device"),
  );
  if (await remember.isChecked()) await remember.uncheck();
  await button("Unlock workspace").click();
  await button("Lock workspace").waitFor();
  assert.equal(writes, 1);
  assert.deepEqual(errors, []);
}

async function main() {
  const origin = new URL(process.env.BETTER_AUTH_URL!);
  if (!origin.hostname.endsWith(".ddev.site"))
    throw new Error("Local DDEV only");
  const run = randomUUID();
  const fixture = (operation: string) =>
    execFileSync(
      "ddev",
      ["exec", "npx", "tsx", "tests/passkey-fixture.ts", operation, run],
      {
        encoding: "utf8",
        input: operation === "cleanup" ? "[]" : "",
        timeout: 30_000,
      },
    ).trim();
  const browser = await chromium.launch({
    executablePath: "/usr/bin/brave-browser",
    headless: true,
  });
  try {
    fixture("create");
    const [name, ...parts] = fixture("session-primary").split("=");
    for (const locale of ["en", "de"] as const) {
      const context = await browser.newContext({
        baseURL: origin.origin,
        ignoreHTTPSErrors: true,
        locale,
        colorScheme: locale === "de" ? "dark" : "light",
        viewport:
          locale === "de"
            ? { width: 360, height: 800 }
            : { width: 1280, height: 900 },
      });
      await context.addCookies([
        { name, value: parts.join("="), url: origin.origin },
        { name: "freiberio-language", value: locale, url: origin.origin },
      ]);
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await check(page, locale, "passkey-qa-" + run);
      await context.close();
      console.log("Encryption gate passed", locale);
    }
  } finally {
    await browser.close();
    fixture("cleanup");
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
