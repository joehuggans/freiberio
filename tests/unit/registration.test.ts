/**
 * @file Protect the link-first registration contract across changes to the
 * declaration requirement. See docs/authentication.md for the server checks.
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Module } from "node:module";
import test from "node:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { magicLink } from "better-auth/plugins";
import { confirmationRequired } from "../../src/lib/registration";

test("only a confirmed, verified registration can create an account across an upgrade", async () => {
  const origin = "https://registration.example.test";
  const email = "registration@example.test";
  const name = "Fictional Example";
  const metadata = { freiberuflerEuer: true };
  const state = {
    user: [] as { id: string; email: string; emailVerified: boolean; name: string }[],
    session: [] as { id: string; userId: string }[],
    verification: [] as { expiresAt: Date }[],
    account: [],
  };
  const mailbox: string[] = [];
  const db = {
    user: {
      count: async () => state.user.length,
      findUnique: async ({ where }: { where: { email: string } }) =>
        state.user.find((user) => user.email === where.email) ?? null,
    },
    session: {
      deleteMany: async ({ where }: { where: { userId: string; id: { not: string } } }) => {
        state.session = state.session.filter((s) => s.userId !== where.userId || s.id === where.id.not);
      },
    },
  };
  // This test runs in its own Node process. Substitute only Prisma and the
  // server mailer before loading the application's actual Better Auth hooks.
  function stub(path: string, exports: object) {
    const id = require.resolve(path);
    require.cache[id] = Object.assign(new Module(id), { loaded: true, exports });
  }
  stub("../../src/lib/db", { db });
  stub("../../src/lib/auth-mail", {
    authMailConfigured: () => true,
    sendAuthEmail: async (_recipient: string, url: string) => { mailbox.push(url); },
  });
  process.env.BETTER_AUTH_URL = origin;
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("hex");
  process.env.ALLOW_SIGNUP = "false";
  const { auth } = require("../../src/lib/auth") as typeof import("../../src/lib/auth");
  const config = {
    baseURL: origin, secret: process.env.BETTER_AUTH_SECRET,
    database: memoryAdapter(state), rateLimit: { enabled: false },
  };
  const current = betterAuth({ ...auth.options, ...config });
  // Simulate links already in flight from the old issuer, with the original
  // token format and storage. Only the current handler ever redeems them.
  const legacy = betterAuth({
    ...config,
    plugins: [magicLink({
      expiresIn: 600, storeToken: "hashed",
      sendMagicLink: ({ url }) => { mailbox.push(url); },
    })],
  });
  const request = (body: object, issuer = current.handler) =>
    issuer(new Request(origin + "/api/auth/sign-in/magic-link", {
      method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
  const redeem = (url: string) => current.handler(new Request(url));
  const linkError = async (url: string) => {
    const response = await redeem(url);
    assert.equal(response.status, 302);
    return new URL(response.headers.get("location")!, origin).searchParams.get("error");
  };
  const noAccount = () => {
    assert.equal(state.user.length, 0);
    assert.equal(state.session.length, 0);
  };
  for (const body of [
    { email, name }, { email, name: "   ", metadata }, { email, name: "x".repeat(121), metadata },
    ...[false, "true", 1, null].map((flag) => ({ email, name, metadata: { freiberuflerEuer: flag } })),
  ]) {
    const response = await request(body);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).message, confirmationRequired);
  }
  assert.equal(state.verification.length, 0);
  assert.equal((await request({ email })).status, 200);
  assert.equal(mailbox.length, 0);
  noAccount();

  await request({ email, name }, legacy.handler);
  const old = mailbox.pop()!;
  const changed = new URL(old);
  changed.searchParams.set("token", "v2." + changed.searchParams.get("token"));
  assert.equal(await linkError(changed.href), "INVALID_TOKEN");
  noAccount();
  assert.equal(await linkError(old), "failed_to_create_user");
  noAccount();

  assert.equal((await request({ email, name, metadata })).status, 200);
  state.verification.at(-1)!.expiresAt = new Date(0);
  assert.equal(await linkError(mailbox.pop()!), "INVALID_TOKEN");
  noAccount();
  await request({ email, name, metadata });
  const signup = mailbox.pop()!;
  await request({ email: "other@example.test", name, metadata });
  const competing = mailbox.pop()!;
  noAccount();
  assert.equal(await linkError(signup), null);
  assert.equal(state.user.length, 1);
  assert.equal(state.user[0].name, name);
  assert.equal(state.user[0].emailVerified, true);
  assert.equal(state.session.length, 1);
  const sessionId = state.session[0].id;
  assert.equal(await linkError(signup), "INVALID_TOKEN");
  await redeem(competing);
  assert.equal(state.user.length, 1);
  assert.equal(state.session.length, 1);
  assert.equal(state.session[0].id, sessionId);

  for (const issuer of [legacy.handler, current.handler]) {
    await request({ email }, issuer);
    const previous = state.session[0].id;
    assert.equal(await linkError(mailbox.pop()!), null);
    assert.equal(state.session.length, 1);
    assert.notEqual(state.session[0].id, previous);
  }
  await request({ email });
  const recovery = mailbox.pop()!;
  state.user = [];
  state.session = [];
  assert.equal(await linkError(recovery), "failed_to_create_user");
  noAccount();
});
