# How Freiberio fits together

Start with the [reading sessions and worked traces](CODEBASE_READING_GUIDE.md). Use the [module index](#module-index) to find a change, the [business rules](business-rules.md) to check its effect and the [review findings](codebase-review.md) for open questions. The [development guide](development.md) covers setup and routes.

## Execution boundaries

Freiberio is one Next.js App Router application. The server authenticates an account and stores its encrypted workspace. A browser tab with the key interprets the entire business record, including links, tax decisions and document metadata. This split explains why searching Prisma for an invoice or looking for a bank route handler leads nowhere.

```mermaid
flowchart LR
  subgraph Browser
    UI[React forms and views] -->|local requests| Client[Vault client]
    Client -->|read or edit| Data[Snapshot and domain rules]
    Data -->|derived views| UI
    Client <--> Crypto[Web Crypto]
  end
  subgraph Server
    Pages[Pages and Better Auth] --> SQL[(MySQL)]
    Vault[Vault handlers] -->|envelope and inventory| SQL
    Vault -->|encrypted files| Files[(Private directory)]
    Ref[VAT reference handler]
  end
  UI <-->|session and route| Pages
  Client <-->|ciphertext and sync metadata| Vault
  UI -->|whole table| Ref
  Ref --> BMF[Public BMF data]
  Pages --> SMTP[Account mail]
```

| Where to look | Responsibility |
| --- | --- |
| [src/app](../src/app/) | [RootLayout](../src/app/layout.tsx) sets the language and navigation providers. [Home](../src/app/page.tsx) and pages under `src/app/(workspace)/` select sections. The group name is absent from URLs. [Route handlers](../src/app/api/) expose the HTTP surface. |
| [src/components](../src/components/) | [WorkspacePage](../src/components/workspace-page.tsx) checks the server session. [EncryptionGate](../src/components/encryption-gate.tsx) controls access to the browser UI. [WorkspaceApp](../src/components/workspace-app.tsx) loads view data, holds filters and selects screens. Form edits are local React state until submitted. |
| [src/lib/vault](../src/lib/vault/) | `client.ts` owns the unlocked tab and transport, `data.ts` dispatches local commands and reads. `workspace.ts`, `invoices.ts` and `bank.ts` apply business operations. `server.ts` and `object-store.ts` are server-only. |
| [src/lib](../src/lib/) | Shared TypeScript calculations, Zod schemas, snapshot readers and [English/German catalogue](translations.md). Also contains server modules such as `auth.ts`, `workspace.ts` and `db.ts`. Check imports before crossing the client boundary. `@/` resolves to `src/` in [tsconfig.json](../tsconfig.json). |
| [prisma](../prisma/), [scripts](../scripts/), [.ddev](../.ddev/) | Schema, local setup, operational commands and development services. The generated Prisma client is disposable. [Existing databases](development.md#existing-databases) need a separate upgrade plan. |
| [public](../public/), [tests](../tests/), [.github/workflows](../.github/workflows/) | Fonts and icons, [test layers](testing.md#test-folders) and [CI checks](../.github/workflows/checks.yml). [package.json](../package.json) defines the commands and dependencies. |

## Two kinds of access

1. **Account.** [Sign-in](../src/components/sign-in.tsx) and [account management](../src/components/account-access.tsx) use Better Auth via `src/app/api/auth/[...all]/route.ts`. [auth.ts](../src/lib/auth.ts) combines email links, verified-email passwords and WebAuthn passkeys. New users must confirm scope and redeem a mailbox link. The user creation hook rechecks policy. A unique initial owner slot arbitrates competing first registrations when signup is closed. Review the [fresh-session and revocation rules](authentication.md) before touching these paths.
2. **Authorisation.** Page redirects use [safeReturnPath](../src/lib/routes.ts). Each vault handler independently calls [getWorkspace](../src/lib/workspace.ts). It derives the owner from the session and upserts that owner's workspace, even on a read. No user-selected tenant or role list grants access. Mutations check the configured origin. See [server.ts](../src/lib/vault/server.ts) and the [setup handler](../src/app/api/vault/setup/route.ts).
3. **Decryption.** Only a valid status with a null envelope starts setup. The browser generates and verifies the recovery key, round-trips the empty snapshot and posts revision 1 once. An existing workspace requires the key or a remembered key unwrapped with a local passphrase. Account recovery cannot supply either. The explicit lost-key path replaces ciphertext with a newly encrypted plaintext backup. It cannot compare the old invoice history. See [encryption](encryption.md#key-and-device-workflow) and [recovery](backups.md#if-every-key-is-lost).

## What persists

**On the server.** [schema.prisma](../prisma/schema.prisma) defines the relationships. [db.ts](../src/lib/db.ts) uses Prisma's MariaDB adapter with MySQL 8 and UTC timestamps.

| Record | Relationship and contents |
| --- | --- |
| `User` | Owns zero or more `Session`, `Account` and `Passkey` rows. These store login state, provider credentials including password hashes, and public authenticator data. `Verification` and `AuthMailAttempt` are separate verification and mail-limiting tables. |
| `Workspace` | Zero or one per user, keyed by unique owner. Can exist before encryption setup. |
| `EncryptedWorkspace` | Zero or one per workspace. The payload is a serialized envelope. Its revision and key ID also have columns for conditional updates. |
| `VaultObject` | Many per workspace. Tracks opaque ID, key ID, size, state and creation time. Bytes live separately under `FREIBERIO_OBJECT_DIR`. Restoring SQL alone loses access to originals. |

**Inside the decrypted snapshot.** [WorkspaceBackup](../src/lib/workspace-backup.ts) is also the live data model. It contains a workspace description, optional business profile, clients, projects, entries and invoices. Newer versions add bank accounts, transactions and a [Ledger](../src/lib/ledger.ts). Relationships below are logical ID references, checked in the browser.

```mermaid
flowchart LR
  Client --> Project --> Entry[Time entry]
  Client --> Invoice --> Line[Invoice line]
  Line -->|source snapshots| Entry
  Entry -->|invoiceLineId| Line
  Account[Bank account] --> Row[Statement row]
  Row --> Classification[Direct classification]
  Row --> Match[Bank match] --> Payment
  Payment --> Allocation
  Allocation -->|invoice| Sale[Sales invoice]
  Invoice -->|issued| Sale
  Payment -->|sale| Conversion
  Conversion -->|external invoice facts| Sale
  Conversion -->|optional fee| Expense
  Allocation -->|expense| Expense
  Expense --> Item --> Asset
  Expense --> Receipt[Document metadata]
```

- A row is a signed bank fact. A match consumes a positive amount on the bank side and links to a payment in the bill or invoice currency. Each payment has one allocation. One credit can fund several payments. A purchase payment can have several matches or none. Direct classifications use row capacity without a payment.
- [finance](../src/lib/ledger-validation.ts) builds `Finance` from the ledger, rows, accounts, VAT settings and sales. It projects issued invoices and recorded external sales into `SalesInvoice`. Drafts stay out. Even a plain EUR sale payment has a conversion record carrying review data. Outstanding balances and tax worksheets are derived.
- [parseWorkspaceBackup](../src/lib/workspace-backup.ts) reads historical formats and checks links, sequences, totals and time reservations. It calls `validateLedger` for amounts, currencies, evidence links and confirmed postings. Changing these checks can make an old workspace unreadable. See [payload history](backups.md#contents).

## A save and the next read

```mermaid
sequenceDiagram
  participant UI as Editor
  participant C as Vault client
  participant D as Browser domain code
  participant S as Vault handler
  participant DB as MySQL
  UI->>C: workspaceRequest (local POST)
  C->>D: writeData on current snapshot
  D-->>C: Validated candidate and result
  C->>C: Encrypt for revision N + 1
  C->>S: PUT /api/vault with expectedRevision N
  S->>DB: Conditional update and file commitments
  alt Stale revision
    S-->>C: 409
    C-->>UI: Error, candidate unpublished
  else Commit acknowledged
    S-->>C: OK
    C->>C: Check tab is still unlocked, publish
    C-->>UI: Local result
    UI->>C: Refresh view (local GET)
    C->>S: GET /api/vault
    S-->>C: Current envelope
    C->>C: Decrypt and validate if newer
    C->>D: readData
    D-->>UI: Derived view
  end
```

[workspaceRequest](../src/lib/vault/client.ts) uses URL strings and `Response` objects locally. Its GET normally calls `refresh` first. An ordinary write starts from memory. The [dispatcher](../src/lib/vault/data.ts) clones for workspace, invoice and profile writes. `bankWrite` owns its own clone and Undo state. The local backup path is special-cased in the client. HTTP handlers for the old workspace, dashboard, invoice, profile and backup paths return 410 after access checks. There is no HTTP bank handler.

**Bank writes · 26 December 2026.** [bankWrite](../src/lib/vault/bank.ts) parses each [command](../src/lib/vault/bank-commands.ts) once. For an ordinary change, [beginBankChange](../src/lib/vault/bank-ledger.ts) checks the expected revision and prepares the private copy. `applyChange` releases any personal share being replaced, then dispatches to one handler. The handlers share this copy and one final graph check. A transfer edit can reopen a fee and a sale review can reorder instalments. All dependent changes must succeed or fail together. Immediate Undo uses the exact validated ledger object returned to the caller.

| Guard | Scope |
| --- | --- |
| `sequential`, `stillOpen` | Serialize operations in this tab and reject results belonging to a retired session. Lock aborts file activity and discards the session. A sent save may still finish. Reload and verify an uncertain outcome. |
| Draft `version`, entry `updatedAt`, ledger `revision` | Detect stale edits within the decrypted graph. These checks vary by command. An invoice adjustment also advances the ledger revision. |
| Envelope `revision` | [PUT](../src/app/api/vault/route.ts) checks the workspace, next revision and current key ID on normal saves. A database transaction admits one writer per revision across devices. No merge or offline queue. |
| Format versions and tax rule ID | Describe how to read saved data and which calculations supported a confirmation. These do not count saves. The envelope stays at version 1 while the payload can reach version 8. |

The gate subscribes with `useSyncExternalStore`. Business views refresh separately. `WorkspaceApp` checks on focus, storage events and a 30-second interval and ignores superseded responses. [useFinance](../src/components/finance-controls.tsx) signals other tabs after a successful save and refreshes the current view. Storage notifications carry no ledger. The unlocked session normally survives internal navigation. Reload locks the tab.

A newer snapshot does not necessarily update an open form. A [two-tab client edit](codebase-review.md#confirmed-lost-edit-in-two-tabs) demonstrates why a successful revision check alone cannot establish that the submitted fields are current.

## Files, keys and external services

- [Web Crypto](../src/lib/vault/crypto.ts) derives a fresh AES-GCM key using HKDF with a random salt for each save. The authenticated context includes format, workspace, key ID and revision. Remembering a key stores a PBKDF2-based encrypted wrapper scoped to the device context in local storage. See [format and threat limits](encryption.md#cryptographic-format). Account metadata, URLs, downloaded PDFs, CSVs, plaintext backups and old database copies can expose readable information.
- [Receipts](../src/lib/vault/receipts.ts) use a separate derivation per object. [Object handlers](../src/app/api/vault/objects/route.ts) move inventory through reserved, writing and pending. Upload and verification precede the snapshot transaction. The transaction commits pending IDs and can archive replaced inventory. Later reservations clean up stale incomplete uploads in batches. Unlinking a receipt retains it for [complete backups](backups.md#backups-with-files).
- [Account mail](../src/lib/auth-mail.ts) uses Nodemailer through [SMTP](smtp.md), locally captured in Mailpit under DDEV. [Mail limits](../src/lib/auth-mail-limits.ts) are database-backed. Application IP limits are process-local.
- Statement import uses `csv-parse` in the browser. The [VAT reference route](../src/app/api/reference/vat-rates/route.ts) requests a fixed public 2026 BMF table. The user can enter rates manually if it fails. ELSTER links open help. There is no bank sync or tax submission.
- [PDF generation](../src/lib/invoice-pdf.ts) uses pdf-lib, fontkit and [local fonts](../public/fonts/). The issued snapshot supports regeneration. Keep original downloads separately.

## Module index

Paths in this table are relative to [src/components](../src/components/), [src/lib](../src/lib/) and [tests/unit](../tests/unit/) respectively. Follow a row from left to right. The [rule examples](business-rules.md) and [walkthroughs](CODEBASE_READING_GUIDE.md#walkthroughs) explain the branches. For writes shared by Bank, Expenses and Taxes, see the [command effects and Undo tests](testing.md#bank-operation-regression-tests).

| Task and entry | Implementation and dependency to inspect | Tests to start with |
| --- | --- | --- |
| Account access · `sign-in.tsx`, `account-access.tsx` | `auth.ts` uses `registration.ts`, `auth-policy.ts` and `account-password.ts` to separate registration, recovery and password setup. | `registration.test.ts`, `auth-policy.test.ts`, [passkeys](../tests/browser/passkeys-browser.ts) |
| Unlock, save, restore · `encryption-gate.tsx`, `workspace-backups.tsx` | `vault/setup.ts`, `vault/client.ts`, `vault/crypto.ts`, `vault/receipts.ts` and `workspace-backup.ts` bind keys, revisions and files. | `vault-setup.test.ts`, `vault-client.test.ts`, `vault-crypto.test.ts`, `receipts.test.ts`, `workspace-backup.test.ts` |
| Time and reporting · `time-entry-bar.tsx`, `workspace-app.tsx` | The editor uses `manual-time.ts` for local dates. `vault/workspace.ts` checks writes with `validation.ts` and groups report data. | `manual-time.test.ts`, `vault-data.test.ts` |
| Home · `home-dashboard.tsx` | `vault/data.ts` uses `dashboard.ts` for estimates independent of invoicing and `tax-reminders.ts` for calendar dates. | `dashboard.test.ts`, `vault-data.test.ts` |
| Profile and clients · `business-profile.tsx`, `forms.tsx` | `vault/data.ts`, `vault/workspace.ts`, `profile-history.ts` and `billing.ts` resolve dated settings and currency-specific rates. | `billing.test.ts`, `tax-history.test.ts`, `vault-data.test.ts` |
| Invoicing · `invoices.tsx`, `invoice-review.tsx` | `vault/invoices.ts` uses `invoices.ts`, `vat.ts`, `invoice-issue.ts` and `invoice-adjustment.ts` to reserve time, freeze documents and number corrections. | `invoices.test.ts`, `invoice-issue.test.ts`, `invoice-adjustments.test.ts`, `vat.test.ts` |
| Bank imports · `bank.tsx`, `statement-import.tsx` | `bank-csv.ts` maps with `import-profiles.ts`. `bank.ts` pairs overlaps. `vault/bank-imports.ts` resolves accounts, checks the preview and saves [import history](../src/lib/import-history.ts). | `bank.test.ts`, `imports.test.ts`, `bank-operations.test.ts` |
| Reconciliation · `bank-tax.tsx`, `bank-split.tsx` | `vault/bank-classifications.ts` assigns bank rows and releases personal shares. `linkBills` in `vault/bank-expenses.ts` rechecks `bill-pairs.ts` suggestions against the remaining debit. `ledger-validation.ts` checks the allocations. | `bill-pairs.test.ts`, `accounting.test.ts` |
| Invoice payments · `bank-tax.tsx`, `bank-links.tsx` | `vault/bank-sales.ts` splits plain EUR credits, records full receipts and reverses one payment at a time. `ledger.ts` tracks outstanding amounts. `ledger-validation.ts` rebuilds issued and external sales for checks. | `receivables.test.ts`, `external-invoice.test.ts`, `bank-operations.test.ts` |
| Purchases · `expenses.tsx`, `expense-editor.tsx`, `expense-payments.tsx` | `vault/bank-expenses.ts` checks `expense-categories.ts`, saves or deletes bills with their assets and payments, and consults `ledger.ts` before unlinking. `vault/receipts.ts` handles original files. | `accounting.test.ts`, `receipts.test.ts`, `category-search.test.ts` |
| Currency · `payment-conversion.tsx`, `bank-tax.tsx` | `exchange.ts` separates settlement and valuations. `vault/bank-payments.ts` records the fee and its payment. `accounting-2026.ts` checks eligibility. | `payment-conversion.test.ts`, `sterling.test.ts` |
| Tax review · `bank-tax.tsx`, `expense-editor.tsx` | `vault/bank-tax-review.ts` confirms and reopens records. A payment date change calls `reconcileInstalments` in `vault/bank-payments.ts`. | `tax-history.test.ts`, `receivables.test.ts`, `bank-operations.test.ts` |
| Accounting · `finance-controls.tsx`, `expense-editor.tsx` | `accounting-2026.ts` calculates candidate postings. `accounting.ts` combines eligible amounts and retains source contributions. | `accounting.test.ts`, `receivables.test.ts`, [annual cases](../tests/annual/annual.test.ts) |
| EÜR and VAT · `taxes.tsx` | `tax-rules.ts` selects `rules-2026.ts`. `tax-overview.ts` separates yearly and periodic estimates, pending work and worksheet-only inputs. | `tax-history.test.ts`, `tax-overview.test.ts`, `vat-period.test.ts`, [edge cases](../tests/annual/edge-cases/edge.test.ts) |
