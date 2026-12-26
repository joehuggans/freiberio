/**
 * @file Check authenticated round trips, context mismatches and local wrapping of
 * remembered keys. See docs/encryption.md for format dependencies.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  generateRecoveryKey,
  importRecoveryKey,
  encryptWorkspace,
  decryptWorkspace,
  wrapRecoveryKey,
  unwrapRecoveryKey,
} from "../../src/lib/vault/crypto";
import { envelopeSchema } from "../../src/lib/vault/format";
import { exampleBackup } from "../fixtures/workspace-backup";

test("AES-256 vault roundtrip authenticates identity, version, revision and ciphertext", async () => {
  const secret = generateRecoveryKey(),
    key = await importRecoveryKey(secret),
    backup = exampleBackup();
  assert.equal(key.extractable, false);
  const metadata = {
    workspaceId: "test-workspace",
    keyId: crypto.randomUUID(),
    revision: 1,
  };
  const a = await encryptWorkspace(key, backup, metadata),
    b = await encryptWorkspace(key, backup, metadata);
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ciphertext, b.ciphertext);
  assert.deepEqual(await decryptWorkspace(key, a), backup);
  assert.equal(JSON.stringify(a).includes(backup.clients[0].name), false);
  assert.equal(JSON.stringify(a).includes(secret), false);
  for (const changed of [
    { workspaceId: "foreign" },
    { keyId: crypto.randomUUID() },
    { revision: 2 },
    { version: 2 },
    { iv: (a.iv[0] === "A" ? "B" : "A") + a.iv.slice(1) },
    { salt: (a.salt[0] === "A" ? "B" : "A") + a.salt.slice(1) },
    {
      ciphertext: (a.ciphertext[0] === "A" ? "B" : "A") + a.ciphertext.slice(1),
    },
    { ciphertext: a.ciphertext.slice(0, -5) },
  ])
    await assert.rejects(decryptWorkspace(key, { ...a, ...changed }));
  await assert.rejects(
    decryptWorkspace(await importRecoveryKey(generateRecoveryKey()), a),
  );
  assert.equal(envelopeSchema.safeParse({ ...a, secret }).success, false);
  await assert.rejects(importRecoveryKey("not-a-key"));
});
test("remembered keys are passphrase wrapped and bound to this account/device context", async () => {
  const secret = generateRecoveryKey(),
    pass = "A separate local test phrase 2026!",
    context = "owner:workspace:key-id";
  const wrapped = await wrapRecoveryKey(secret, pass, context);
  assert.equal(wrapped.includes(secret), false);
  assert.equal(wrapped.includes(pass), false);
  assert.equal(await unwrapRecoveryKey(wrapped, pass, context), secret);
  await assert.rejects(unwrapRecoveryKey(wrapped, "wrong passphrase", context));
  await assert.rejects(unwrapRecoveryKey(wrapped, pass, "another account"));
  const tampered = JSON.parse(wrapped);
  tampered.iterations = 1;
  await assert.rejects(
    unwrapRecoveryKey(JSON.stringify(tampered), pass, context),
  );
  await assert.rejects(wrapRecoveryKey(secret, "short", context));
});
