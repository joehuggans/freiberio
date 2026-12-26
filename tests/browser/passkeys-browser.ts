/**
 * @file Exercise account access and recovery in local DDEV. Use a throwaway host
 * browser profile with virtual authenticators, fictional accounts and Mailpit only.
 * See docs/authentication.md.
 */

import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { switchLanguage } from "./language-browser";

const run = randomUUID();
const base = new URL(process.env.BETTER_AUTH_URL!);
if (!base.hostname.endsWith(".ddev.site") || new URL(process.env.DATABASE_URL!).hostname !== "db")
  throw new Error("Local DDEV only");
const origin = base.origin;
const mailBase = `${base.protocol}//${base.hostname}:8026`;
const email = `passkey-qa-${run}@example.test`;
const foreignEmail = `passkey-foreign-${run}@example.test`;
const missingEmail = `passkey-missing-${run}@example.test`;
const password = "Fictional-passkey-test-only-2026!";
const challenges = new Set<string>();
const pending: Promise<void>[] = [];

type FixtureState = {verified: boolean; passwordCount: number; passkeys: {id: string; name: string | null}[]; digest: string; sessions: number; resetTokens: number; plainResetTokens: number};

/**
 * Delegate database work to the run-scoped helper. Suppress subprocess diagnostics so
 * a failed session bootstrap cannot print its cookie.
 */
function fixture(operation: string) {
  try {
    return execFileSync("ddev", ["exec", "npx", "tsx", "tests/fixtures/passkey-fixture.ts", operation, run], {
      encoding: "utf8", input: operation === "cleanup" ? JSON.stringify([...challenges]) : "", timeout: 30_000,
    }).trim();
  } catch { throw new Error("Fictional passkey fixture operation failed."); }
}

/**
 * Install the fictional primary or secondary session in the supplied browser context
 * for tests that begin after authentication.
 */
async function bootstrap(context: BrowserContext, foreign = false) {
  const [name, ...value] = fixture(foreign ? "session-foreign" : "session-primary").split("=");
  await context.addCookies([{name, value: value.join("="), url: origin, httpOnly: true, secure: true, sameSite: "Lax"}]);
}

const state = (): FixtureState[] => JSON.parse(fixture("inspect"));

const post = (context: BrowserContext, path: string, data: unknown, requestOrigin = origin) =>
  context.request.post(origin + path, {data, headers: {Origin: requestOrigin}});

function assertDenied(status: number, label: string) {
  assert.ok([400, 401, 403].includes(status), `${label}: expected authentication denial, received ${status}`);
}

async function expectText(page: Page, text: string) {
  try {
    await page.getByText(text, {exact: true}).first().waitFor({timeout: 15_000});
  } catch {
    const alerts = await page.getByRole("alert").allTextContents();
    throw new Error(`Missing expected text: ${text}. Visible alerts: ${alerts.join("; ")}`);
  }
}

function watch(page: Page) {
  page.on("response", response => {
    if (!response.url().includes("/passkey/generate-")) return;
    pending.push((async () => {
      for (const header of await response.headersArray()) {
        if (header.name.toLowerCase() !== "set-cookie" || !header.value.includes("better-auth-passkey=")) continue;
        const value = header.value.split(";")[0].split("=").slice(1).join("=");
        const id = decodeURIComponent(value).split(".")[0];
        if (/^[A-Za-z0-9_-]{20,100}$/.test(id)) challenges.add(id);
      }
    })());
  });
}

async function authenticator(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const {authenticatorId} = await cdp.send("WebAuthn.addVirtualAuthenticator", {options: {
    protocol: "ctap2", transport: "internal", hasResidentKey: true,
    hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
  }});
  return {cdp, authenticatorId};
}

type Assertion = {
  id: string; rawId: string; type: string;
  clientExtensionResults: Record<string, unknown>;
  response: { clientDataJSON: string; authenticatorData: string; signature: string; userHandle?: string };
};

async function assertion(page: Page): Promise<Assertion> {
  // A plain JavaScript expression avoids leaking tsx's function-name helpers
  // into the browser evaluation context.
  return page.evaluate(`(async () => {
    const response = await fetch("/api/auth/passkey/generate-authenticate-options");
    if (!response.ok) throw new Error("Could not generate test challenge");
    const options = await response.json();
    const decode = value => Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
    const encode = value => btoa(String.fromCharCode(...new Uint8Array(value))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    const credential = await navigator.credentials.get({publicKey: {
      ...options, timeout: 5000, challenge: decode(options.challenge),
      allowCredentials: options.allowCredentials?.map(item => ({...item, id: decode(item.id)})),
    }});
    const signed = credential.response;
    return {id: credential.id, rawId: encode(credential.rawId), type: credential.type,
      clientExtensionResults: credential.getClientExtensionResults(), response: {
        clientDataJSON: encode(signed.clientDataJSON), authenticatorData: encode(signed.authenticatorData),
        signature: encode(signed.signature), userHandle: signed.userHandle ? encode(signed.userHandle) : undefined,
      }};
  })()`);
}

async function messages(context: BrowserContext, address: string) {
  assert.ok([email, foreignEmail, missingEmail].includes(address));
  const response = await context.request.get(`${mailBase}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`);
  assert.equal(response.status(), 200, "Mailpit fixture search");
  return (await response.json()).messages as {ID: string; Subject: string}[];
}

async function mailLink(context: BrowserContext, subject: string) {
  const matches = (await messages(context, email)).filter(m => m.Subject === subject);
  assert.ok(matches.length > 0, "Expected fictional account email");
  const response = await context.request.get(`${mailBase}/api/v1/message/${matches[0].ID}`);
  const message = await response.json();
  assert.equal(message.To.length, 1);
  assert.equal(message.To[0].Address, email);
  const link = String(message.Text).match(/https:\/\/[^\s]+/)?.[0];
  assert.ok(link, "Email includes the account link");
  assert.equal(new URL(link).origin, origin);
  return link;
}

async function main() {
  const browser = await chromium.launch({executablePath: process.env.PASSKEY_TEST_BROWSER || "/usr/bin/brave-browser", headless: true});
  const context = await browser.newContext({ignoreHTTPSErrors: true, viewport: {width: 1280, height: 900}});
  const foreign = await browser.newContext({ignoreHTTPSErrors: true});
  const anonymous = await browser.newContext({ignoreHTTPSErrors: true});
  const page = await context.newPage();
  watch(page);
  const device = await authenticator(context, page);
  try {
    fixture("create");
    const original = state();
    assert.equal((await anonymous.request.get(origin + "/api/auth/passkey/generate-register-options")).status(), 401);
    fixture("add-password-canary");
    assert.equal((await post(anonymous, "/api/auth/sign-in/email", {email, password})).status(), 403, "Unverified email cannot use a valid password");
    assert.equal((await post(anonymous, "/api/auth/sign-up/email", {email: missingEmail, name: "Fictional", password})).status(), 403, "Registration remains verification-first");
    assert.equal((await post(anonymous, "/api/auth/set-account-password", {newPassword: password})).status(), 401);
    const unknownReset = await post(anonymous, "/api/auth/request-password-reset", {email: missingEmail});
    const unverifiedReset = await post(anonymous, "/api/auth/request-password-reset", {email});
    assert.equal(unknownReset.status(), 200);
    assert.equal(unverifiedReset.status(), 200);
    assert.equal(await unknownReset.text(), await unverifiedReset.text());
    assert.equal(state()[0].resetTokens, 0, "Unverified account receives no usable password-reset token");
    fixture("remove-password-canary");
    assert.equal((await post(anonymous, "/api/auth/send-verification-email", {email})).status(), 401);
    assert.equal((await post(anonymous, "/api/auth/sign-in/magic-link", {email}, "https://foreign.invalid")).status(), 403);
    let unknown = await post(anonymous, "/api/auth/sign-in/magic-link", {email: missingEmail});
    // Repeated local runs share an IP and the app's real email rate limit.
    // Respect its window instead of disabling the protection for tests.
    if (unknown.status() === 429) {
      console.log("Waiting for the local email rate-limit window before testing recovery.");
      const retryAfter = Number(unknown.headers()["retry-after"] || 60);
      await new Promise(resolve => setTimeout(resolve, (Math.min(60, Math.max(1, retryAfter)) + 1) * 1000));
      unknown = await post(anonymous, "/api/auth/sign-in/magic-link", {email: missingEmail});
    }
    const unverified = await post(anonymous, "/api/auth/sign-in/magic-link", {email});
    assert.equal(unknown.status(), 200);
    assert.equal(unverified.status(), 200);
    assert.equal(await unknown.text(), await unverified.text());
    assert.equal((await messages(context, missingEmail)).length, 0);
    assert.equal((await messages(context, email)).length, 0);

    await page.goto(origin + "/signin?next=%2Freports");
    for (const [locale, width, height, theme] of [["en", 1280, 900, "light"], ["de", 360, 640, "dark"]] as const) {
      await page.setViewportSize({width, height});
      await page.emulateMedia({colorScheme: theme});
      if (await page.locator("html").getAttribute("lang") !== locale)
        await switchLanguage(page, locale);
      const current = page.locator(`.language-switcher [lang="${locale}"]`);
      assert.equal(await current.innerText(), locale === "de" ? "Deutsch" : "English");
      assert.equal(await current.locator('svg[aria-hidden="true"]').count(), 1);
      const language = page.getByRole("combobox", { name: locale === "de" ? "Sprache" : "Language", exact: true });
      await language.press("ArrowDown");
      const choices = page.getByRole("listbox").getByRole("option");
      await choices.first().waitFor();
      assert.deepEqual(await choices.allTextContents(), ["English", "Deutsch"]);
      assert.equal(await choices.locator('svg[aria-hidden="true"]').count(), 2);
      await language.press("Escape");
      await page.getByRole("listbox").waitFor({ state: "hidden" });
      await expectText(page, locale === "de" ? "Mit Passkey anmelden" : "Sign in with a passkey");
      assert.equal(await page.locator("input[type=password]").count(), 1);
      assert.equal(await page.getByRole("button", {name: /Switch from a password|Vom Passwort umsteigen/}).count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      const button = await page.locator(".auth-passkey-options .auth-submit").boundingBox();
      const note = await page.locator(".auth-passkey-options .field-note").boundingBox();
      assert.ok(button && note && note.y - button.y - button.height >= 15, "Passkey instructions have room below the button");
      if (process.env.PASSKEY_TEST_SCREENSHOTS) {
        mkdirSync(process.env.PASSKEY_TEST_SCREENSHOTS, {recursive: true});
        await page.screenshot({path: join(process.env.PASSKEY_TEST_SCREENSHOTS, `signin-${locale}.png`), fullPage: true});
      }
    }
    await switchLanguage(page, "en");
    await page.setViewportSize({width: 1280, height: 900});
    await page.emulateMedia({colorScheme: "light"});
    await bootstrap(context);
    await page.goto(origin + "/account?next=%2Freports");
    await expectText(page, "Account access");
    assert.equal(await page.locator("input[name=passkeyName]").count(), 0);
    await page.getByRole("button", {name: "Add passkey", exact: true}).click();
    await expectText(page, "Passkey added.");
    assert.equal(state()[0].passwordCount, 0);
    assert.equal(state()[0].passkeys[0].name, null);
    for (const name of ["Test passkey sign-in", "Sign in again", "Sign out"])
      assert.equal(await page.getByRole("button", {name, exact: true}).count(), 0);
    assert.equal(await page.getByRole("link", {name: "Go to your workspace", exact: true}).getAttribute("href"), "/reports");
    assert.equal((await post(context, "/api/auth/passkey/delete-passkey", {id: state()[0].passkeys[0].id})).status(), 403);

    // Real authenticator signatures: bad origins, replay and missing UV fail.
    const signed = await assertion(page);
    const wrongOrigin = structuredClone(signed);
    const clientData = JSON.parse(Buffer.from(wrongOrigin.response.clientDataJSON, "base64url").toString());
    clientData.origin = "https://foreign.invalid";
    wrongOrigin.response.clientDataJSON = Buffer.from(JSON.stringify(clientData)).toString("base64url");
    assertDenied((await post(context, "/api/auth/passkey/verify-authentication", {response: wrongOrigin})).status(), "Wrong origin");
    const correct = await assertion(page);
    assert.equal((await post(context, "/api/auth/passkey/verify-authentication", {response: correct})).status(), 200);
    assertDenied((await post(context, "/api/auth/passkey/verify-authentication", {response: correct})).status(), "Replayed challenge");
    assert.equal(state()[0].passwordCount, 0, "Passkey sign-in does not create password credentials");
    await device.cdp.send("WebAuthn.setResponseOverrideBits", {authenticatorId: device.authenticatorId, isBadUV: true});
    assertDenied((await post(context, "/api/auth/passkey/verify-authentication", {response: await assertion(page)})).status(), "Invalid authenticator response");
    await device.cdp.send("WebAuthn.setResponseOverrideBits", {authenticatorId: device.authenticatorId, isBadUV: false, isBogusSignature: true});
    assertDenied((await post(context, "/api/auth/passkey/verify-authentication", {response: await assertion(page)})).status(), "Invalid authenticator response");
    await device.cdp.send("WebAuthn.setResponseOverrideBits", {authenticatorId: device.authenticatorId, isBogusSignature: false});
    console.log("PASS passkey registration, origin binding, single-use challenge, signature and user-verification checks");

    await switchLanguage(page, "de");
    await page.getByRole("button", {name: "Wiederherstellungs-E-Mail bestätigen", exact: true}).click();
    await expectText(page, "Bestätigungs-E-Mail angefordert. Öffne den Link darin und kehre dann zu dieser Seite zurück.");
    await page.goto(await mailLink(context, "Bestätige deine Freiberio-Wiederherstellungs-E-Mail"));
    await expectText(page, "Kontozugang");
    assert.equal(state()[0].verified, true);
    assert.equal(await page.getByRole("heading", {name: "Wiederherstellungs-E-Mail", exact: true}).count(), 0);
    await switchLanguage(page, "en");
    await expectText(page, "Account access");
    assert.equal(await page.getByRole("heading", {name: "Recovery email", exact: true}).count(), 0);
    await bootstrap(anonymous);
    assert.equal(state()[0].passwordCount, 0);
    assert.equal((await post(context, "/api/auth/set-password", {newPassword: password})).status(), 404);
    assert.equal((await post(anonymous, "/api/auth/sign-in/email", {email, password})).status(), 401);
    assert.equal(state()[0].digest, original[0].digest);
    console.log("PASS verification-first registration, passkey enrollment and bilingual password/passkey layouts");

    const otherPage = await foreign.newPage();
    watch(otherPage);
    await authenticator(foreign, otherPage);
    await bootstrap(foreign, true);
    await otherPage.goto(origin + "/account");
    await otherPage.getByRole("button", {name: "Add passkey", exact: true}).click();
    await expectText(otherPage, "Passkey added.");
    const foreignId = state()[1].passkeys[0].id;
    assert.equal((await post(context, "/api/auth/passkey/delete-passkey", {id: foreignId})).status(), 401);
    fixture("age-sessions");
    assert.equal((await post(context, "/api/auth/passkey/delete-passkey", {id: state()[0].passkeys[0].id})).status(), 401);
    await page.getByRole("link", {name: "Go to your workspace", exact: true}).click();
    await expectText(page, "Unlock your workspace");
    await page.getByRole("button", {name: "Sign out", exact: true}).click();
    await page.waitForURL(/\/signin$/);
    await page.goto(origin + "/signin?next=%2Freports");
    assert.equal(await page.locator("input[type=password]").count(), 1);
    await page.getByRole("button", {name: "Sign in with a passkey", exact: true}).click();
    await page.waitForURL(/\/reports$/);
    await expectText(page, "Unlock your workspace");
    assert.equal(await page.getByLabel("Recovery key", {exact: true}).getAttribute("type"), "password");
    assert.equal(await page.getByLabel("Data unlock passphrase (at least 16 characters)", {exact: true}).count(), 1);
    console.log("PASS passkey sign-in preserves deep links and still requires separate local decryption");

    await page.goto(origin + "/account");
    await page.setViewportSize({width: 360, height: 640});
    await page.emulateMedia({colorScheme: "dark"});
    await switchLanguage(page, "de");
    await expectText(page, "Kontozugang");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(await page.getByRole("link", {name: "Zu deinem Arbeitsbereich", exact: true}).count(), 1);
    for (const name of ["Passkey-Anmeldung testen", "Erneut anmelden", "Abmelden"])
      assert.equal(await page.getByRole("button", {name, exact: true}).count(), 0);
    if (process.env.PASSKEY_TEST_SCREENSHOTS)
      await page.screenshot({path: join(process.env.PASSKEY_TEST_SCREENSHOTS, "account-de.png"), fullPage: true});
    await switchLanguage(page, "en");
    await expectText(page, "Account access");
    await page.setViewportSize({width: 1280, height: 900});
    await page.emulateMedia({colorScheme: "light"});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    if (process.env.PASSKEY_TEST_SCREENSHOTS)
      await page.screenshot({path: join(process.env.PASSKEY_TEST_SCREENSHOTS, "account-en.png"), fullPage: true});

    // A new device with no passkey recovers account access via verified email.
    const recovery = await browser.newContext({ignoreHTTPSErrors: true});
    const recoveryPage = await recovery.newPage();
    watch(recoveryPage);
    await recoveryPage.goto(origin + "/signin");
    await recoveryPage.getByRole("button", {name: "Lost your passkey? Email me a sign-in link", exact: true}).click();
    await recoveryPage.getByLabel("Email address", {exact: true}).fill(email);
    await recoveryPage.getByRole("button", {name: "Send sign-in link", exact: true}).click();
    await expectText(recoveryPage, "If this address is eligible, a sign-in link will arrive shortly. Check your inbox and spam folder.");
    const recoveryLink = await mailLink(recovery, "Your Freiberio sign-in link");
    await recoveryPage.goto(recoveryLink);
    await expectText(recoveryPage, "Account access");
    assert.equal(await (await context.request.get(origin + "/api/auth/get-session")).json(), null);
    assert.equal(await (await anonymous.request.get(origin + "/api/auth/get-session")).json(), null);
    await recoveryPage.goto(origin + "/reports");
    await expectText(recoveryPage, "Unlock your workspace");
    const replay = await anonymous.request.get(recoveryLink, {maxRedirects: 0});
    assert.equal(replay.status(), 302);
    assert.ok(new URL(replay.headers().location, origin).searchParams.has("error"));
    assert.equal(await (await anonymous.request.get(origin + "/api/auth/get-session")).json(), null);
    await recoveryPage.goto(origin + "/account");
    await expectText(recoveryPage, "Passkey");
    recoveryPage.once("dialog", dialog => void dialog.accept());
    await recoveryPage.getByRole("button", {name: "Remove passkey Passkey", exact: true}).click();
    await expectText(recoveryPage, "Passkey removed.");
    assert.equal(state()[0].passkeys.length, 0);
    await authenticator(recovery, recoveryPage);
    await recoveryPage.getByRole("button", {name: "Add passkey", exact: true}).click();
    await expectText(recoveryPage, "Passkey added.");
    assert.equal(state()[0].digest, original[0].digest);
    console.log("PASS verified email recovers account access and replaces lost passkeys without decrypting or changing the vault");

    assert.equal((await post(anonymous, "/api/auth/sign-in/magic-link", {email})).status(), 200);
    const expiring = await mailLink(anonymous, "Your Freiberio sign-in link");
    fixture("expire-links");
    const expired = await anonymous.request.get(expiring, {maxRedirects: 0});
    assert.equal(expired.status(), 302);
    assert.ok(new URL(expired.headers().location, origin).searchParams.has("error"));
    assert.equal(await (await anonymous.request.get(origin + "/api/auth/get-session")).json(), null);
    assert.equal(state()[0].digest, original[0].digest);
    assert.equal(state()[1].digest, original[1].digest);
    console.log("PASS generic email responses, closed signup, expired/replayed links, ownership, freshness and bilingual layouts");

    // Initial password setup requires a fresh verified session and cannot
    // overwrite an existing credential.
    await recoveryPage.goto(origin + "/account");
    await recoveryPage.getByLabel("New account password", {exact: true}).fill(password);
    await recoveryPage.getByLabel("Confirm account password", {exact: true}).fill(password);
    await recoveryPage.getByRole("button", {name: "Set account password", exact: true}).click();
    await expectText(recoveryPage, "Account password saved. Your encrypted workspace is unchanged.");
    assert.equal(state()[0].passwordCount, 1);
    assert.equal((await post(recovery, "/api/auth/set-account-password", {newPassword: password + "2"})).status(), 400);
    assert.equal((await post(foreign, "/api/auth/set-account-password", {newPassword: password}, "https://foreign.invalid")).status(), 403);
    const login = await browser.newContext({ignoreHTTPSErrors: true});
    const loginPage = await login.newPage();
    assert.equal((await post(login, "/api/auth/sign-in/email", {email, password: password + "wrong"})).status(), 401);
    await loginPage.goto(origin + "/signin?next=%2Freports");
    await loginPage.getByLabel("Email address", {exact: true}).fill(email);
    await loginPage.getByLabel("Account password", {exact: true}).fill(password);
    await loginPage.getByRole("button", {name: "Sign in with email and password", exact: true}).click();
    await loginPage.waitForURL(/\/reports$/);
    await expectText(loginPage, "Unlock your workspace");
    const changedPassword = password + "-changed";
    assert.equal((await post(login, "/api/auth/change-password", {currentPassword: "wrong", newPassword: changedPassword})).status(), 400);
    await loginPage.goto(origin + "/account");
    await loginPage.getByLabel("Current account password", {exact: true}).fill(password);
    await loginPage.getByLabel("New account password", {exact: true}).fill(changedPassword);
    await loginPage.getByLabel("Confirm account password", {exact: true}).fill(changedPassword);
    await loginPage.getByRole("button", {name: "Change password", exact: true}).click();
    await expectText(loginPage, "Account password saved. Your encrypted workspace is unchanged.");
    assert.equal(await (await recovery.request.get(origin + "/api/auth/get-session")).json(), null, "Password change revokes other sessions");
    assert.equal((await post(anonymous, "/api/auth/sign-in/email", {email, password})).status(), 401, "Old password fails");
    fixture("age-sessions");
    assert.equal((await post(login, "/api/auth/change-password", {currentPassword: changedPassword, newPassword: password})).status(), 401);
    assert.equal((await post(login, "/api/auth/set-account-password", {newPassword: password})).status(), 403);
    console.log("PASS password setup, email/password sign-in, separate vault unlock, password changes and session revocation");

    // Email reset is independent of the current password and works once. Its
    // token is hashed at rest, carried only in a fragment, and then cleared.
    await anonymous.clearCookies();
    const resetPage = await anonymous.newPage();
    await resetPage.goto(origin + "/signin");
    await resetPage.getByRole("button", {name: "Forgot your account password?", exact: true}).click();
    await resetPage.getByLabel("Email address", {exact: true}).fill(email);
    await resetPage.getByRole("button", {name: "Send password reset link", exact: true}).click();
    await expectText(resetPage, "If this address belongs to a verified account, a password reset link will arrive shortly.");
    const resetLink = await mailLink(anonymous, "Reset your Freiberio account password");
    const resetUrl = new URL(resetLink);
    assert.equal(resetUrl.pathname, "/reset-password");
    assert.equal(resetUrl.search, "");
    const resetToken = new URLSearchParams(resetUrl.hash.slice(1)).get("token")!;
    assert.ok(resetToken);
    assert.equal(state()[0].plainResetTokens, 0);
    assert.equal(state()[0].resetTokens, 1);
    const requests: string[] = [];
    resetPage.on("request", request => requests.push(request.url()));
    await resetPage.goto(resetLink);
    await resetPage.getByLabel("New account password", {exact: true}).waitFor();
    assert.equal(new URL(resetPage.url()).hash, "");
    const resetPassword = password + "-reset";
    await resetPage.getByLabel("New account password", {exact: true}).fill(resetPassword);
    await resetPage.getByLabel("Confirm account password", {exact: true}).fill(resetPassword + "wrong");
    await resetPage.getByRole("button", {name: "Reset account password", exact: true}).click();
    await expectText(resetPage, "Account passwords do not match.");
    await switchLanguage(resetPage, "de");
    assert.equal(await resetPage.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await switchLanguage(resetPage, "en");
    await resetPage.getByLabel("Confirm account password", {exact: true}).fill(resetPassword);
    await resetPage.getByRole("button", {name: "Reset account password", exact: true}).click();
    await expectText(resetPage, "Account password reset. Sign in with your new password, then unlock your workspace.");
    assert.ok(requests.every(url => !url.includes(resetToken)), "Reset token is absent from HTTP request URLs");
    assert.equal(state()[0].sessions, 0);
    assert.equal(state()[0].resetTokens, 0);
    assertDenied((await post(anonymous, "/api/auth/reset-password", {token: resetToken, newPassword: password})).status(), "Reset token replay");
    assert.equal((await post(anonymous, "/api/auth/sign-in/email", {email, password: changedPassword})).status(), 401);
    assert.equal((await post(anonymous, "/api/auth/sign-in/email", {email, password: resetPassword})).status(), 200);
    await resetPage.goto(origin + "/reports");
    await expectText(resetPage, "Unlock your workspace");
    assert.equal((await post(anonymous, "/api/auth/request-password-reset", {email})).status(), 200);
    const expiredReset = new URL(await mailLink(anonymous, "Reset your Freiberio account password"));
    fixture("expire-password-resets");
    assertDenied((await post(anonymous, "/api/auth/reset-password", {token: new URLSearchParams(expiredReset.hash.slice(1)).get("token"), newPassword: password})).status(), "Expired reset token");
    assert.equal(state()[0].digest, original[0].digest);
    assert.equal(state()[1].digest, original[1].digest);
    assert.equal(state()[0].passkeys.length, 1);
    console.log("PASS one-use hashed password reset, expiry, hidden URL token, revoked sessions and unchanged encrypted data/passkeys");
    await login.close();

  } finally {
    try {
      await Promise.all(pending);
      for (const address of [email, foreignEmail, missingEmail]) {
        const ids = (await messages(context, address)).map(message => message.ID);
        if (ids.length) {
          const response = await context.request.delete(`${mailBase}/api/v1/messages`, {data: {IDs: ids}});
          assert.equal(response.status(), 200, "Remove only fictional test email");
        }
      }
    } finally {
      try { fixture("cleanup"); }
      finally { await browser.close(); }
    }
  }
}

main().catch(error => {
  // Test-only login tokens must not leak through navigation/timeout diagnostics.
  console.error(String(error instanceof Error ? error.stack : error).replace(/([?&#]token=)[^&\s]+/g, "$1[redacted]"));
  process.exitCode = 1;
});
