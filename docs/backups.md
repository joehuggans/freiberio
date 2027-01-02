# Backups and recovery

Open **Backups / Datensicherungen** after unlocking the workspace. Encrypted JSON backup is the primary option. Optional unencrypted JSON exports are still available after a plaintext warning acknowledgement. Both are generated in the browser; the server receives only encrypted data during restoration.

Encrypted backups require the recovery key that was in use when they were created. Keep the key separately and retain it for old backups even after replacing a lost-key workspace. Anyone possessing both can decrypt the file. The data unlock passphrase is not a portable backup password.

An unencrypted export can recover its records even if every encryption key is lost. Anyone with the file can read personal, customer, bank and billing details and all supporting documents. Store it privately, keep independent copies and never attach it to public issues. Default backup/key filenames are ignored by Git; renamed copies are not automatically protected.

## Contents

The payload is the versioned `freiberio-workspace` format. Existing versions `1` and `2` remain readable. Saving numbering settings or issuing an invoice upgrades version `1` to `2` with its sequence settings and any logo. Expense writes require at least version `6`. New CSV imports use version `8`. Opening a pre-release `3` or `4` snapshot converts it in the browser. Raw transaction facts and all unrelated collections survive. The old test category, chart posting and recorded VAT are retained as historical annotations in the encrypted ledger. They have no effect on the new totals. Transactions need fresh review. Existing encrypted snapshots stay unchanged until a successful write.

Version `5` includes the [accounting ledger](accounting.md), statement facts, expense items, classifications, payments, bank allocations, evidence links, assets, confirmations, conversion details and history. Optional conversion review flags and history revision numbers are included in version 5. Older version 5 records without them remain readable. The revised 2026 preview requests fresh confirmation for affected instalments and premises costs. Both backup types include uploaded originals, including any retained after unlinking. Backups retain fee statement acknowledgements and separate year-end decisions for payments and linked conversion fees when present. Older records without these optional decisions remain readable. The app checks linked statement evidence against the restored bank rows and allocations. External references and acknowledgements contain no document bytes. Keep original statements separately. Restoring an older backup replaces transactions along with the rest of the workspace. It includes all saved clients, projects, time entries, business-profile fields and drafts, including archived records, historical invoice snapshots, source links, exact durations, VAT, zero/unset rates and running timers. Credentials, sessions, ownership IDs, device preferences and unsaved forms are excluded. Issued records include the document language, dates, number, parties, payment instructions, generated wording, line items and Billed links. Retain the original PDF downloads separately. Backups preserve the source records for regeneration.

Dated business and tax settings are optional sections of the business profile. Each timeline has one undated starting value followed by strictly increasing effective dates. The flat fields mirror the latest version, which can be scheduled in the future. A tax version can carry `frequencySet` when an earlier edit makes a scheduled choice equal to its predecessor. Keep that boundary so a later edit cannot overwrite the scheduled choice. Use the date-aware profile reader for current values. Restore rejects broken timelines and inconsistent mirrors. Old profiles remain undated until a change is saved. The ledger can include the cash VAT acknowledgement (`cashVatAcknowledged`) and direct income can include a corrected receipt day (`receivedOn`) or EU service completion day (`serviceDate`). Older backups can omit these fields. Restore preserves the saved tax revision and date. A conflicting historical sale needs review before it contributes to the current worksheets. See [tax rule compatibility](accounting.md#tax-rule-revisions). Older app builds with strict schemas may reject a newer export. Restore with a build that supports the saved fields.

Encrypted files use the authenticated envelope described in [encryption architecture](encryption.md). The plaintext limit is 64 MiB, with up to 100,000 rows per top-level collection; base64 ciphertext has a larger limit. Oversized files fail explicitly. Export is independent of tracker pagination and filters. Field names and user-entered content stay unchanged across English/German interfaces.

## Backups with files

[originalFiles](../src/lib/workspace-backup.ts) collects supporting documents and [original invoice PDFs](architecture.md#original-invoice-pdfs), including corrections and cancellations. Even a workspace without a bank ledger can have files. The encrypted snapshot holds their metadata. The plaintext export exposes both the metadata and the files. [Unlocked restore](../src/lib/vault/invoice-pdfs.ts) rejects a removed or changed original by comparing the invoice ID, number, logical file ID, size and digest. A lost-key replacement cannot compare against inaccessible records.

When documents exist, the snapshot and a map of base64url objects are wrapped in a version 1 JSON bundle. The encrypted bundle contains independent ciphertext objects. The optional plaintext bundle includes readable original files. The size limit for the bundle is 240 MiB. The 64 MiB snapshot limit still applies separately. Exports gather the complete inventory, including records outside the current view. An unlocked export checks every original before download. Missing, damaged or extra files block import. A locked download preserves the encrypted inventory for its revision and can only be authenticated later with the key.

Restoration checks all original sizes, types and digests before replacing anything. The browser uploads new encrypted objects under fresh random storage IDs and the destination key, preserving the logical document IDs. The revision-checked save commits those files and archives the previous inventory together. A database-only infrastructure backup is incomplete. Include the private object storage volume in a coordinated restore and keep independent user exports.

## Infrastructure recovery drill

**Planned release check.** A user's portable export and a server recovery exercise cover different failures. Test with disposable accounts and fictional data only.

1. Prepare two isolated accounts, issued and adjusted invoices, a partially paid invoice, confirmed expenses, pending reviews and linked and unlinked receipt originals. Record the expected revisions, invoice sequence, document inventory and worksheet totals in the test environment.
2. Take a coordinated recovery point for MySQL and private object storage. Keep an independent encrypted copy. Rehearse a failed upgrade and a restore to a fresh isolated server with outgoing mail disabled or captured locally.
3. Verify account boundaries, authentication state and revisions before opening the restored workspaces. Check for stale sessions, pending links and missing or extra objects. Never copy real account credentials into a test installation.
4. Sign in with each fictional account, unlock in the browser and verify the saved relationships, original file bytes, invoice numbers, history and tax results. Check that the other account cannot access these records. Repeat with a missing file and a mismatched recovery point. Do not accept an incomplete restoration.
5. Record elapsed recovery time, the latest recoverable change and discrepancies against the agreed limits. Retain only sanitised evidence. A successful export download alone cannot establish recoverability.

## Restore while unlocked

1. Download a fresh encrypted or unencrypted backup of the current workspace and verify that it was saved.
2. Choose the backup to restore. For an encrypted backup from a different key, enter that recovery key before selecting the file. Otherwise the current unlocked key is used.
3. Check the preview and explicitly confirm replacement. The browser validates the complete graph, saved totals and time reservations.
4. The browser encrypts the imported snapshot under the current destination key and saves with a revision check. Changes made elsewhere since the fresh backup block replacement until you download/review again.

An unlocked restore rejects a lower invoice counter and missing or altered issued invoices. Restore replaces rather than merges. Credentials remain unchanged. IDs inside the encrypted snapshot are preserved, including linked source records: separate encrypted workspaces have independent ID namespaces, so there is no database collision across accounts. A running timer resumes from its saved start time; review it immediately after restoring an old backup. Close other editing tabs first.

A failed validation or rejected save preserves the current snapshot. If the response is lost, reload and inspect before retrying: lack of a response does not prove failure. A successful restore reloads the workspace, which requires unlocking again.

## If every key is lost

If you also lost your sign-in passkeys, first regain account access with your account password or verified recovery email and register a replacement passkey. For a sole-owner installation without email delivery, the interactive server password-reset command restores account access. This does not decrypt the old vault; see [account recovery](authentication.md#account-recovery-and-passkey-management).

On the locked screen, open **Trouble unlocking?** and choose **Recover from a backup**. Select a plaintext export, review its record counts, generate and verify a new recovery key, choose device storage/passphrase if wanted, and confirm replacement. Only records in that export return. Without the old key the browser cannot check missing invoices or number reuse. Reconcile retained invoices and correct the next number before issuing again. The original ciphertext cannot be decrypted without the original key; the screen offers an old-ciphertext download in case the key is found later. Freiberio staff cannot recover the missing records.

New accounts can finish mandatory key setup, then import plaintext or encrypted backups while unlocked. Encrypted backups always require their source recovery key.

## Reminder and verification

The header on every unlocked page links to the encrypted download button. It prompts you when this account has no local download history or when the last download started at least 30 days ago. Both encrypted and unencrypted downloads update that browser’s history. Check the saved file yourself. When history is unavailable, the header still links to Backups. Opening the link never starts a download.

New accounts require [workspace initialization](encryption.md#workspace-initialization) before restoration. Old database copies and logs can still contain pre-conversion plaintext.

Format/crypto unit tests cover round trips, complete records, malformed links, wrong keys and tampering. Browser data/transport tests cover invoice rules and ciphertext-only saves. The local encryption integration suite covers mandatory new-account initialization, rejection of repeated setup, isolation, conflicting saves, recovery and closure of old plaintext endpoints. All fixtures are fictional and cleaned up. Independent security review is still required before release.

## Accounts and invoice history

On opening a version 5 ledger the browser upgrades to version 6. Each exact historic label gets a separate account seeded with its first transaction ID. Transaction IDs, original labels and links stay intact. Similar labels need review. New accounts use random IDs and reject names differing only in case or whitespace. Version 6 also supports multiple invoice allocations. Version 7 adds issued adjustment records and replacement references on first correction or cancellation. Restore checks the numbering sequence, original links and retained adjustments. The encrypted envelope stays at version 1. Keep original statements and PDF downloads.

Version 8 includes import profiles and receipts. Both encrypted and plaintext exports retain profile settings, filenames, account references, import totals, transaction IDs and undo status. Keep exports private. Earlier statements have no batch IDs, so the app does not infer a batch from their dates or descriptions. Undo leaves the receipt in the history. To recover removed transactions, reimport the original file or restore a suitable backup.

The optional [refund link](architecture.md#customer-refund-links) uses the existing classification in the encrypted workspace. The current payload version remains 8. Older refunds without a link leave the credit unchanged, even if the reference matches. Restore checks linked invoices, bank rows and dated credit limits. Builds from before refund matching can reject the new field during strict validation. Use a build that supports refund links to open those workspaces and backups.

### Invoice send history

The first [manual send](invoicing-roadmap.md#recording-invoice-delivery) adds an optional `invoiceDeliveries` collection. Existing payload and envelope versions stay unchanged. Older backups open with no recorded sends. Builds predating F2 reject the new collection, so use an F2-capable build for workspaces and backups containing it.

Both exports retain dates and optional recipients, including corrected and cleared values. A plaintext export exposes this history. [Validation](../src/lib/workspace-backup.ts) checks each numbered document and the sequence of edits. An unlocked restore also [protects existing sends](../src/lib/vault/client.ts) against removal or alteration. Lost-key recovery cannot compare the old history. Keep the original PDFs separately.

[Confirmed sends](invoicing-roadmap.md#sending-from-freiberio) add optional `invoiceEmails` entries. Both backup formats preserve the attempt ID, previous attempt, sender, recipient, original digest, timing and outcome, including any accepted message ID. Message wording is transient. A failed resend cannot erase a previous acceptance. A pending attempt may acquire a result on restore. Final results cannot be replaced or removed during unlocked restore.

[Refresh delivery history](invoicing-roadmap.md#email-delivery-events) before exporting to include the latest reports. Both formats preserve synced events, reply requests and dated acknowledgements, including corrections on manual sends. Unlocked restore accepts additional events and appended corrections while rejecting removal or rewriting of recorded evidence. Earlier backups without these optional fields remain readable. Use an F6/F7-capable build for workspaces and backups containing them.

Include `InvoiceMailAttempt` and `InvoiceMailEvent` in coordinated database recovery. Portable backups carry no permission to submit pending mail or access a different installation's event feed. If the original server receipt is unavailable after moving, checking can leave a send unresolved. Verify the provider records independently. Restore never sends an email.
