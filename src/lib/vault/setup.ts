/**
 * @file Browser-only prerequisites for first use or lost-key replacement. The
 * encryption gate must first establish which operation the server allows. See
 * docs/backups.md.
 */

import type { Message } from "../i18n";
import {
  parseWorkspaceBackup,
  type WorkspaceBackup,
} from "../workspace-backup";

/** New accounts start locally; no plaintext snapshot is fetched from the server. */
export function createEmptyWorkspace(): WorkspaceBackup {
  const now = new Date().toISOString();
  return parseWorkspaceBackup({
    format: "freiberio-workspace",
    version: 1,
    exportedAt: now,
    workspace: { name: "My workspace", createdAt: now },
    businessProfile: null,
    clients: [],
    projects: [],
    entries: [],
    invoices: [],
  });
}

/**
 * Collect unmet setup requirements for the form. Key verification is always required.
 * The device passphrase matters only when remembering the key.
 */
export function encryptionSetupBlockers(state: {
  snapshotReady: boolean;
  recoveryKey: string;
  verifiedKey: string;
  remember: boolean;
  passphrase: string;
  confirmPassphrase: string;
  acknowledged: boolean;
}): Message[] {
  const missing: Message[] = [];
  if (!state.snapshotReady)
    missing.push("Load your workspace or choose a recovery backup first.");
  if (!state.recoveryKey.trim())
    missing.push("Generate and save your recovery key.");
  else if (!state.verifiedKey.trim())
    missing.push(
      "Enter your saved recovery key or select its key file to verify it.",
    );
  else if (state.recoveryKey.trim() !== state.verifiedKey.trim())
    missing.push(
      "The recovery keys do not match. Select the key file you just saved.",
    );
  if (state.remember) {
    if (state.passphrase.length < 16)
      missing.push(
        "Use a data unlock passphrase of at least 16 characters.",
      );
    if (state.passphrase.length > 1024)
      missing.push("Use a data unlock passphrase of at most 1,024 characters.");
    if (state.passphrase !== state.confirmPassphrase)
      missing.push("The data unlock passphrases do not match.");
  }
  if (!state.acknowledged)
    missing.push("Tick the acknowledgement checkbox above to continue.");
  return missing;
}
