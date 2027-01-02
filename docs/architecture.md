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
    Mail[Invoice mail handler] -->|attempt receipt| SQL
    Events[Delivery event handler] -->|tag, ID, outcome and times| SQL
    Ref[VAT reference handler]
  end
  UI <-->|session and route| Pages
  Client <-->|ciphertext and sync metadata| Vault
  Client -->|one confirmed email and PDF| Mail
  Mail --> Relay[SMTP relay]
  Relay -->|optional SES reports| Bridge[EventBridge]
  Bridge -->|selected fields only| Events
  Client <-->|opaque IDs and outcomes| Mail
  UI -->|whole table| Ref
  Ref --> BMF[Public BMF data]
  Pages --> SMTP[Account mail]
```

| Where to look | Responsibility |
| --- | --- |
| [src/app](../src/app/) | [RootLayout](../src/app/layout.tsx) sets the language and navigation providers. [Home](../src/app/page.tsx) and pages under `src/app/(workspace)/` select sections. The group name is absent from URLs. [Route handlers](../src/app/api/) expose the HTTP surface. |
| [src/components](../src/components/) | [WorkspacePage](../src/components/workspace-page.tsx) checks the server session. [EncryptionGate](../src/components/encryption-gate.tsx) controls access to the browser UI. [WorkspaceApp](../src/components/workspace-app.tsx) coordinates navigation, shared state and the [active screen](#workspace-screens). Form edits are local React state until submitted. |
| [src/lib/vault](../src/lib/vault/) | `local.ts` exposes typed edits and reads to components. `client.ts` owns the unlocked tab and transport. `data.ts` dispatches local commands and reads. `workspace.ts`, `invoices.ts` and `bank.ts` apply business operations. `server.ts` and `object-store.ts` are server-only. |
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
| `InvoiceMailAttempt` | One row per workspace and random attempt ID. Creation time, state, acceptance time, message ID and local capture indicator support [safe status checks](#confirmed-invoice-sends). Configured external sends also have a unique, server-generated event key. |
| `InvoiceMailEvent` | One row per event key, kind and event time. The key references one attempt. Deleting the workspace cascades through both mail tables. |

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
  UI->>C: writeLocal or saveBankCommand
  C->>C: Capture unlock generation, wait for queue
  C->>C: Check generation and any original form values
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
    C->>C: Check same unlock generation, publish
    C-->>UI: Local result
    UI->>C: readLocal
    C->>S: GET /api/vault
    S-->>C: Current envelope
    C->>C: Decrypt and validate if newer
    C->>D: readData
    D-->>UI: Derived view
  end
```

The diagram shows an ordinary edit. [workspaceRequest](../src/lib/vault/client.ts) interprets paths such as `/api/bank` inside the unlocked tab. A bank command never goes to `fetch`. There is no HTTP bank handler. The retired workspace, dashboard, invoice, profile and backup handlers return 410 after access checks. See the [local dispatch decision](#local-dispatch-decision) for the read, file and restore paths.

**Bank writes · 26 December 2026.** [bankWrite](../src/lib/vault/bank.ts) parses each [command](../src/lib/vault/bank-commands.ts) once. For an ordinary change, [beginBankChange](../src/lib/vault/bank-ledger.ts) checks the expected revision and prepares the private copy. `applyChange` releases any personal share being replaced, then dispatches to one handler. The handlers share this copy and one final graph check. A transfer edit can reopen a fee and a sale review can reorder instalments. All dependent changes must succeed or fail together. Immediate Undo uses the exact validated ledger object returned to the caller.

| Guard | Scope |
| --- | --- |
| `sequential`, `current`, `stillOpen` | Each local request or encrypted export joins the queue with its unlock generation. A [retired request](codebase-review.md#queued-edits-across-a-lock) cannot start in a later session. A PUT already sent may still commit. Check the saved record before retrying. |
| [Original form values](#refresh-and-save-order) | Compare the fields at opening with the current snapshot before applying a form edit. Unrelated records can change without invalidating the edit. |
| Draft `version`, entry `updatedAt`, ledger `revision` | Detect stale edits within the decrypted graph. These checks vary by command. An invoice adjustment also advances the ledger revision. |
| Envelope `revision` | [PUT](../src/app/api/vault/route.ts) checks the workspace, next revision and current key ID on normal saves. A database transaction admits one writer per revision across devices. No merge or offline queue. |
| Format versions and tax rule ID | Describe how to read saved data and which calculations supported a confirmation. These do not count saves. The envelope stays at version 1 while the payload can reach version 8. |

The gate subscribes with `useSyncExternalStore`. The unlocked session normally survives internal navigation. Reload locks the tab.

### Instalment review history

**27 December 2026.** A payment's share of the issued VAT depends on the amount already allocated to its invoice. [Reversing a payment](../src/lib/vault/bank-sales.ts) used to clear later reviews without saving them. Reversals now use the same [reopenChangedInstalments](../src/lib/vault/bank-payments.ts) check as insertions and date edits. For each surviving payment, the check compares how much had already been paid on that invoice before and after the edit. Sorting again on reversal could move existing shares, so deletion preserves the saved order.

For a reversal, [archive](../src/lib/vault/bank-ledger.ts) records the removed settlement under the bank row ID. Each affected confirmation gets a separate `reopen` entry under its conversion ID with the previous decision, all in one ledger revision. Pending shares and other invoices keep their state. Undo restores the prior records and appends its own entry. The existing history format needs no migration. Earlier missing decisions cannot be recovered from these entries.

### Customer refund links

**27 December 2026.** A cancelled invoice has a customer credit but the bank may show several refunds or none. Keep the optional `refundInvoiceId` on the existing [classification](../src/lib/ledger.ts). The bank row already supplies a unique debit, date and amount. A negative invoice payment would change the instalment order and the original tax contributions. [invoiceBalances](../src/lib/ledger.ts) therefore deducts the linked amounts only from customer credit. The [invoice view](../src/components/invoice-adjustments.tsx) shows the underlying debits even at zero credit.

[RefundMatch](../src/components/direct-classification.tsx) previews [refundLimits](../src/lib/invoice-refunds.ts) without the row being edited. [classifyTransaction](../src/lib/vault/bank-classifications.ts) archives the old link as `unlinkRefund` and the new decision as `linkRefund` in the same revision when reassigning. [validateLedger](../src/lib/ledger-validation.ts) checks the saved timeline including every debit after any write or restore. See the [dated example](accounting.md#matching-a-customer-refund) and [backup compatibility](backups.md#accounts-and-invoice-history).

### Local dispatch decision

**26 December 2026 · P7 recommendation** — Keep the [typed entry points](../src/lib/vault/local.ts) and the existing dispatcher for now. At `15741e3`, ten component modules contained fourteen call sites across `readLocal`, `writeLocal` and `saveBankCommand`. Only `local.ts` called `workspaceRequest` in application code. Removing the path strings would save little work for a reader. The harder part is finding the result shape. Ordinary callers parse untyped JSON from a `Response`. Even the typed bank result relies on the producer returning the declared shape.

**Trace a bank save.** [useFinance](../src/components/finance-controls.tsx) calls `saveBankCommand`, which serializes the command and passes files separately. [workspaceRequest](../src/lib/vault/client.ts) queues the operation, parses the command and stages any originals. [writeData](../src/lib/vault/data.ts) passes the original snapshot to [bankWrite](../src/lib/vault/bank.ts). After `applyChange` and graph validation, the client encrypts and saves the candidate as shown above. Only then does the drawer signal other tabs, attempt a refresh and close. A 409 on Undo triggers a refresh and an error instead.

| What a replacement must account for | Where to check |
| --- | --- |
| **Order and copies** | Reads can install a newer snapshot, so `sequential` orders reads, edits and `encryptedBackup` together. A rejection leaves the queue usable. JSON at submission captures form values and omits undefined object fields. JSON on the way back detaches nested records from the live snapshot. Returning those records directly would let a view mutate them. See [transport tests](../tests/unit/vault-client.test.ts) and [order-sensitive comparisons](#comparing-saved-records). |
| **Read variants** | Reads refresh first. [invoicesRead](../src/lib/vault/invoices.ts) uses the query to select a list, one invoice or source entries, including repeated `entry` keys. [workspaceRead](../src/lib/vault/workspace.ts) exports all filtered rows before pagination. [ReportExport](../src/components/workspace/report-filters.tsx) reads localised CSV as text and errors as JSON. Preserve the [export and filter checks](../tests/unit/vault-data.test.ts). |
| **Edits and revisions** | Ordinary edits use the in-memory snapshot. `writeData` clones it for workspace, invoice and profile edits. Bank owns its clone because [Undo](../tests/unit/bank-operations.test.ts) requires the exact validated ledger. [beginBankChange](../src/lib/vault/bank-ledger.ts) checks the submitted ledger revision when present. The separate [conditional PUT](../src/app/api/vault/route.ts) protects the envelope revision. An [open form](#refresh-and-save-order) also needs a check against the fields that the user saw. |
| **Originals** | `workspaceRequest` [copies the selected file list](codebase-review.md#p7--review-local-dispatch) before queueing. It checks the unlock session before reading file contents. `stageOriginals` reuses known digests and [uploads](../src/lib/vault/receipts.ts) new encrypted originals before bank command validation. Only the successful envelope PUT activates pending IDs. |
| **Backups** | The [backup screen](../src/components/workspace-backups.tsx) uses `readLocal("backups")` for plaintext and `encryptedBackup()` for encrypted export. The client handles both outside `readData`. Unlocked restore refreshes first, checks the downloaded revision and [issued history](../tests/unit/invoice-issue.test.ts), then reuploads originals and replaces the inventory with the snapshot. See [backup procedures](backups.md#restore-while-unlocked). |
| **Errors and cancellation** | `workspaceRequest` rethrows a DOM `AbortError`. It preserves `DataError` status and returns 400 for other errors, using the first Zod issue for validation. A JSON 401 from `serverJson` locks the tab only if the request belongs to the current generation. Preserve 409 for conflicts and 423 for a locked vault. A missing PUT acknowledgement can leave the outcome unknown even when the caller sees an error. |

**Options if revisited.** These are separate planning estimates in developer days including tests and review. They exclude fixes for existing defects.

| Option | Benefit and cost | Estimate |
| --- | --- | --- |
| Keep the current dispatcher | One place handles ordering, copies and errors. Path strings and caller-side response parsing remain. | No migration |
| Type one read behind `local.ts` | Start with [HomeDashboard](../src/components/home-dashboard.tsx) and [DashboardData](../src/lib/dashboard.ts). Check the producer and consumer together. This gives one caller a typed result while retaining the existing queue and other callers. | ½–1 day |
| Replace the local URL and `Response` conventions | Explicit operations could pair each query or command with its result. Allow 1–2 days for the shared queue and result contracts, 2–3 for caller migration and 2–3 for file handling, compatibility checks and review. Domain tests also call `readData` and `writeData` directly. | 5–8 days |

In a full replacement, `saveBankCommand` could enqueue a bank operation that calls `bankWrite` directly after staging. That would remove URL parsing and the local response conversion. The vault client would still have to own the queue, copies, session checks and encrypted save. Calling `bankWrite` from a form would only produce an unpublished candidate.

Seek approval before a migration. Start with the single read only if a result mismatch or recurring maintenance cost justifies it. Compare cancellation, session expiry, returned data and network traffic. Keep each subsequent area independently reversible. Retain the [queue regression tests](codebase-review.md#queued-edits-across-a-lock) across any interface change.

## Workspace screens

**27 December 2026.** [AccountPage](../src/app/account/page.tsx) keeps `/account` available for recovery and first sign-in. [EncryptionGate](../src/components/encryption-gate.tsx) shows the standalone account form while locked. With the same owner unlocked, the form appears between Business profile and Backups in Settings. Reusing the route preserves links and avoids making account management depend on a workspace key.

**26 December 2026.** [WorkspaceApp](../src/components/workspace-app.tsx) calls `renderScreen` for the current route. Keep one shared workspace read per view so the header, navigation and active list see the same result. Independent reads in each list would introduce competing loading states. [HomeDashboard](../src/components/home-dashboard.tsx) still reads its own aggregates every minute. The header refresh button updates both views on Home.

- [Navigation](../src/components/workspace/workspace-navigation.tsx) groups routes and links the workspace-wide counts to Bank and tax review. Reselecting a count asks the active screen to clear its filters. [WorkspaceLink](../src/components/navigation.tsx) checks unsaved edits. The [header](../src/components/workspace/workspace-header.tsx) keeps manual lock available during a save.
- [useWorkspaceView](../src/components/workspace/use-workspace-view.ts) owns pagination, report filters and Tracker selection. [workspaceQuery](../src/lib/workspace-time.ts) requests finance data only for Bank, Expenses and Taxes. [The workspace clock](../src/components/workspace/use-workspace-clock.ts) sets the local day for both the query and the running timer. Crossing midnight changes the Tracker query without resetting the page or an open form. Reports and CSV use the same local date boundaries.
- [TrackerEntries and ReportEntries](../src/components/workspace/time-entries.tsx) share [TimeEntryRow](../src/components/workspace/time-entry-row.tsx). Only Tracker passes editing controls and renders [TimeSelection](../src/components/workspace/time-selection.tsx) for completed entries. Page changes clear the selection. A refresh keeps it, so bulk updates and invoice creation recheck the selected rows. Reports includes running time and links to invoices without offering edits.
- [Directory](../src/components/workspace/directory.tsx) shares search and archive controls between [clients](../src/components/workspace/client-list.tsx) and [projects](../src/components/workspace/project-list.tsx). Only an active filtered client can supply the default in [WorkspaceDialogs](../src/components/workspace/workspace-dialog.tsx).

### Refresh and save order

[useWorkspaceData](../src/components/workspace/use-workspace-data.ts) delays the initial read, query changes and manual refresh by 200 ms. Focus, storage events and a 30-second interval trigger immediate reads. A request counter prevents a superseded response from replacing list data or clearing the loading indicator.

After a tracker or directory write, `mutate` refreshes the view active when the write finishes and waits for that read before signalling other tabs. This prevents a [delayed Sunday save](codebase-review.md#tracker-totals-after-midnight) from bringing back last week’s totals on Monday. A failed read can display an error after a successful save. Invoice and profile callbacks start a refresh and signal immediately. [useFinance](../src/components/finance-controls.tsx) handles finance saves separately. Storage notifications carry a timestamp only.

**26 December 2026 · Open forms and competing saves.** A list refresh can advance the vault revision while a dialog still contains old values. [WorkspaceDialogs](../src/components/workspace/workspace-dialog.tsx) retains the row that the user opened. [writeLocal](../src/lib/vault/local.ts) copies it with the edited fields. After earlier reads finish, [checkForm](../src/lib/vault/form-conflicts.ts) compares that original with the current snapshot before `writeData`. The original stays in the browser and adds no persisted fields.

- Client and project edits compare saved fields, ignoring counts and expanded relations. Editing or deleting a time entry checks its original values. The timer start dialog keeps its original timer ID and start instant even if a different timer starts.
- [BusinessProfileForm](../src/components/business-profile.tsx) keeps separate histories for business details and tax. Compare only the [section fields](../src/lib/profile-draft.ts) at the selected effective date. Saving billing cannot advance an open tax draft. A confirmed reload replaces just the affected section.
- A local mismatch returns 409 without a PUT. The form stays open for review. A competing remote save can still win the conditional PUT. In that case the workspace or profile refreshes its snapshot and waits for an explicit retry. The retry checks the original again.

Reject the whole stale edit because fields such as currency and rate are interdependent. Comparing the complete envelope revision at form opening would also reject edits to unrelated records. See the [two-tab regression](codebase-review.md#confirmed-lost-edit-in-two-tabs).

## Finance previews

**Drawer decisions · 26 December 2026.** The form owns input, navigation and browser effects. A preview computes what the user can do with the draft. The [decision table](testing.md#finance-drawer-decisions) captures the distinctions that would be lost in a single payment validator.

- [incomingPayment](../src/lib/incoming-payment.ts) chooses a split allocation or a whole receipt. [reviewSettlement and saleReview](../src/lib/sale-review.ts) evaluate an existing payment, including its place in the instalment order. They share [conversionTerms and checkSettlement](../src/lib/payment-conversion.ts). Only the drawer fetches public rates. Suggestions alone leave a saved review clean.
- [Expense edits](../src/lib/expense-draft.ts) preserve manual choices. [expenseReview](../src/lib/expense-review.ts) checks proposed evidence and tax facts against the saved record. A proposed payment link can already be in the opening draft. It still needs saving even if the user has typed nothing.
- Save and restore must work without the forms. Keep command validation and [ledger checks](../src/lib/ledger-validation.ts) independent of drawer eligibility. A `receipt` command settles a sale, a `Receipt` describes an original file and an `ImportReceipt` records a statement batch.

### Expense editor

**26 December 2026.** [ExpenseEditor](../src/components/expenses/expense-editor.tsx) owns one [ExpenseDraft](../src/lib/ledger.ts) across Bank, Expenses and tax review. A user can edit a line, hide VAT fields, cancel deletion and return to the same draft. Keeping separate copies in each section would make it harder to submit a consistent bill. The form keeps the gross or net display choice by item ID. Switching views does not round and rewrite the entered amount.

[ExpenseEditorDraft](../src/lib/expense-draft.ts) remembers depreciation choices by item ID and category while the drawer is open. Saved assets have no flag distinguishing an accepted suggestion from a manual choice, so `startingExpenseDraft` protects both. On a new asset, a name or acquisition date alone leaves suggestions active. `updateExpenseAsset` records a decision when the method, years, source or independent use changes.

If the choice becomes unavailable the active method changes to review. Restoring eligibility in the same draft restores the choice. [expenseCommand](../src/lib/expense-review.ts) sends only the active expense, assets and payments as record data. Saving during review leaves the method under review on reopening. The temporary choices stay out of change detection, commands and backups.

- [Details](../src/components/expenses/expense-details.tsx) covers the supplier, date, notes and advanced settings. [Items](../src/components/expenses/expense-items.tsx) pairs each line with its preview by position and its [asset](../src/components/expenses/expense-assets.tsx) by ID.
- [VAT controls](../src/components/expenses/expense-vat.tsx) use the whole bill to decide whether to show shared dates. The [evidence queue](../src/components/expenses/expense-evidence.tsx) stays mounted in the parent and passes files separately on save.
- [Review and footer](../src/components/expenses/expense-review.tsx) share the same preview. The footer targets the parent form by ID. Only the editor builds the expense command, and [saveExpense](../src/lib/vault/bank-expenses.ts) validates the submitted record independently.

## Accounting calculations

**26 December 2026.** [accounting.ts](../src/lib/accounting.ts), [accounting-2026.ts](../src/lib/accounting-2026.ts) and [rules-2026.ts](../src/lib/rules-2026.ts) keep existing imports working. Editors can still ask the 2026 calculator about a draft. For a worksheet, [calculatorFor](../src/lib/accounting/calculators.ts) resolves the year through [tax-rules.ts](../src/lib/tax-rules.ts). A missing worksheet still allows review of saved records, with no amounts posted.

The shared [integer ratio](../src/lib/accounting/calculations/rounding.ts) and [weighted allocation](../src/lib/accounting/calculations/allocation.ts) need only amounts and weights. [A nonzero payment with no items](codebase-review.md#empty-allocation-input) cannot be split without losing money or inventing a line. Sharing the whole payment split or depreciation schedule would also share decisions about VAT, recognition dates and eligible methods. Those stay in [the 2026 calculator](../src/lib/accounting/2026/). [Ledger ordering](../src/lib/ledger.ts) and [restore validation](../src/lib/ledger-validation.ts) remain independent of worksheet generation.

[Sales timing](../src/lib/accounting/2026/sale-timing.ts) connects [direct income](../src/lib/bank-workflow.ts) and [matched payments](../src/lib/sale-review.ts) to the same 2026 rules. [SaleVatPeriod](../src/components/sale-vat.tsx) displays the receipt or service period. The vault checks the first cash VAT acknowledgement before confirmation. [Ledger validation](../src/lib/ledger-validation.ts) resolves the saved revision, while reports apply the active rules. This preserves old backups and puts conflicting decisions back in review. [Profile history](../src/lib/profile-history.ts) groups dates by filing frequency without editing transactions.

1. [Purchases](../src/lib/accounting/2026/expenses.ts), [income](../src/lib/accounting/2026/income.ts) and [settlement currencies](../src/lib/accounting/2026/currency.ts) determine eligibility, dates and amounts. The drawer, confirmation command and active invoice preview use `supportsSettlement` to check the invoice and bank currencies. [Calculator registration](../src/lib/accounting/calculators.ts) binds `invoicePreviewFor` to DE-2026.5 for current reports and to the appropriate earlier revision for restore. A saved revision cannot relax today's eligibility checks. Each preview uses a fresh [collector](../src/lib/accounting/2026/forms.ts) to translate an EÜR line or VAT treatment through the [release tables](../src/lib/accounting/2026/rules.ts).
2. [summary](../src/lib/accounting/reporting.ts) checks saved confirmations, groups entries by form and field, and preserves each dated source. A period filters UStVA alone. A rent contribution can retain a bank date outside the year selected by the calculator.
3. [taxOverview](../src/lib/tax-overview.ts) passes grouped amounts to the calculator for totals. Rounding each contribution separately would change the [VAT estimate](business-rules.md#from-postings-to-form-fields).

## Comparing saved records

**27 December 2026.** [The same fields in a different order](codebase-review.md#order-sensitive-comparisons) describe the same record. Keep list order, including per-line notices and expense items that can receive rounding cents. JSON omits undefined object fields and retains explicit nulls. Use the existing strict schemas for complete documents. An unfinished draft may be invalid or contain untrimmed text, so it needs a separate comparison. Stored records and backups keep their existing formats.

| Decision | What is compared | Regression case |
| --- | --- | --- |
| Edit an expense | [expenseComparisonKey](../src/lib/ledger.ts) sorts object keys in a temporary string. [expenseChanges](../src/lib/expense-review.ts) checks all draft records for unsaved work. `taxFacts` omits notes, document IDs, the external evidence and fee statement flags, confirmation metadata and bank links. The document reference still counts. The editor and writer also check eligibility. | [Expense tests](../tests/unit/expense-draft.test.ts) distinguish an unchanged draft, a new link, a notes edit, missing evidence and reordered items or payments. |
| Review unsaved work | [previewInvoice](../src/lib/vault/invoices.ts) runs the draft save checks on a disposable copy. On confirmation, `reviewedDraft` rebuilds it on the current snapshot and compares the ordered lines, source time, totals and notes. Only generated IDs for new records and invoice timestamps can differ. The existing issue checks run before one encrypted save. | [Direct issue](../tests/unit/invoice-issue.test.ts) checks new invoices, edited drafts, changed time and altered previews. |
| Issue or adjust | [invoicesWrite](../src/lib/vault/invoices.ts) parses the approval with the same strict schema used to rebuild the document. A malformed or mismatched issue document returns 409. Only the rebuilt document can consume a number. | [Issue](../tests/unit/invoice-issue.test.ts) covers reordered fields, a missing optional logo, invalid approvals and reversed notices. [Adjustments](../tests/unit/invoice-adjustments.test.ts) check the original number and sequence. |
| Record an external send | [recordDelivery](../src/lib/vault/invoices.ts) checks the invoice ID, document number and previous send ID. A stale form or replay returns 409. Each correction to the send leaves the issued document intact. | [Manual sends](../tests/unit/invoice-delivery.test.ts) cover retries after clearing. [Adjustments](../tests/unit/invoice-adjustments.test.ts) verify independent histories by number. |
| Restore while unlocked | [checkRestoreHistory](../src/lib/vault/client.ts) looks up issued invoices, adjustments, email attempts and manual sends by ID after parsing. [preservesAttempt](../src/lib/invoice-send.ts) allows new evidence on the same send. Schema parsing can normalize property order. Each invoice includes its ordered lines. The next invoice number cannot decrease. | [Restore](../tests/unit/invoice-issue.test.ts) accepts equivalent parsed keys and rejects a changed buyer address or reversed lines before any write. [Send tests](../tests/unit/invoice-send.test.ts) cover removal of delivery reports. |

### Invoice delivery records

**27 December 2026 · F2.** Storing a sent flag inside an issued invoice would change the frozen record used for restore comparisons. Instead, [manual sends](invoicing-roadmap.md#recording-invoice-delivery) live in a separate, optional collection in the encrypted snapshot. Each edit references the previous record for that document, including a cleared mark. List reads return the latest mark for the invoice number. Detail reads include the history for all its numbered documents. See [backup compatibility](backups.md#invoice-send-history).

### Original invoice PDFs

**27 December 2026 · F3.** A user can download a PDF before recording a send. Waiting until delivery would leave the first copy dependent on whatever template, fonts and renderer were installed later. Preserve the final bytes at issue. Draft previews never create storage objects.

After `invoicesWrite` validates the approval, [workspaceRequest](../src/lib/vault/client.ts) calls [stageInvoicePdf](../src/lib/vault/invoice-pdfs.ts) with the private candidate. It renders the validated records, encrypts the PDF and verifies the upload. The [vault transaction](../src/app/api/vault/route.ts) commits the pending object ID with the new snapshot. A failed upload or rejected save leaves the invoice, time links and sequence unchanged. All originals share the [file limits](encryption.md#supporting-documents).

The optional `invoicePdfs` collection links each file to an invoice ID and a unique document number. A correction shares the ID but has a new number. Keeping the file metadata separate lets [restore](backups.md#backups-with-files) change storage IDs without editing a frozen invoice or adjustment. [Invoice reads](../src/lib/vault/invoices.ts) supply the original for list downloads and all related PDFs for the detail view. A missing or corrupt referenced file blocks that download. Documents predating PDF storage can still be rendered from their saved data. They are never backfilled as originals.

### Invoice email drafts

**2 January 2027 · F4.** Use an [attachment](invoicing-roadmap.md#email-attachments) so a recipient can read exactly one document offline without a workspace key or account. A protected link could expire or block future downloads, but would need separate access controls and a way to decrypt just that document. Neither approach can recall a saved copy. An attachment has no expiry and allows forwarding. See [what the app server and mail provider can see](encryption.md#what-the-server-can-see).

[InvoiceDelivery](../src/components/invoice-delivery.tsx) selects the original by document number. [InvoiceEmailDialog](../src/components/invoice-email.tsx) keeps edits in memory and calls [readReceipt](../src/lib/vault/client.ts) on download. A failed read, a lock during the request or closing the dialog prevents export. There is no rendering fallback, change to backup formats or send record.

The browser builds a [multipart message](../src/lib/invoice-email.ts) with a [UTF-8 subject](https://www.rfc-editor.org/rfc/rfc2047.html#section-2), plain text and one [PDF attachment](https://www.rfc-editor.org/rfc/rfc2183.html#section-2.2). [Base64](https://www.rfc-editor.org/rfc/rfc2045.html#section-6.8) preserves the bytes. A [mailto link](https://www.rfc-editor.org/rfc/rfc6068.html#section-2) cannot portably supply an attachment. The `.eml` file requests editing with `X-Unsent: 1`. Support depends on the mail app, which chooses the sending account and sets the send date.

### Confirmed invoice sends

**2 January 2027 · F5.** A user can send from any device without installing a helper or putting SMTP credentials in the browser. The cost is a [narrow privacy exception](encryption.md#confirmed-invoice-email) for one confirmed message. Downloading an email draft remains available without this handoff.

1. [sendInvoiceEmail](../src/lib/vault/client.ts) refreshes the unlocked snapshot and checks the previous attempt for that number. It authenticates the preserved PDF and checks the approved digest. The [conditional vault save](../src/app/api/vault/route.ts) commits a pending encrypted entry and a `ready` reservation together, checking file ownership and [limits](smtp.md#invoice-email). A stale tab cannot dispatch a second attempt.
2. The browser submits the confirmed mail separately. The [route](../src/app/api/invoice-mail/route.ts) checks origin, owner, workspace, body size, sender and [request shape](../src/lib/invoice-send.ts). Only the worker moving a fresh reservation from `ready` to `sending` may contact SMTP. [Submission](../src/lib/invoice-mail-server.ts) uses one fixed sender, one recipient and one in-memory attachment. The browser verifies the actual PDF against the encrypted record. The server cannot independently read that record.
3. [SES acceptance](https://docs.aws.amazon.com/ses/latest/dg/troubleshoot-smtp.html) supplies a message ID. The server saves the outcome before replying. The browser records it in the [encrypted history](backups.md#invoice-send-history). Mailpit uses the local message ID and a local-only flag. The [attempt tag](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-send-email.html) supports later correlation.
4. A status check carries only opaque IDs and closes any unused reservation. A late submission then cannot send. Reservations expire for dispatch after five minutes. A failure known to precede submission allows a new attempt. A crash or uncertain reply after submission can leave `sending` unresolved. The system blocks another submission until there is evidence of the outcome.

### Delivery events and acknowledgements

**2 January 2027 · F6.** [EventBridge projects five fields](smtp.md#invoice-delivery-events) before calling the [event route](../src/app/api/invoice-mail/events/route.ts). Forwarding the complete SES report would expose readable business data again. The server authenticates the connection and limits JSON to 1,024 bytes. When claiming a configured external submission it generates a fresh UUID for the SES attempt tag. A browser can choose its own reservation ID, so that ID alone cannot establish provider acceptance.

[recordProviderEvent](../src/lib/invoice-events.ts) can resolve a matching `sending` row using the SES send time and message ID, even if a worker lost the SMTP reply. The first acceptance wins. A subsequent report must match both the server tag and exact provider ID. `Email Sent` establishes acceptance only. The other three kinds use the event's UTC time. A unique database key collapses repeats and retains separate delays. [deliveryState](../src/lib/invoice-send.ts) prefers the latest delivery or bounce over a delay. A bounce wins a tie. Every distinct report remains visible on its own attempt.

[refreshDeliveries](../src/lib/vault/client.ts) checks accepted external attempts in batches of 100 via the authenticated [mail route](../src/app/api/invoice-mail/route.ts). A read-only query cannot close a reservation. The unlocked browser verifies the attempt and message IDs, merges evidence and saves one encrypted revision only when something changed. An earlier send never replaces a newer acceptance in the list. [Restore](backups.md#invoice-send-history) preserves evidence even if it arrived late.

**2 January 2027 · F7.** Use a voluntary [reply request](invoicing-roadmap.md#acknowledging-receipt) in the issued language. The sender chooses it for each draft and the recipient chooses whether to reply. Consent to PDF delivery gives the app no basis to assume consent to tracking. An [open pixel](https://docs.aws.amazon.com/ses/latest/dg/configure-custom-open-click-domains.html) can reveal activity, while [background downloads and blocked content](https://support.apple.com/en-euro/guide/mail/mlhlp1205/mac) make requests unreliable evidence of reading. Keep tracking disabled. Revisit privacy and consent independently before any change.

The sender records a reply date in [email history](../src/components/invoice-email-history.tsx) or on a [manual send](../src/components/invoice-delivery.tsx). Both use append-only corrections in the encrypted snapshot. The mailbox holds the reply itself. Freiberio cannot authenticate the writer, infer non-receipt from silence or change a provider outcome based on this entry.

## Files, keys and external services

- [Web Crypto](../src/lib/vault/crypto.ts) derives a fresh AES-GCM key using HKDF with a random salt for each save. The authenticated context includes format, workspace, key ID and revision. Remembering a key stores a PBKDF2-based encrypted wrapper scoped to the device context in local storage. See [format and threat limits](encryption.md#cryptographic-format). Account metadata, URLs, downloaded PDFs, CSVs, plaintext backups and old database copies can expose readable information.
- [Receipts and invoice PDFs](../src/lib/vault/receipts.ts) use a separate derivation per object. [Object handlers](../src/app/api/vault/objects/route.ts) move inventory through reserved, writing and pending. Upload and verification precede the snapshot transaction. The transaction commits pending IDs and can archive replaced inventory. Later reservations clean up stale incomplete uploads in batches. Unlinking a receipt retains it for [complete backups](backups.md#backups-with-files).
- [Account mail](../src/lib/auth-mail.ts) uses Nodemailer through [SMTP](smtp.md), locally captured in Mailpit under DDEV. [Mail limits](../src/lib/auth-mail-limits.ts) are database-backed. Application IP limits are process-local.
- Statement import uses `csv-parse` in the browser. The [VAT reference route](../src/app/api/reference/vat-rates/route.ts) requests a fixed public 2026 BMF table. The user can enter rates manually if it fails. ELSTER links open help. There is no bank sync or tax submission.
- [PDF generation](../src/lib/invoice-pdf.ts) uses pdf-lib, fontkit and [local fonts](../public/fonts/). The embedded DejaVu Sans fonts and licence are in that directory. Unsupported characters block preview and issue.

## Module index

Paths in this table are relative to [src/components](../src/components/), [src/lib](../src/lib/) and [tests/unit](../tests/unit/) respectively. Follow a row from left to right. The [rule examples](business-rules.md) and [walkthroughs](CODEBASE_READING_GUIDE.md#walkthroughs) explain the branches. For writes shared by Bank, Expenses and Taxes, see the [command effects and Undo tests](testing.md#bank-operation-regression-tests).

| Task and entry | Implementation and dependency to inspect | Tests to start with |
| --- | --- | --- |
| Account access · `sign-in.tsx`, [AccountPage](../src/app/account/page.tsx), `account-access.tsx` | `auth.ts` uses `registration.ts`, `auth-policy.ts` and `account-password.ts` to separate registration, recovery and password setup. | `registration.test.ts`, `auth-policy.test.ts`, [Settings tabs](../tests/browser/settings-history-browser.ts), [passkeys](../tests/browser/passkeys-browser.ts) |
| Unlock, save, restore · `encryption-gate.tsx`, `workspace-backups.tsx` | `vault/setup.ts`, `vault/client.ts`, `vault/crypto.ts`, `vault/receipts.ts` and `workspace-backup.ts` bind keys, revisions and files. | `vault-setup.test.ts`, `vault-client.test.ts`, `vault-crypto.test.ts`, `receipts.test.ts`, `workspace-backup.test.ts` |
| [Workspace screens](#workspace-screens) · `workspace-app.tsx`, `workspace/workspace-dialog.tsx` | `routes.ts` maps sections to paths. `vault/local.ts` dispatches view queries and commands inside the unlocked tab. | `navigation.test.ts`, `vault-client.test.ts`, [two-tab checks](../tests/browser/workspace-browser.ts) |
| Time and reporting · `time-entry-bar.tsx`, `workspace/time-entries.tsx`, `workspace/time-summary.tsx` | The time bar uses `manual-time.ts` for local dates. `EntryForm` in `forms.tsx` preserves [unchanged timestamps](codebase-review.md#editing-a-stopped-timer) through `types.ts`. `workspace-time.ts` prepares report queries and checks invoice selections. `vault/workspace.ts` checks writes with `validation.ts` and groups report data. | `manual-time.test.ts`, `validation.test.ts`, `workspace-time.test.ts`, `vault-data.test.ts` |
| Home · `home-dashboard.tsx` | `vault/data.ts` selects finished entries by local start date. Each month and year summary pairs `summarizeWork` with `summarizeProjectTime` in `dashboard.ts` so the cards can switch periods independently. Calendar dates come from `tax-reminders.ts`. | `dashboard.test.ts`, `vault-data.test.ts` |
| Profile, clients and projects · `business-profile.tsx`, `workspace/directory.tsx`, `forms.tsx` | `vault/data.ts`, `vault/workspace.ts`, `profile-history.ts` and `billing.ts` resolve dated settings and currency-specific rates. | `billing.test.ts`, `tax-history.test.ts`, `vault-data.test.ts`, [project filters](../tests/browser/projects-browser.ts) |
| Invoicing · `invoices.tsx`, `invoice-review.tsx`, `invoice-delivery.tsx`, `invoice-email.tsx`, `invoice-email-history.tsx` | `vault/invoices.ts` uses `invoices.ts`, `vat.ts`, `invoice-issue.ts` and `invoice-adjustment.ts` to reserve time, freeze documents and number corrections. [Original PDFs](#original-invoice-pdfs) use `vault/invoice-pdfs.ts`. [Email drafts](#invoice-email-drafts) use `invoice-email.ts`. [Confirmed sends](#confirmed-invoice-sends) use `invoice-send.ts` and `invoice-mail-server.ts`. [Delivery reports](#delivery-events-and-acknowledgements) use `invoice-events.ts`. [Manual sends](#invoice-delivery-records) use `invoice-delivery.ts`. | `invoice-send.test.ts`, `invoice-mail-server.test.ts`, `invoices.test.ts`, `invoice-issue.test.ts`, `invoice-adjustments.test.ts`, `invoice-delivery.test.ts`, `invoice-pdfs.test.ts`, `invoice-email.test.ts`, `vat.test.ts` |
| Bank imports · `bank.tsx`, `statement-import.tsx` | `bank-csv.ts` maps with `import-profiles.ts`. `bank.ts` pairs overlaps. `vault/bank-imports.ts` resolves accounts, checks the preview and saves [import history](../src/lib/import-history.ts). | `bank.test.ts`, `imports.test.ts`, `bank-operations.test.ts` |
| Reconciliation · `bank-tax.tsx`, `direct-classification.tsx`, `bank-split.tsx` | `bank-workflow.ts` handles navigation and direct previews. `vault/bank-classifications.ts` assigns rows and releases personal shares. `ledger-validation.ts` checks allocations and [refund links](#customer-refund-links). | `bank-workflow.test.ts`, `accounting.test.ts`, `invoice-refunds.test.ts` |
| Expense matches · `expense-matches.tsx`, `expense-payments.tsx` | `expense-links.ts` proposes payment links. `linkBills` in `vault/bank-expenses.ts` rechecks `bill-pairs.ts` suggestions against the remaining debit. | `expense-draft.test.ts`, `bill-pairs.test.ts` |
| Invoice payments · `incoming-payment.tsx`, `bank-links.tsx` | `incoming-payment.ts` prepares a command. `vault/bank-sales.ts` splits plain EUR credits, records full receipts and reverses one payment at a time. `ledger.ts` tracks outstanding amounts. | `bank-workflow.test.ts`, `receivables.test.ts`, `external-invoice.test.ts`, `bank-operations.test.ts` |
| Purchases · `expenses.tsx`, [expense editor](#expense-editor) | `expense-draft.ts` applies edits. `expense-review.ts` evaluates the draft. `vault/bank-expenses.ts` saves or deletes bills with assets and payments. `vault/receipts.ts` handles originals. | `expense-draft.test.ts`, `accounting.test.ts`, `receipts.test.ts`, `category-search.test.ts` |
| Currency · `payment-conversion.tsx`, `recorded-sale.tsx` | `payment-conversion.ts` checks evidence. `exchange.ts` computes settlement. `accounting/2026/currency.ts` checks both currencies, selects monthly or daily VAT evidence and values full conversions into EUR and their linked fees. `vault/bank-payments.ts` records the fee and its payment. | `payment-conversion.test.ts`, `sterling.test.ts`, [currency pairs](../tests/unit/settlement-currencies.test.ts), [rates and fees](../tests/unit/foreign-settlements.test.ts) |
| Tax review · `recorded-sale.tsx`, `expenses/expense-editor.tsx` | `sale-review.ts` previews the proposed payment order. `vault/bank-tax-review.ts` confirms and reopens records. A payment date change calls `reconcileInstalments` in `vault/bank-payments.ts`. | `tax-history.test.ts`, `bank-workflow.test.ts`, `bank-operations.test.ts` |
| [Accounting](#accounting-calculations) · `finance-controls.tsx`, `expenses/expense-review.tsx` | `accounting/2026/expenses.ts` and `income.ts` preview postings. `accounting/reporting.ts` groups confirmed amounts and retains source contributions. | `accounting-arithmetic.test.ts`, `accounting.test.ts`, `receivables.test.ts`, [annual cases](../tests/annual/annual.test.ts) |
| EÜR and VAT · `taxes.tsx` | `tax-rules.ts` selects a release. `accounting/2026/forms.ts` applies its mappings. `tax-overview.ts` separates yearly and periodic estimates, pending work and worksheet-only inputs. | `tax-history.test.ts`, `tax-overview.test.ts`, `vat-period.test.ts`, [sale periods](../tests/unit/sale-vat-period.test.ts), [edge cases](../tests/annual/edge-cases/edge.test.ts) |
