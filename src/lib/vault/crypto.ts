/**
 * @file Browser Web Crypto primitives for workspace snapshots, originals and the
 * device’s wrapped recovery key. The account password never enters this module.
 * Format compatibility is covered in docs/encryption.md and
 * tests/unit/vault-crypto.test.ts.
 */

import { z } from "zod";
import {
  MAX_BACKUP_BYTES,
  readWorkspaceBackup,
  type WorkspaceBackup,
} from "../workspace-backup";
import { envelopeSchema, decryptMessage, type VaultEnvelope } from "./format";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * Version 1 accepts this exact cost. Changing the constant also changes which stored
 * copies the reader will accept.
 */
export const WRAP_ITERATIONS = 600_000;

/**
 * Encode bytes in the unpadded base64url form used by envelopes and portable keys.
 */
export function encode(bytes: Uint8Array): string {
  let value = "";
  for (let offset = 0; offset < bytes.length; offset += 8192)
    value += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(value)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/**
 * Accept only canonical base64url. Re-encoding rejects alternate spellings of the
 * same bytes.
 */
export function decode(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error(decryptMessage);
  const bytes = Uint8Array.from(
    atob(value.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
  if (encode(bytes) !== value) throw new Error(decryptMessage);
  return bytes;
}

/**
 * Generate the portable secret shown during setup. Anyone holding this string can
 * import the root key. Keep it out of logs and server requests.
 */
export function generateRecoveryKey() {
  return `freiberio-key-v1:${encode(crypto.getRandomValues(new Uint8Array(32)))}`;
}

function secretBytes(secret: string) {
  const match = /^freiberio-key-v1:([A-Za-z0-9_-]{43})$/.exec(secret.trim());
  if (!match) throw new Error(decryptMessage);
  const bytes = decode(match[1]);
  if (bytes.length !== 32) throw new Error(decryptMessage);
  return bytes;
}

/**
 * Import a versioned recovery string as a non-extractable derivation key. Clearing
 * the temporary byte array does not erase the caller’s string.
 */
export async function importRecoveryKey(secret: string) {
  const bytes = secretBytes(secret);
  try {
    return await crypto.subtle.importKey("raw", bytes, "HKDF", false, [
      "deriveKey",
    ]);
  } finally {
    bytes.fill(0);
  }
}

/**
 * These exact bytes are used as HKDF info and AES-GCM additional data. Changing the
 * field order or encoding breaks existing envelopes. The revision binds this save to
 * its metadata, while refresh checks freshness.
 */
function context(
  envelope: Pick<VaultEnvelope, "workspaceId" | "keyId" | "revision">,
) {
  return encoder.encode(
    JSON.stringify([
      "freiberio-encrypted-workspace",
      1,
      envelope.workspaceId,
      envelope.keyId,
      envelope.revision,
    ]),
  );
}

/**
 * Derive an AES-GCM key for one snapshot or file.
 * @param info - Exact format-specific context bytes, also used to authenticate the
 *   metadata.
 */
export async function dataKey(
  root: CryptoKey,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
) {
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info },
    root,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Serialize and seal the entire backup under a fresh salt and IV.
 * @param metadata - Public workspace ID, key ID and revision to bind to this
 *   ciphertext. The caller chooses the intended revision.
 * @returns A transport envelope. This operation does not save it.
 */
export async function encryptWorkspace(
  root: CryptoKey,
  backup: WorkspaceBackup,
  metadata: Pick<VaultEnvelope, "workspaceId" | "keyId" | "revision">,
): Promise<VaultEnvelope> {
  const plaintext = encoder.encode(JSON.stringify(backup));
  if (plaintext.length > MAX_BACKUP_BYTES)
    throw new Error("This backup exceeds the 64 MB size limit.");
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = context(metadata);
  try {
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData, tagLength: 128 },
      await dataKey(root, salt, additionalData),
      plaintext,
    );
    return {
      format: "freiberio-encrypted-workspace",
      version: 1,
      ...metadata,
      salt: encode(salt),
      iv: encode(iv),
      ciphertext: encode(new Uint8Array(ciphertext)),
    };
  } finally {
    plaintext.fill(0);
  }
}

/**
 * Authenticate the envelope, decode UTF-8 and validate the resulting workspace graph.
 * The caller still checks which workspace and revision it expects.
 * @throws Error with a common message for invalid data, an incompatible backup or a
 * wrong key.
 */
export async function decryptWorkspace(
  root: CryptoKey,
  input: unknown,
): Promise<WorkspaceBackup> {
  try {
    const envelope = envelopeSchema.parse(input);
    const additionalData = context(envelope);
    const plaintext = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: decode(envelope.iv),
          additionalData,
          tagLength: 128,
        },
        await dataKey(root, decode(envelope.salt), additionalData),
        decode(envelope.ciphertext),
      ),
    );
    try {
      // Authentication covers the bytes. A restore or an older app may
      // still have produced a graph this reader cannot safely use.
      return readWorkspaceBackup(decoder.decode(plaintext));
    } finally {
      plaintext.fill(0);
    }
  } catch {
    throw new Error(decryptMessage);
  }
}

const wrappedSchema = z.strictObject({
  version: z.literal(1),
  iterations: z.literal(WRAP_ITERATIONS),
  salt: z.string().length(22),
  iv: z.string().length(16),
  ciphertext: z.string().max(200),
});

/**
 * Derive the local wrapping key from the device passphrase. Workspace data keys
 * derive separately from the recovery key.
 */
async function passphraseKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
) {
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: WRAP_ITERATIONS },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * The passphrase protects a local copy of the recovery key. Rewrapping that copy
 * leaves the workspace and receipt encryption keys unchanged.
 * @param deviceContext - Exact string the gate must supply again to authenticate this
 *   device copy.
 */
export async function wrapRecoveryKey(
  secret: string,
  passphrase: string,
  deviceContext: string,
) {
  if (passphrase.length < 16 || passphrase.length > 1024)
    throw new Error(
      "Use a data unlock passphrase of at least 16 characters.",
    );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = secretBytes(secret);
  try {
    const ciphertext = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: encoder.encode(deviceContext),
        tagLength: 128,
      },
      await passphraseKey(passphrase, salt),
      bytes,
    );
    return JSON.stringify({
      version: 1,
      iterations: WRAP_ITERATIONS,
      salt: encode(salt),
      iv: encode(iv),
      ciphertext: encode(new Uint8Array(ciphertext)),
    });
  } finally {
    bytes.fill(0);
  }
}

/**
 * Recover the portable key string for a matching device context and passphrase. A
 * damaged wrapper and incorrect credentials share one error.
 */
export async function unwrapRecoveryKey(
  value: string,
  passphrase: string,
  deviceContext: string,
) {
  try {
    if (passphrase.length > 1024 || value.length > 1024) throw new Error();
    const wrapped = wrappedSchema.parse(JSON.parse(value));
    const bytes = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: decode(wrapped.iv),
          additionalData: encoder.encode(deviceContext),
          tagLength: 128,
        },
        await passphraseKey(passphrase, decode(wrapped.salt)),
        decode(wrapped.ciphertext),
      ),
    );
    try {
      if (bytes.length !== 32) throw new Error();
      return `freiberio-key-v1:${encode(bytes)}`;
    } finally {
      bytes.fill(0);
    }
  } catch {
    throw new Error(decryptMessage);
  }
}
