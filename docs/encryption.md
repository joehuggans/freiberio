# Browser encryption

Freiberio requires encryption setup before opening any workspace view. The design still needs [independent review and recovery testing](development-backlog.md#release-plan). Follow the [development warning](../README.md).

## What the server can see

After setup, clients, projects, time entries, business profiles, bank details entered in profiles, bank transactions, expenses, document metadata, payment and conversion records, assets, draft and issued invoices and [manual send history](backups.md#invoice-send-history) are stored in one authenticated encrypted workspace snapshot. Reports, CSV generation, invoice arithmetic, numbering, PDF generation, validation, linking and backup restoration run in the unlocked browser. No business payloads or report filters are sent to the retired plaintext APIs.

Sign-in is separate: email/password, passkeys or verified-email links authenticate the account; none decrypts the vault. See [account authentication](authentication.md). Account name/email, passkey public credentials and labels, sessions, IP/user-agent metadata, workspace IDs, key IDs, revisions, ciphertext size and save/access times remain server-readable. Account passwords are stored as salted scrypt hashes by Better Auth; they are independent of browser encryption keys and data unlock passphrases. Resetting an account password does not decrypt or rewrite the vault. Invoice IDs may appear in URLs. This design does not anonymize usage.

A compromised website can deliver code that steals keys or data when unlocked. Malicious extensions, an infected device, screenshots and unencrypted exports are also outside this protection. Browser JavaScript cannot promise physical memory erasure. The lock button immediately hides the workspace and starts a fresh status check. An encrypted save already sent may still finish. Keys and decrypted records are discarded on lock, but garbage collection and the operating system control memory reclamation. The server can delete or withhold ciphertext and may replay older data: an unlocked session rejects a lower revision, but a fresh device cannot independently detect server rollback. Keep independent backups.

An [invoice email draft](invoicing-roadmap.md#email-attachments) is a plaintext export. Freiberio's server sees the authenticated read of an encrypted object, including its storage ID, size and timing. Draft preparation sends no recipient address, subject, body or readable PDF to the server or a mail provider. Opening or syncing the file in a mail app can expose all of those to that provider, even before sending. Locking the workspace cannot withdraw a downloaded copy.

### Confirmed invoice email

**2 January 2027 · F5.** The one exception for readable business uploads is [sending a confirmed email](invoicing-roadmap.md#sending-from-freiberio). The unlocked browser verifies the original, then sends one recipient, sender, subject, body, filename and PDF to the [mail route](../src/app/api/invoice-mail/route.ts) after **Send email** or **Send again**. The server processes that request in memory for SMTP. Workspace keys, unlock passphrases, unrelated records and other originals stay in the browser. Review, draft downloads and status checks never upload that content.

The server can associate the encrypted object read with a send attempt. It keeps the [receipt metadata](architecture.md#confirmed-invoice-sends). The server code neither logs the message nor writes a readable copy to the database or private volume. Proxies and monitoring must exclude request bodies, SMTP diagnostics and disk buffering of this route. Review these settings before deployment. The mail service, including local Mailpit, can retain the complete readable message. A lock after handoff cannot recall it.

### Delivery metadata

When enabled, [SES and EventBridge](smtp.md#invoice-delivery-events) process the original provider reports. They can include addresses, headers and diagnostics. Configure the transformer before enabling forwarding. Freiberio receives only a random tag, provider message ID, event type and two timestamps. The server associates that evidence with a workspace and send attempt. It can observe which attempts are checked together. Browser refresh requests carry only workspace and attempt IDs.

The [reply request](invoicing-roadmap.md#acknowledging-receipt) is part of the confirmed message or downloaded draft. Reply dates and corrections stay in the encrypted snapshot. Freiberio never connects to the sender's inbox. Providers and anyone able to read a reply may see its content, including quoted mail. No tracking image or acknowledgement link is added.

## Supporting documents

Receipts and [issued invoice PDFs](architecture.md#original-invoice-pdfs) share one encrypted file store. For storage and downloads, only the unlocked browser handles filenames, content type, SHA-256 digests, expense links and original content. A PDF, JPEG, PNG or XML is checked locally and uploaded only when saving. The browser uses a separate HKDF-derived AES-256-GCM key per object, a fresh 32-byte salt and a 12-byte IV. Derivation and authenticated context include the attachment format version, workspace, key ID and opaque object ID. After upload the browser reads the object back, authenticates it and checks the original digest. Downloads are unencrypted. Locking aborts in-progress file requests and revokes temporary receipt URLs.

The authenticated `/api/vault/objects` endpoint stores ciphertext only. The server sees ownership, opaque IDs, key IDs, ciphertext lengths, state and timing. It reserves a random ID, allows a single bounded upload and returns data only to the same workspace. The client commits pending IDs together with its revision-checked encrypted envelope. A failed save leaves the previous active data intact. New reservations clean up abandoned uploads older than 24 hours in small batches. Unlinking retains the original for history and [backup](backups.md). Replacement archives the prior inventory. Permanent retention, disposal and operational recovery still need a production policy.

The local adapter requires an absolute private `FREIBERIO_OBJECT_DIR` outside the app directory. DDEV mounts a persistent named volume at `/var/lib/freiberio-receipts`. Do not expose it through the web server or use a temporary build directory. Limits are 10 MiB per original and 100 MiB of committed ciphertext or 1,000 objects per workspace. Pending uploads have a separate allowance to permit replacement. Hosted object storage is [planned separately](development-backlog.md#hosted-document-storage). Public exchange rates are fetched as a complete table with no per-expense queries.

## Key and device workflow

After sign-in or a page reload, **Loading workspace…** stays visible while the browser checks `GET /api/vault`. An existing encrypted workspace opens the unlock form. Setup appears only when the server returns a valid workspace ID and an explicit `null` envelope. Failed or invalid responses show an error. Choose **Retry** to check again. A damaged record never counts as an empty workspace.

1. For a new workspace, generate a random recovery key in the browser. Download it and verify it by re-entering it or selecting its saved file. Acknowledgement alone does not satisfy verification.
2. Save the key somewhere safe, separately from encrypted backups. Staff cannot recover it; account sign-in does not decrypt the workspace.
3. By default, remember an encrypted copy of the key on this device. Choose a separate data unlock passphrase of at least 16 characters, preferably several randomly chosen words. Neither passphrase nor raw key is sent to Freiberio. You can instead import the recovery key on every visit.
4. On another device, sign in and import the same recovery key. Choose a data unlock passphrase for that device if desired.
5. The workspace locks on full reload, sign-out, manual lock and after 24 hours without pointer/keyboard interaction. Automatic inactivity and page-close/reload locks affect only that tab; explicit manual lock and sign-out still lock other open tabs. Reloading a workspace with no unsaved form edits does not show a confirmation. Unsaved forms still request the browser’s native confirmation; cancelling preserves the edits and unlocked workspace. Browsers control its wording and may suppress the prompt (for example during mobile app termination). Internal navigation preserves the unlocked session. Save forms before leaving them idle; locking discards unsaved forms. A running timer is a saved start timestamp and continues while locked.

The unlock screen uses a real form with Unlock workspace as its primary submit button and `autocomplete="current-password"` on the remembered-key passphrase field. Enter and standard password-manager form submission are supported; submission reads the current field value, including autofill that did not emit an input event. Automatic submission depends on password-manager settings. Form submission is handled locally and never sends the data unlock passphrase to the server.

The locked screen allows forgetting this device's wrapped key or importing the recovery key to choose a new data unlock passphrase. Clearing browser storage also removes the wrapped key. It does not erase server ciphertext. Recovery-key rotation without replacement is not implemented. If every usable key is lost, the locked screen can replace the workspace from a plaintext backup under a newly generated, verified key. It warns that records absent from that backup are lost and lets you retain the old ciphertext separately.

## Workspace initialization

The temporary plaintext conversion flow and legacy business tables have been removed. See [database setup limitations](development.md#database-setup).

Mandatory setup remains for new accounts. `createEmptyWorkspace()` builds a validated empty snapshot in the browser. The browser generates and verifies the user’s recovery key, validates an encrypt/decrypt roundtrip, then sends only `{ envelope }` to `POST /api/vault/setup`. Authentication, exact origin, strict body validation, workspace binding and initial revision 1 are required. The unique workspace ID makes repeated or competing initialization return 409 without replacing existing ciphertext. `GET /api/vault/setup` is no longer available (405); there is no legacy plaintext read path. Backup import and explicit lost-key replacement remain supported.

Old database pages, binary logs and backups may contain plaintext. Handle their retention and disposal separately.

## Cryptographic format

- Recovery secret: 32 bytes from Web Crypto `getRandomValues`, exported as `freiberio-key-v1:` followed by canonical base64url. Imported as a non-extractable HKDF key.
- Each write: independent random 32-byte HKDF-SHA-256 salt, a derived AES-256 key, a random 12-byte GCM nonce and a 128-bit authentication tag. Format/version, workspace ID, key ID and revision are authenticated additional data and HKDF context. Metadata tampering or the wrong key fails closed.
- Server envelope: strict `freiberio-encrypted-workspace`, version `1`, with the above public metadata, salt, nonce and ciphertext. Unknown fields/versions are rejected. There is no server key escrow or server-side decryption path.
- Remembered device key: AES-256-GCM over the random recovery secret, using a PBKDF2-HMAC-SHA-256 key with 600,000 iterations, random 16-byte salt and random 12-byte nonce. The authenticated context includes account, workspace and key ID. Wrapped data alone is stored in browser localStorage. The passphrase is never stored. This uses native Web Crypto to avoid shipping a separate cryptographic implementation; it is not memory-hard Argon2id. A weak passphrase can be attacked offline if the wrapped key is stolen.

For background on the device passphrase work factor, see [OWASP's password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). Any future sharing or public-key ingestion design needs a separate security review.

## Architecture and limits

[crypto.ts](../src/lib/vault/crypto.ts) implements the versioned cryptographic format. The [vault client](../src/lib/vault/client.ts) keeps the unlocked session in memory and serializes [local requests](architecture.md#local-dispatch-decision). Paths such as `/api/workspace` select browser operations. Only encrypted business payloads and synchronization metadata travel to the vault API. The client installs an edit after the server acknowledges the save and the session check passes.

Locking closes the form and retires the current unlock generation. [Queued operations](codebase-review.md#queued-edits-across-a-lock) check the generation they captured at submission before using a session. Unlocking again with the same key cannot authorise an earlier edit or export. A delayed 401 from a retired session cannot lock the new one. A PUT already sent may still commit. Check the saved record before retrying an interrupted operation.

`GET /api/vault` authenticates and returns only the current account's envelope. `PUT /api/vault` checks authentication, exact origin, bounded streaming body size, strict envelope shape, workspace binding and expected revision. A conditional database update admits only one competing save; conflicts return 409 rather than silently merging or overwriting another device. Normal writes cannot change key ID. Explicit lost-key recovery can replace it after account authentication; as with deletion, someone controlling the account can destroy access but cannot decrypt the prior vault without its key.

The plaintext snapshot limit is 64 MiB with at most 100,000 records in each top-level collection. Encrypted request bodies are bounded to 90 MiB. Each save encrypts the complete workspace snapshot. [Supporting documents](#supporting-documents) are stored separately. Editing requires a successful server save. There is no offline write queue or automatic conflict merge.

Measure this design with the [planned capacity tests](development-backlog.md#release-plan) before deciding whether to split the snapshot. Changes must preserve authenticated data, revision checks, historical readers and [complete recovery](backups.md#infrastructure-recovery-drill).

The old workspace, invoice, profile, dashboard and backup HTTP handlers return 410 after authentication. They cannot bypass setup, recreate plaintext rows, export business data or accept plaintext restores. Invoice existence is checked inside the unlocked browser because the server has no invoice index; supported invoice paths return the gate first, then a local not-found message when appropriate.

## Bank statements and future connections

CSV statement parsing, column mapping, preview, duplicate checks and transaction classification run in the unlocked browser. The encrypted snapshot contains mapped records, import receipts including filenames, and any saved import profiles. Profiles contain column names and settings. The original CSV and unmapped cell values are excluded. Invoice and expense matching, conversion review and form drill-down run locally. Image previews use short-lived local URLs. XML is shown as escaped text. Uploaded evidence PDFs are download-only. The invoice screen previews its own numbered PDF using a temporary local URL.

Unattended bank synchronization is a separate privacy decision. A connector fetching readable bank transactions can see those incoming records even if it immediately encrypts them. The current server cannot decrypt existing invoices or reconcile them while the user is away. An integration must define provider authentication, browser/API constraints, where tokens live, what the connector can see, and whether matching waits for unlock. Do not promise invisible background bank access or weaken workspace encryption silently. The CSV import uses no bank tokens or live connection.
