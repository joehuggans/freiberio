import test from "node:test";
import assert from "node:assert/strict";
import {
  encryptionSetupBlockers,
  createEmptyWorkspace,
} from "../src/lib/vault/setup";

const complete = {
  snapshotReady: true,
  recoveryKey: "fixture key",
  verifiedKey: "fixture key\n",
  remember: true,
  passphrase: "Fictional local phrase 2026!",
  confirmPassphrase: "Fictional local phrase 2026!",
  acknowledged: true,
};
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
