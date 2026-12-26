/**
 * @file Check the explicit empty-workspace response and local setup prerequisites.
 * Distinguish storing a wrapped device key from a recovery-key-only setup.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { vaultStatusSchema } from "../../src/lib/vault/format";
import {
  generateRecoveryKey,
  importRecoveryKey,
  encryptWorkspace,
} from "../../src/lib/vault/crypto";
import {
  encryptionSetupBlockers,
  createEmptyWorkspace,
} from "../../src/lib/vault/setup";

const complete = {
  snapshotReady: true,
  recoveryKey: "fixture key",
  verifiedKey: "fixture key\n",
  remember: true,
  passphrase: "Fictional local phrase 2026!",
  confirmPassphrase: "Fictional local phrase 2026!",
  acknowledged: true,
};
test("vault status requires an explicit empty workspace or its own valid envelope", async () => {
  const workspaceId = "fixture-workspace";
  const empty = { workspaceId, envelope: null };
  const envelope = await encryptWorkspace(
    await importRecoveryKey(generateRecoveryKey()),
    createEmptyWorkspace(),
    { workspaceId, keyId: crypto.randomUUID(), revision: 1 },
  );
  assert.deepEqual(vaultStatusSchema.parse(empty), empty);
  assert.deepEqual(
    vaultStatusSchema.parse({ workspaceId, envelope }).envelope,
    envelope,
  );
  for (const response of [
    null,
    {},
    { workspaceId },
    { envelope: null },
    { ...empty, workspaceId: " " },
    { ...empty, error: "Unavailable" },
    { workspaceId, envelope: false },
    { workspaceId, envelope: "" },
    { workspaceId, envelope: {} },
    { workspaceId: "other", envelope },
  ])
    assert.equal(vaultStatusSchema.safeParse(response).success, false);
});
test("new account setup starts with a valid empty snapshot and requires key verification", () => {
  const backup = createEmptyWorkspace();
  assert.equal(backup.businessProfile, null);
  for (const collection of [
    backup.clients,
    backup.projects,
    backup.entries,
    backup.invoices,
  ])
    assert.deepEqual(collection, []);
  assert.equal(backup.workspace.name, "My workspace");
  assert.deepEqual(encryptionSetupBlockers(complete), []);
});
test("setup blocks missing keys, mismatched verification, absent data and unacknowledged recovery", () => {
  for (const partial of [
    { snapshotReady: false },
    { recoveryKey: "" },
    { verifiedKey: "" },
    { verifiedKey: "another key" },
    { acknowledged: false },
  ]) {
    assert.ok(encryptionSetupBlockers({ ...complete, ...partial }).length > 0);
  }
  const mismatch = encryptionSetupBlockers({
    ...complete,
    verifiedKey: "another key",
  });
  assert.deepEqual(mismatch, [
    "The recovery keys do not match. Select the key file you just saved.",
  ]);
  assert.equal(mismatch.join(" ").includes(complete.recoveryKey), false);
});
test("setup validates local passphrases only when remembering a device key", () => {
  for (const passphrase of ["", "too short", "a".repeat(1025)]) {
    assert.ok(
      encryptionSetupBlockers({
        ...complete,
        passphrase,
        confirmPassphrase: passphrase,
      }).length > 0,
    );
  }
  assert.ok(
    encryptionSetupBlockers({ ...complete, confirmPassphrase: "different" })
      .length > 0,
  );
  assert.deepEqual(
    encryptionSetupBlockers({
      ...complete,
      remember: false,
      passphrase: "",
      confirmPassphrase: "",
    }),
    [],
  );
});
