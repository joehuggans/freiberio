/**
 * @file Wire contracts shared by the browser and authenticated vault routes. Only
 * public envelope metadata and encoded ciphertext belong here. The decrypted payload
 * has a separate schema in workspace-backup.ts.
 */

import { z } from "zod";

// 64 MiB plaintext plus base64 encoding, authentication tag and metadata.
export const MAX_VAULT_BYTES = 90 * 1024 * 1024;

const base64 = (length: number) =>
  z
    .string()
    .length(length)
    .regex(/^[A-Za-z0-9_-]+$/);

/**
 * Validate transport shape and limits before storage or decryption. Successful
 * parsing alone establishes neither ownership nor authenticity.
 */
export const envelopeSchema = z.strictObject({
  format: z.literal("freiberio-encrypted-workspace"),
  version: z.literal(1),
  workspaceId: z.string().min(1).max(100),
  keyId: z.uuid(),
  revision: z.number().int().positive().max(2_147_483_647),
  salt: base64(43),
  iv: base64(16),
  ciphertext: z
    .string()
    .min(22)
    .max(MAX_VAULT_BYTES - 1024)
    .regex(/^[A-Za-z0-9_-]+$/),
});

export type VaultEnvelope = z.infer<typeof envelopeSchema>;

/** Only an explicit null from the authenticated status endpoint means setup. */
export const vaultStatusSchema = z
  .strictObject({
    workspaceId: envelopeSchema.shape.workspaceId.regex(/\S/),
    envelope: envelopeSchema.nullable(),
  })
  .refine(
    ({ workspaceId, envelope }) =>
      envelope === null || envelope.workspaceId === workspaceId,
  );
export const lockedMessage = "Unlock your encrypted workspace first.";
export const conflictMessage =
  "Your workspace changed on another device. Reload before trying again.";
export const decryptMessage =
  "Could not unlock this data. Check your recovery key or data unlock passphrase.";
export const saveMessage =
  "Could not confirm the encrypted save. Reload and check your workspace before retrying.";
