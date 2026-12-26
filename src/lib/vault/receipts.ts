/**
 * @file Manage original documents separately from the encrypted workspace. Logical
 * document IDs survive restore, while storage IDs and ciphertext are replaced. See
 * docs/backups.md and the vault objects route.
 */

import { z } from "zod";
import { dataKey, encode, decode, decryptWorkspace } from "./crypto";
import { envelopeSchema, type VaultEnvelope } from "./format";
import { readWorkspaceBackup, type WorkspaceBackup } from "../workspace-backup";
import { documentSchema, type Receipt } from "../ledger";

type Context = Pick<VaultEnvelope, "workspaceId" | "keyId">;

/**
 * Base64url content keyed by storage object ID. The surrounding bundle determines
 * whether these bytes are encrypted.
 */
export type Objects = Record<string, string>;

const url = "/api/vault/objects";
const unavailable = "Private file storage is unavailable.";
const corrupt = "The backup or attachment is missing or damaged.";
const invalid = "Use a PDF, JPEG, PNG or XML file up to 10 MB.";
export const bundleLimit = 240 * 1024 * 1024;

/**
 * Validate the filename, size and supported signatures and compute the digest used
 * for duplicate detection. XML parsing depends on DOMParser availability. These
 * checks do not guarantee safe content.
 */
export async function inspect(name: string, bytes: Uint8Array<ArrayBuffer>) {
  if (
    !bytes.length ||
    bytes.length > 10485760 ||
    !name.trim() ||
    name.length > 250 ||
    /[\\/\x00-\x1f]/.test(name)
  )
    throw new Error(invalid);
  const ext = name.split(".").at(-1)?.toLowerCase();
  const type = ext === "jpeg" ? "jpg" : ext;
  const starts = (...signature: number[]) =>
    signature.every((v, i) => bytes[i] === v);
  if (type === "xml") {
    const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (
      !/^\s*<[^>]+>/.test(source) ||
      /<!DOCTYPE|<!ENTITY/i.test(source) ||
      (typeof DOMParser !== "undefined" &&
        new DOMParser()
          .parseFromString(source, "application/xml")
          .querySelector("parsererror"))
    )
      throw new Error(invalid);
  } else if (
    type === "pdf"
      ? !starts(37, 80, 68, 70, 45)
      : type === "jpg"
        ? !starts(255, 216, 255)
        : type === "png"
          ? !starts(137, 80, 78, 71, 13, 10, 26, 10)
          : true
  )
    throw new Error(invalid);
  return {
    filename: name,
    type: documentSchema.shape.type.parse(type),
    size: bytes.length,
    digest: encode(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    ),
  };
}

/**
 * An original survives many workspace revisions. Bind it to the object ID instead of
 * the save number so an unrelated edit can reuse its bytes.
 */
function context(meta: Context, id: string) {
  return new TextEncoder().encode(
    JSON.stringify([
      "freiberio-attachment",
      1,
      meta.workspaceId,
      meta.keyId,
      id,
    ]),
  );
}

/**
 * Encrypt one original for a reserved storage ID. The returned salt and IV belong in
 * the private document metadata.
 */
export async function sealFile(
  key: CryptoKey,
  meta: Context,
  id: string,
  bytes: Uint8Array<ArrayBuffer>,
) {
  const salt = crypto.getRandomValues(new Uint8Array(32)),
    iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = context(meta, id);
  const body = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", additionalData, iv },
      await dataKey(key, salt, additionalData),
      bytes,
    ),
  );
  return { iv: encode(iv), salt: encode(salt), body };
}

/**
 * Reject missing or substituted content by checking the original type, size and
 * digest against the document record.
 */
async function verified(file: Receipt, bytes: Uint8Array<ArrayBuffer>) {
  const info = await inspect(file.filename, bytes);
  if (
    info.digest !== file.digest ||
    info.type !== file.type ||
    file.size !== bytes.length
  )
    throw new Error(corrupt);
  return bytes;
}

/**
 * Authenticate the storage object in its workspace context, then check the recovered
 * original against its document record.
 */
export async function openFile(
  key: CryptoKey,
  meta: Context,
  file: Receipt,
  body: Uint8Array<ArrayBuffer>,
) {
  const additionalData = context(meta, file.objectId);
  const bytes = await crypto.subtle.decrypt(
    { name: "AES-GCM", additionalData, iv: decode(file.iv) },
    await dataKey(key, decode(file.salt), additionalData),
    body,
  );
  return verified(file, new Uint8Array(bytes));
}

/**
 * Fetch ciphertext by storage ID. Call openFile before exposing any original to a
 * user.
 */
export async function readObject(id: string, signal?: AbortSignal) {
  const res = await fetch(url + "?id=" + z.uuid().parse(id), {
    cache: "no-store",
    signal,
  });
  if (!res.ok) throw new Error(unavailable);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * Reserve an ID, upload ciphertext and verify a read-back. The returned document
 * remains pending until client.ts commits its object ID with the next snapshot.
 */
export async function upload(
  key: CryptoKey,
  meta: Context,
  filename: string,
  bytes: Uint8Array<ArrayBuffer>,
  signal?: AbortSignal,
) {
  const info = await inspect(filename, bytes);
  const reserve = await fetch(url, {
    method: "POST",
    headers: {
      "x-vault-key": meta.keyId,
      "x-object-size": String(bytes.length + 16),
    },
    signal,
  });
  if (!reserve.ok) throw new Error(unavailable);
  const objectId = z.uuid().parse((await reserve.json()).id);
  const { body, iv, salt } = await sealFile(key, meta, objectId, bytes);
  const saved = await fetch(url + "?id=" + objectId, {
    method: "PUT",
    body,
    headers: { "Content-Type": "application/octet-stream" },
    signal,
  });
  if (!saved.ok) throw new Error(unavailable);
  const file: Receipt = {
    ...info,
    id: crypto.randomUUID(),
    objectId,
    salt,
    iv,
  };
  // Verify the stored bytes while the upload is still pending. The next
  // workspace save can then commit the ID together with its metadata.
  await openFile(key, meta, file, await readObject(objectId, signal));
  return file;
}

/**
 * Read and verify every retained original, including unlinked files.
 * @param plain - Export encoded plaintext when true. Otherwise retain the
 *   authenticated ciphertext.
 */
export async function exportObjects(
  key: CryptoKey,
  meta: Context,
  data: WorkspaceBackup,
  plain: boolean,
  signal?: AbortSignal,
) {
  const objects: Objects = {};
  for (const file of data.ledger?.documents ?? []) {
    const body = await readObject(file.objectId, signal);
    const bytes = await openFile(key, meta, file, body);
    objects[file.objectId] = encode(plain ? bytes : body);
  }
  return objects;
}

/**
 * Package a snapshot with its objects. Preserve the standalone snapshot format when
 * no files are present.
 */
export function bundle<T>(snapshot: T, objects: Objects, plain = false) {
  return Object.keys(objects).length
    ? {
        format: plain ? "freiberio-plain-bundle" : "freiberio-encrypted-bundle",
        version: 1,
        snapshot,
        objects,
      }
    : snapshot;
}

/**
 * Collect a ciphertext-only backup without an unlocked key. Reject inventory from
 * another revision. File authentication must wait until unlock.
 */
export async function lockedBundle(meta: VaultEnvelope) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(unavailable);
  const { ids, revision } = await res.json();
  // Without the key we cannot read the document list in the snapshot.
  // Refuse to pair its ciphertext with inventory from a later save.
  if (revision !== meta.revision) throw new Error(unavailable);
  const objects: Objects = {};
  for (const id of z.array(z.uuid()).parse(ids))
    objects[id] = encode(await readObject(id));
  return bundle(meta, objects);
}

/**
 * Validate a standalone export or a complete bundle in memory. An encrypted export
 * requires the original recovery key.
 * @returns A parsed backup and base64url-encoded plaintext originals for the restore
 * step.
 */
export async function unpack(text: string, key?: CryptoKey) {
  const value = JSON.parse(text);
  const wrapped = [
    "freiberio-plain-bundle",
    "freiberio-encrypted-bundle",
  ].includes(value?.format);
  const snapshot = wrapped ? value.snapshot : value;
  const objects: Objects = wrapped
    ? z.record(z.uuid(), z.string()).parse(value.objects)
    : {};
  const encrypted = snapshot?.format === "freiberio-encrypted-workspace";
  if (
    wrapped &&
    (value.version !== 1 ||
      encrypted !== (value.format === "freiberio-encrypted-bundle"))
  )
    throw new Error(corrupt);
  if (encrypted && !key) throw new Error(corrupt);
  const backup = encrypted
    ? await decryptWorkspace(key!, snapshot)
    : readWorkspaceBackup(JSON.stringify(snapshot));
  const files = backup.ledger?.documents ?? [];
  if (files.length !== Object.keys(objects).length) throw new Error(corrupt);
  for (const file of files) {
    const bytes = decode(objects[file.objectId] ?? "");
    if (encrypted)
      objects[file.objectId] = encode(
        await openFile(key!, envelopeSchema.parse(snapshot), file, bytes),
      );
    else await verified(file, bytes);
  }
  return { backup, objects };
}

/**
 * Re-encrypt originals for the destination workspace and update the candidate
 * document metadata in place. Discard the candidate on failure.
 * @returns Pending storage IDs to commit with the replacement envelope.
 */
export async function restoreObjects(
  backup: WorkspaceBackup,
  objects: Objects,
  key: CryptoKey,
  meta: Context,
  signal?: AbortSignal,
) {
  const ids: string[] = [];
  for (const file of backup.ledger?.documents ?? []) {
    const bytes = await verified(file, decode(objects[file.objectId] ?? ""));
    const restored = await upload(key, meta, file.filename, bytes, signal);
    // Bills refer to the logical document ID. The fresh upload supplies
    // a different storage ID, salt and IV under the destination key.
    Object.assign(file, restored, { id: file.id });
    ids.push(file.objectId);
  }
  return ids;
}
