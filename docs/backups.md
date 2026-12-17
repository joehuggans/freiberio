# Backups and recovery

Open **Backups / Datensicherungen** after unlocking the workspace. Encrypted JSON backup is the primary option. Optional unencrypted JSON exports are still available after a plaintext warning acknowledgement. Both are generated in the browser; the server receives only encrypted data during restoration.

Encrypted backups require the recovery key that was in use when they were created. Keep the key separately and retain it for old backups even after replacing a lost-key workspace. Anyone possessing both can decrypt the file. The data unlock passphrase is not a portable backup password.

An unencrypted export can recover its records even if every encryption key is lost. Anyone with the file can read personal, customer, bank and billing details. Store it privately, keep independent copies and never attach it to public issues. Default backup/key filenames are ignored by Git; renamed copies are not automatically protected.

## Contents

The payload is the versioned `freiberio-workspace` format. Existing version `1` data remains readable. Saving numbering settings or issuing an invoice switches the payload to version `2` with its sequence settings and any logo. It includes all saved clients, projects, time entries, business-profile fields and drafts, including archived records, historical invoice snapshots, source links, exact durations, VAT, zero/unset rates and running timers. Credentials, sessions, ownership IDs, device preferences and unsaved forms are excluded. Issued records include the document language, dates, number, parties, payment instructions, generated wording, line items and Billed links. Retain the original PDF downloads separately. Backups preserve the source records for regeneration.

Encrypted files use the authenticated envelope described in [encryption architecture](encryption.md). The plaintext limit is 64 MiB, with up to 100,000 rows per top-level collection; base64 ciphertext has a larger limit. Oversized files fail explicitly. Export is independent of tracker pagination and filters. Field names and user-entered content stay unchanged across English/German interfaces.

## Restore while unlocked

1. Download a fresh encrypted or unencrypted backup of the current workspace and verify that it was saved.
2. Choose the backup to restore. For an encrypted backup from a different key, enter that recovery key before selecting the file. Otherwise the current unlocked key is used.
3. Check the preview and explicitly confirm replacement. The browser validates the complete graph, saved totals and time reservations.
4. The browser encrypts the imported snapshot under the current destination key and saves with a revision check. Changes made elsewhere since the fresh backup block replacement until you download/review again.

An unlocked restore rejects a lower invoice counter and missing or altered issued invoices. Restore replaces rather than merges. Credentials remain unchanged. IDs inside the encrypted snapshot are preserved, including linked source records: separate encrypted workspaces have independent ID namespaces, so there is no database collision across accounts. A running timer resumes from its saved start time; review it immediately after restoring an old backup. Close other editing tabs first.

A failed validation or rejected save preserves the current snapshot. If the response is lost, reload and inspect before retrying: lack of a response does not prove failure. A successful restore reloads the workspace, which requires unlocking again.

## If every key is lost

If you also lost your sign-in passkeys, first regain account access with your account password or verified recovery email and register a replacement passkey. For a sole-owner installation without email delivery, the interactive server password-reset command restores account access. This does not decrypt the old vault; see [account recovery](authentication.md#account-recovery-and-passkey-management).

On the locked screen, choose **Lost every key? Recover from a backup**. Select a plaintext export, review its record counts, generate and verify a new recovery key, choose device storage/passphrase if wanted, and confirm replacement. Only records in that export return. Without the old key the browser cannot check missing invoices or number reuse. Reconcile retained invoices and correct the next number before issuing again. The original ciphertext cannot be decrypted without the original key; the screen offers an old-ciphertext download in case the key is found later. Freiberio staff cannot recover the missing records.

New accounts can finish mandatory key setup, then import plaintext or encrypted backups while unlocked. Encrypted backups always require their source recovery key.

## Reminder and verification

Home reminds you when this account/browser has no download history or when its last download began at least 30 days ago. History records download initiation, not successful saving. No automatic plaintext downloads, email jobs or background backups are created. Browser storage may be unavailable or cleared.

The initial owner’s conversion is complete, and the temporary pre-encryption backup/conversion flow has been removed. [Database verification](encryption.md#completed-conversion-and-database-verification) confirmed zero remaining legacy business rows before removing the obsolete tables. Normal key setup remains mandatory for new accounts; backup restoration and lost-key recovery are unchanged. Old database copies and logs can still contain pre-conversion plaintext.

Format/crypto unit tests cover round trips, complete records, malformed links, wrong keys and tampering. Browser data/transport tests cover invoice rules and ciphertext-only saves. The local encryption integration suite covers mandatory new-account initialization, rejection of repeated setup, isolation, conflicting saves, recovery and closure of old plaintext endpoints. All fixtures are fictional and cleaned up. Independent security review is still required before release.
