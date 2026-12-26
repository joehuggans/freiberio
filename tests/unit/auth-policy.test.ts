/**
 * @file Test mailbox eligibility, registration policy and request language without
 * opening a session or delivering email. See docs/authentication.md.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { confirmedRegistration } from "../../src/lib/registration";
import { accountPath, authLocale, canSendSignInEmail } from "../../src/lib/auth-policy";

test("email recovery requires a verified address and new accounts respect registration policy", () => {
  for (const signupAllowed of [true, false]) {
    for (const confirmed of [true, false]) {
      assert.equal(canSendSignInEmail({ emailVerified: false }, signupAllowed, confirmed), false);
      assert.equal(canSendSignInEmail({ emailVerified: true }, signupAllowed, confirmed), true);
      assert.equal(canSendSignInEmail(null, signupAllowed, confirmed), signupAllowed && confirmed);
    }
  }
});

test("registration requires a named request and an explicit Freiberufler and EÜR confirmation", () => {
  const valid = { freiberuflerEuer: true };
  for (const name of [undefined, null, "", "   ", "a".repeat(121)])
    assert.equal(confirmedRegistration(name, valid), false);
  for (const flag of [false, null, undefined, "true", 1])
    assert.equal(confirmedRegistration("Example", { freiberuflerEuer: flag }), false);
  assert.equal(confirmedRegistration("Example", undefined), false);
  assert.equal(confirmedRegistration("Example", valid), true);
});

test("account onboarding preserves supported destinations and rejects redirect injection", () => {
  assert.equal(accountPath("/invoices/example-123"), "/account?next=%2Finvoices%2Fexample-123");
  assert.equal(accountPath("/account"), "/account");
  for (const path of ["https://evil.example", "//evil.example", "/account?next=//evil.example", ["/tracker"], null])
    assert.equal(accountPath(path), "/account?next=%2F");
});

test("account emails follow the supported language preference", () => {
  assert.equal(authLocale(new Headers({ cookie: "theme=dark; freiberio-language=de", "accept-language": "en" })), "de");
  assert.equal(authLocale(new Headers({ cookie: "freiberio-language=invalid", "accept-language": "de-DE" })), "de");
  assert.equal(authLocale(new Headers({ "accept-language": "en-GB,de;q=0.8" })), "en");
  assert.equal(authLocale(), "en");
});
