/**
 * @file Check relay configuration, emergency disablement and recipient restrictions
 * on the standalone delivery test. See docs/smtp.md.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { createSmtpTransport, smtpConfig } from "../../src/lib/smtp";
import { validMailLimits } from "../../src/lib/auth-mail-limits";

const ses = {
  MAIL_FROM: "Freiberio <accounts@example.test>",
  SMTP_HOST: "email-smtp.eu-north-1.amazonaws.com",
  SMTP_USER: "fictional-user",
  SMTP_PASSWORD: "fictional-password",
};

test("the emergency switch disables transport setup, including manual sends", () => {
  for (const SMTP_ENABLED of ["false", "0", "yes", ""]) {
    assert.equal(smtpConfig({ ...ses, SMTP_ENABLED }), null);
    assert.equal(smtpConfig({ IS_DDEV_PROJECT: "true", SMTP_ENABLED }), null);
  }
  assert.ok(smtpConfig({ ...ses, SMTP_ENABLED: "true" }));
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/check-smtp.ts", "--send", "--lang=de"], {
    env: { ...process.env, ...ses, SMTP_HOST: "127.0.0.1", SMTP_ENABLED: "false", SMTP_TEST_TO: "example@example.test" },
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SMTP ist deaktiviert/);
  assert.doesNotMatch(result.stdout + result.stderr, /fictional-|example\.test/);
});

test("mail limits default safely and invalid settings fail closed", () => {
  const env = { BETTER_AUTH_SECRET: "a".repeat(32) };
  assert.equal(validMailLimits({}), false);
  assert.ok(validMailLimits(env));
  for (const name of ["SMTP_RECIPIENT_COOLDOWN_SECONDS", "SMTP_RECIPIENT_HOURLY_LIMIT",
    "SMTP_HOURLY_LIMIT", "SMTP_DAILY_LIMIT"]) {
    for (const value of ["", "0", "-1", "3.5", "1e2", "Infinity", "99999999999999999999"])
      assert.equal(validMailLimits({ ...env, [name]: value }), false);
    assert.ok(validMailLimits({ ...env, [name]: "2" }));
  }
  assert.equal(validMailLimits({ ...env, SMTP_RECIPIENT_COOLDOWN_SECONDS: "86401" }), false);
});

test("DDEV only uses Mailpit, even with SES settings and a custom hostname", () => {
  const config = smtpConfig({
    ...ses, IS_DDEV_PROJECT: "true", BETTER_AUTH_URL: "https://custom.example.test",
    SMTP_PORT: "465", SMTP_SECURE: "true",
  });
  assert.deepEqual(config, {
    local: true, host: "127.0.0.1", port: 1025, secure: false,
    from: "Freiberio <noreply@freiberio.ddev.site>",
  });
});

test("SES uses authenticated STARTTLS by default and supports implicit TLS", () => {
  for (const secure of [false, true]) {
    const config = smtpConfig(secure ? { ...ses, SMTP_SECURE: "true" } : ses);
    assert.ok(config && !config.local);
    assert.equal(config.from, ses.MAIL_FROM);
    const transport = createSmtpTransport(config);
    const options = transport.options;
    assert.equal(options.host, ses.SMTP_HOST);
    assert.equal(options.port, secure ? 465 : 587);
    assert.equal(options.secure, secure);
    assert.equal(options.requireTLS, !secure);
    assert.deepEqual(options.auth, { user: ses.SMTP_USER, pass: ses.SMTP_PASSWORD });
    assert.equal(options.disableFileAccess, true);
    assert.equal(options.disableUrlAccess, true);
    transport.close();
  }
});

test("invalid SMTP settings cannot enable email recovery", () => {
  assert.equal(smtpConfig({}), null);
  for (const overrides of [
    { MAIL_FROM: "" }, { MAIL_FROM: "bad" }, { MAIL_FROM: "a@example.test, b@example.test" },
    { MAIL_FROM: "a@example.test\r\nBcc: b@example.test" },
    { SMTP_HOST: " " }, { SMTP_HOST: "smtp://example.test" },
    { SMTP_USER: "" }, { SMTP_PASSWORD: "" }, { SMTP_PASSWORD: " " }, { SMTP_USER: "", SMTP_PASSWORD: "" },
    { SMTP_PORT: "0" }, { SMTP_PORT: "65536" }, { SMTP_PORT: "5e2" },
    { SMTP_SECURE: "yes" }, { SMTP_PORT: "465" }, { SMTP_SECURE: "true", SMTP_PORT: "587" },
  ]) assert.equal(smtpConfig({ ...ses, ...overrides }), null);
});

test("SES Mail Manager requires its own login and uses STARTTLS", () => {
  const host = "example.auth.mail-manager-smtp.amazonaws.com";
  assert.equal(smtpConfig({ SMTP_HOST: host, MAIL_FROM: ses.MAIL_FROM }), null);
  const config = smtpConfig({ ...ses, SMTP_HOST: host });
  assert.ok(config);
  const transport = createSmtpTransport(config);
  assert.equal(transport.options.host, host);
  assert.equal(transport.options.requireTLS, true);
  assert.equal(transport.options.forceAuth, true);
  assert.equal(transport.options.port, 587);
  transport.close();
});

test("Mail Manager rejects implicit TLS and unsupported ports before enabling recovery", () => {
  const config = { ...ses, SMTP_HOST: "example.auth.mail-manager-smtp.amazonaws.com" };
  assert.equal(smtpConfig({ ...config, SMTP_SECURE: "true" }), null);
  assert.equal(smtpConfig({ ...config, SMTP_PORT: "25", SMTP_SECURE: "true" }), null);
  assert.equal(smtpConfig({ ...config, SMTP_PORT: "2525" }), null);
  assert.equal(smtpConfig({ ...config, SMTP_PORT: "25" })?.secure, false);
});

test("other relays can omit authentication but must use TLS", () => {
  const config = smtpConfig({ SMTP_HOST: "relay.example.test", SMTP_PORT: "2525", MAIL_FROM: "me@example.test" });
  assert.ok(config);
  const transport = createSmtpTransport(config);
  assert.equal(transport.options.port, 2525);
  assert.equal(transport.options.requireTLS, true);
  assert.equal(transport.options.auth, undefined);
  transport.close();
});

test("the external send command refuses multiple recipients without exposing settings", () => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/check-smtp.ts", "--send", "--lang=de"], {
    env: {
      ...process.env, ...ses, IS_DDEV_PROJECT: "false", SMTP_HOST: "127.0.0.1",
      SMTP_SECURE: "false", SMTP_PORT: "587", SMTP_TEST_TO: "a@example.test,b@example.test",
    },
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /eine einzelne Testadresse/);
  assert.doesNotMatch(result.stdout + result.stderr, /fictional-|example\.test/);
});
