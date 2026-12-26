/**
 * @file Exercise encrypted originals independently of workspace JSON. Bind an object
 * to its context and check incoming formats and size limits. See docs/backups.md.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  generateRecoveryKey,
  importRecoveryKey,
  encode,
  encryptWorkspace,
} from "../../src/lib/vault/crypto";
import {
  inspect,
  openFile,
  sealFile,
  bundle,
  unpack,
} from "../../src/lib/vault/receipts";
import { exampleBackup } from "../fixtures/workspace-backup";
import { emptyLedger } from "../../src/lib/ledger";

const data = new TextEncoder().encode("%PDF-1.6\nFictional attachment\n");

const key = () => importRecoveryKey(generateRecoveryKey());

test("file encryption binds workspace, key, file and plaintext digest", async () => {
  const root = await key(),
    meta = { workspaceId: crypto.randomUUID(), keyId: crypto.randomUUID() },
    objectId = crypto.randomUUID();
  const { body, ...params } = await sealFile(root, meta, objectId, data);
  const file = {
    ...(await inspect("sample.pdf", data)),
    ...params,
    objectId,
    id: crypto.randomUUID(),
  };
  assert.deepEqual(await openFile(root, meta, file, body), data);
  await assert.rejects(openFile(await key(), meta, file, body));
  await assert.rejects(
    openFile(root, { ...meta, workspaceId: crypto.randomUUID() }, file, body),
  );
  await assert.rejects(
    openFile(root, meta, { ...file, objectId: crypto.randomUUID() }, body),
  );
  await assert.rejects(
    openFile(root, meta, { ...file, digest: "x".repeat(43) }, body),
  );
  body[0] ^= 1;
  await assert.rejects(openFile(root, meta, file, body));
});
test("bundles require every referenced file for both plaintext and locked recovery", async () => {
  const root = await key(),
    meta = {
      workspaceId: crypto.randomUUID(),
      keyId: crypto.randomUUID(),
      revision: 1,
    },
    objectId = crypto.randomUUID();
  const { body, ...params } = await sealFile(root, meta, objectId, data);
  const backup = exampleBackup();
  backup.version = 5;
  backup.transactions = [];
  backup.ledger = emptyLedger();
  backup.ledger.documents.push({
    ...(await inspect("sample.pdf", data)),
    ...params,
    objectId,
    id: crypto.randomUUID(),
  });
  const envelope = await encryptWorkspace(root, backup, meta);
  const files = { [objectId]: encode(data) };
  for (const plain of [true, false]) {
    const snapshot = plain ? backup : envelope;
    const wrapper = bundle(
      snapshot,
      plain ? files : { [objectId]: encode(body) },
      plain,
    );
    const result = await unpack(
      JSON.stringify(wrapper),
      plain ? undefined : root,
    );
    assert.deepEqual(result.objects, files);
    await assert.rejects(unpack(JSON.stringify(snapshot), root));
    await assert.rejects(
      unpack(
        JSON.stringify({ ...wrapper, objects: { [objectId]: "AQID" } }),
        root,
      ),
    );
  }
});
test("receipt type, size and XML validation reject unsafe or mislabeled inputs", async () => {
  await assert.rejects(inspect("receipt.jpg", data));
  await assert.rejects(inspect("../receipt.pdf", data));
  await assert.rejects(
    inspect("receipt.pdf", new Uint8Array(10 * 1024 * 1024 + 1)),
  );
  await assert.rejects(
    inspect(
      "receipt.xml",
      new TextEncoder().encode("<!DOCTYPE invoice><invoice/>"),
    ),
  );
  assert.equal(
    (await inspect("receipt.xml", new TextEncoder().encode("<invoice/>"))).type,
    "xml",
  );
});
