# Codebase review and follow-up priorities

Reviewed 25 December 2026 against the development version with payload format 8 and tax rules DE-2026.2. The findings below describe the current behaviour. Proposed changes need their own decisions and tests. The [release plan](development-backlog.md#release-plan) tracks readiness for real data.

**Evidence.** The client edit and the VAT period choice were reproduced in a browser with simulated routing and storage. The other worked examples were exercised through TypeScript functions in memory with fictional fixtures. UI reachability may vary. Other findings come from reading the implementation and tests. Tax, security and recovery still require independent review.

## P0 · Resolve before relying on the figures or storing real records

### Confirmed lost edit in two tabs

**Saving an old client form can silently undo a newer change.** Reproduced with two isolated browser tabs rendering [WorkspaceApp](../src/components/workspace-app.tsx), the actual [vault client](../src/lib/vault/client.ts) and an in-memory encrypted store that checks the expected revision. Routing and HTTP storage were simulated.

1. Open the same client in both tabs at revision 1. Edit the notes in tab A.
2. Rename the client in tab B and save. Revision 2 contains the new name.
3. Wait until tab A's client list shows the new name. The open form still contains the original name.
4. Save the note in A. Revision 3 contains the new note **and the old name**. Both saves report success.

[ClientForm](../src/components/forms.tsx) submits every field from the older dialog. Refresh has already loaded revision 2, so the conditional write succeeds. [save-client](../src/lib/vault/workspace.ts) has no check against the client originally opened.

**First follow-up** — Add a two-tab regression test with and without background refresh. Preserve both changes or surface an explicit conflict while retaining unsaved input. Compare [draft version checks](../src/lib/vault/invoices.ts) and [transport conflicts](../tests/unit/vault-client.test.ts). Check project, profile and time forms for the same pattern.

### Financial decisions

1. **A December sale can be confirmed in Q1.** Start with `allocate(receivables([10000], [11900]), 0, 11900)` from [receivables](../tests/fixtures/receivables.ts). The service ends 1 December, issue is 2 December and payment is 10 December 2026. In Tax review open the €119 payment and select Q1 2026. [The period field](../src/components/vat-period-field.tsx) offers to return to the suggested Q4. **Complete tax review** still succeeds and saves 1 January as the period marker.

   [summary](../src/lib/accounting.ts) puts €100 at UStVA Kz 81 in Q1 and none there in Q4. EÜR retains the December payment. [taxOverview](../src/lib/tax-overview.ts) returns `incomplete: false`. [invoicePreview and directPreview](../src/lib/accounting-2026.ts) accept the selected date within the year. The GBP path restricts the month. [Period options](../src/lib/vat-period.ts) deliberately allow manual choices.

   **Next** — Treat this as a possible missing check. Establish which exceptions require a reason or block confirmation. Test ordinary sales, overrides, changes of frequency and restored decisions against [VAT period](../tests/unit/vat-period.test.ts) and [overview cases](../tests/unit/tax-overview.test.ts). Preserve legitimate differences between payment and VAT dates.

2. **Currency support depends on which side is foreign.** Reproduced with the same €119 invoice and a USD 130.90 credit on 10 December. Use [recordInvoiceReceipt](../src/lib/vault/bank-sales.ts) with a manual rate of 1.10 USD/EUR, same-day conversion and zero USD fee. Confirm for 2 December with no valuations. The EUR payment passes the ordinary sale checks, posts €100 plus €19 and leaves no pending review. [invoicePreview](../src/lib/accounting-2026.ts) selects the foreign path by payment currency. No separate foreign balance valuation follows from that confirmation.

   **Next** — Decide what the preview can claim for each invoice and bank currency pair. Test both directions, retained foreign balances, fees and reversals alongside [sterling](../tests/unit/sterling.test.ts). Have a tax professional review the [2026 line choices](accounting.md#confirming-a-gbp-receipt-in-2026), timing, reverse charge, assets and year-end rent against original documents and forms.

3. **Corrections lack a complete tax history.** [invoiceBalances](../src/lib/ledger.ts) can show credit after cancellation. [taxOverview](../src/lib/tax-overview.ts) treats any adjustment in the ledger as a reason for incompleteness, including an address correction, without narrowing by report year. The system has no filed snapshot or period lock. A live estimate can change after a correction or restore.

   **Next** — Decide the effect of each adjustment on each return. Trace a paid cancellation, a later refund, an address correction and a replacement across a year boundary. Compare the original, correction and net amount per source. Extend [adjustment tests](../tests/unit/invoice-adjustments.test.ts) before the [submission work](accounting.md#period-locks-and-corrections).

### Ownership, recovery and deployment

4. **A successful save spans several systems.** [The browser](../src/lib/vault/client.ts) can lose the response to a committed write. [The transaction](../src/app/api/vault/route.ts) commits inventory and ciphertext in MySQL, while the actual files live [on disk](../src/lib/vault/object-store.ts). An unlocked restore compares issued history. [Lost-key replacement](backups.md#if-every-key-is-lost) cannot do so. [Database setup](development.md#existing-databases) provides no general upgrade path.

   **Next** — Rehearse restoring matching SQL and file backups on a clean disposable host, including an older payload and failed uploads. Drop a save acknowledgement, reopen and check the number sequence before retrying. Compare original file digests, invoice history and yearly results. Add an upgrade and rollback procedure with measured recovery time. Start from [integration checks](../tests/integration/encryption-integration.ts) and [receipt tests](../tests/unit/receipts.test.ts).

5. **Account access and data access have different failure modes.** [Account hooks](../src/lib/auth.ts), [owner resolution](../src/lib/workspace.ts), [vault handlers](../src/app/api/vault/) and [browser key handling](../src/lib/vault/crypto.ts) must agree. The server delivers the script that runs while the data is readable. Session recovery alone cannot restore the key. Account metadata and exported plaintext have separate exposure.

   **Next** — Arrange independent review of first-owner enrolment, session revocation, origin checks, delivered scripts, local key wrapping, logs and deployment settings. Rehearse two isolated owners and mailbox recovery with a still-locked workspace. See the [security checklist](development-backlog.md#privacy-and-security-safeguards) and [authentication tests](authentication.md#implementation-and-verification).

## P1 · Add regression cases before extending the affected paths

| Finding | Evidence and next check |
| --- | --- |
| **Reversals omit later review changes from history.** | In the [two-instalment scenario](../tests/unit/bank-operations.test.ts), reversing the first €9.99 payment clears the second payment’s confirmation and rule. [reverseInvoicePayment](../src/lib/vault/bank-sales.ts) archives the reversed payment but omits the previous review of the later instalment. By comparison, [reconcileInstalments](../src/lib/vault/bank-payments.ts) archives affected confirmations after a date change. Immediate Undo restores both payments. Decide whether reversal history should also record each affected review. |
| **Clearing a missing classification reports success.** | Reproduced on 26 December 2026 through [bankWrite](../src/lib/vault/bank.ts). Send `classify` with `entry: null`, the current revision and a bank ID absent from the workspace. [classifyTransaction](../src/lib/vault/bank-classifications.ts) also accepts an existing row with no classification. Both return success and Undo, advance the revision and leave records and history unchanged. UI reachability is unverified. Decide whether a missing row should signal a conflict and whether a repeated clear should consume a revision. |
| **Restored draft amounts can disagree with their own saved rate.** | Reproduced by changing only `unitRateMinor` from 6000 to 6001 on the first line of [exampleBackup](../tests/fixtures/workspace-backup.ts). [parseWorkspaceBackup](../src/lib/workspace-backup.ts) accepts 6002, while [lineAmount](../src/lib/invoices.ts) gives 6003 for 3,601 seconds. [checkDocument](../src/lib/invoice-issue.ts) checks issued lines more strictly. Define how to flag historical inconsistencies before editing or issuing. Cover [older drafts](../tests/unit/workspace-backup.test.ts) without silently repricing history. |
| **A stopped timer can be too long to edit.** | Reproduced by starting 32 days back and stopping. [workspaceWrite](../src/lib/vault/workspace.ts) stores 2,764,800 seconds and the snapshot reopens. Changing only the description fails because [duration](../src/lib/validation.ts) caps manual entries and edits at 31 days. Separately, a two-hour manual entry ending one hour ahead adds 7,200 seconds to Reports and appears in the draft picker. [Home](../src/lib/vault/data.ts) shows zero ready and issue waits. Decide the long-timer policy and make the future-end distinction explicit in [workspace tests](../tests/unit/vault-data.test.ts). |
| **A second year needs more than a rules table.** | [accounting.ts](../src/lib/accounting.ts) re-exports 2026 functions and uses the reporting calculator for review when a year lacks a worksheet. [Taxes](../src/components/taxes.tsx) reads help and descriptions from `reportingRules`. [Exchange data](../src/lib/exchange.ts) fixes the URL, title and month keys to 2026. Test two years side by side, including old confirmations, January rent attributed to December, field help and missing rates. Follow [adding a tax year](accounting.md#adding-a-tax-year). |
| **Capacity is unmeasured.** | [refresh](../src/lib/vault/client.ts) fetches a whole envelope even at an unchanged revision. The workspace polls every 30 seconds and [Home](../src/components/home-dashboard.tsx) has a 60-second refresh. A bank save clones and validates a graph, then serializes and encrypts it. The [64 MiB plaintext](../src/lib/workspace-backup.ts) and [90 MiB request](../src/lib/vault/format.ts) limits do not establish comfortable use. Measure bytes, peak memory and latency with the [planned stress data](tax-year-testing.md#planned-stress-tests) before changing persistence. |

### Manual depreciation can be replaced

Reproduced on 26 December 2026 with [a draft test](../tests/unit/expense-draft.test.ts) and the pre-refactor code. A €119 gross furniture purchase on 20 March 2026 with €19 input VAT, full business use and eight-year straight-line depreciation shows €10.42 for the first year. Change just the bill date to 21 March. [patchExpense](../src/lib/expense-draft.ts) keeps the asset acquisition date but reapplies the low-value asset suggestion, drops the recorded source and changes the estimate to €100. This is a draft preview. Saving and tax confirmation are separate decisions.

**Follow-up** — Decide when to retain an explicit choice and when to ask for a new review. Check date, amount and VAT status edits on bills with several assets. Merely hiding a manual field by switching methods already preserves its value.

## P2 · Improve readability in small, tested steps

Reviewed again on 26 December 2026. The [drawer decision table](testing.md#finance-drawer-decisions) and [module index](architecture.md#module-index) now separate preview rules from UI state and independent validation. Components call [typed local operations](../src/lib/vault/local.ts). The underlying dispatcher still uses JSON and local responses to preserve queue, CSV and error behaviour.

**Remaining review points** include the size of [the bank chooser](../src/components/bank-tax.tsx), response types outside bank saves and [order-sensitive comparisons](architecture.md#comparing-saved-records). A reordered issue request can fail even with equivalent fields. Decide whether to accept that input separately from the rule protecting the order of issued invoice lines. The financial and stale-edit findings above remain open.

## P3 · Simplify the expense editor

The [expense sections](architecture.md#expense-editor) share a single parent draft. [Draft and drawer checks](testing.md#reviewing-the-drawer-and-workspace) cover rounding, mixed VAT, evidence and temporary field visibility. The [manual depreciation finding](#manual-depreciation-can-be-replaced) remains open.

## Remaining documentation gaps

The [map](architecture.md), [rule index](business-rules.md) and [worked traces](CODEBASE_READING_GUIDE.md) explain the current paths. Future evidence belongs with the feature it verifies. Record decisions on the flagged dates and currencies alongside the year rules, a tested database upgrade and joint restore procedure in the operational guides, and independent form checks and measured limits with the [annual test plan](tax-year-testing.md). Retire findings as decisions and tests replace them.
