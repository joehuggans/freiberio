import test from "node:test";
import assert from "node:assert/strict";
import { accountPath, authLocale, canSendSignInEmail } from "../src/lib/auth-policy";

test("email recovery requires a verified address and new accounts respect registration policy", () => {
  for (const signupAllowed of [true, false]) {
    assert.equal(canSendSignInEmail({ emailVerified: false }, signupAllowed), false);
    assert.equal(canSendSignInEmail({ emailVerified: true }, signupAllowed), true);
  }
  assert.equal(canSendSignInEmail(null, false), false);
  assert.equal(canSendSignInEmail(null, true), true);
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
