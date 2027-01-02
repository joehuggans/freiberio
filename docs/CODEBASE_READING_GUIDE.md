# Codebase reading guide

The fastest route into Freiberio is to follow one save, then one cent. First find where a change becomes durable. Then establish why a payment can clear an invoice and still contribute nothing to a tax worksheet.

Allow about five hours for the first pass, split across the sessions below. Times include reading selected tests. Use the [architecture diagrams and module index](architecture.md) as a map and the [business rules](business-rules.md) for worked calculations. All examples use fictional data. No database or real keys are needed for the unit tests.

## How to read

- **Read** the named functions and the failure branches around them. **Skim** means follow imports, props and return types. Skip styling, icons, generated Prisma code, lockfile contents and most JSX on the first pass.
- Paths in commands start at the repository root. In the source, `@/` starts at `src/`. Use symbol search within the linked file. A local action such as `reviewSale` is a string in a dispatch branch, so search for the quoted string.
- With Node 24 and dependencies installed, run a small slice alongside a session. The [testing guide](testing.md) separates in-memory tests, annual replays and checks needing local services.

```sh
node --import tsx --test tests/unit/vault-client.test.ts
node --import tsx --test tests/unit/receivables.test.ts tests/unit/sterling.test.ts
npm run test:annual -- --year=2026 --profile=architect
```

## Reading sessions

### 1. Find the entry points · 15 min

Read [src/app/page.tsx](../src/app/page.tsx), `src/app/(workspace)/bank/page.tsx` and [WorkspacePage](../src/components/workspace-page.tsx). Skim [RootLayout](../src/app/layout.tsx) and [routes.ts](../src/lib/routes.ts). Follow the redirect through [the sign-in page](../src/app/signin/page.tsx). On the signed-in path stop at `EncryptionGate`. Compare [routing integration](../tests/integration/routing-integration.ts) with [navigation tests](../tests/unit/navigation.test.ts).

- [ ] Explain which code can redirect an anonymous visitor and why a signed-in request for an unknown invoice ID reaches the gate before a local 404.

### 2. Establish the owner · 25 min

Read [schema.prisma](../prisma/schema.prisma) from `User` to `Workspace`, [getWorkspace](../src/lib/workspace.ts) and the hooks in [auth.ts](../src/lib/auth.ts). Follow `confirmedRegistration` in [registration.ts](../src/lib/registration.ts) and `canSendSignInEmail` in [auth-policy.ts](../src/lib/auth-policy.ts) through link request and redemption. Inspect `setAccountPassword` in [account-password.ts](../src/lib/account-password.ts) for the row lock and session revocation. Follow [AccountPage](../src/app/account/page.tsx) to see how [AccountAccess](../src/components/account-access.tsx) opens in Settings or on its own while locked. Compare the [Settings browser checks](../tests/browser/settings-history-browser.ts).

Read [registration tests](../tests/unit/registration.test.ts) for blocked paths and [passkey tests](../tests/browser/passkeys-browser.ts) for account recovery. Use the [account guide](authentication.md) for the sole-owner procedure. Skip running operational reset commands.

- [ ] Identify what exists before mailbox verification, what enforces first-owner exclusivity, and what account recovery can replace even without a decryption key.

### 3. Follow a save across the trust boundary · 35 min

Read `readStatus`, `enable` and `unlock` in [encryption-gate.tsx](../src/components/encryption-gate.tsx), then [format.ts](../src/lib/vault/format.ts) and [crypto.ts](../src/lib/vault/crypto.ts). Compare `context`, `dataKey`, `wrapRecoveryKey` and `decryptWorkspace`. Trace [the complete save and reopen](#6-save-lock-and-reopen-a-financial-record). Start with [the local request types](../src/lib/vault/local.ts). Inspect `workspaceRequest`, `sequential`, `refresh`, `save` and `lockVault` in [vault/client.ts](../src/lib/vault/client.ts) against [GET and PUT](../src/app/api/vault/route.ts).

Read [crypto tests](../tests/unit/vault-crypto.test.ts) and [transport tests](../tests/unit/vault-client.test.ts). Compare a rejected PUT with the [two-tab regression](codebase-review.md#confirmed-lost-edit-in-two-tabs). Find the refresh between opening and submitting the form. Why can [checkForm](../src/lib/vault/form-conflicts.ts) reject an edit without a PUT? Skim [setup tests](../tests/unit/vault-setup.test.ts) for malformed status and key verification.

Use the [local dispatch decision](architecture.md#local-dispatch-decision) to trace a second case. Pause a read, queue a client edit and follow the [lock and reopen example](codebase-review.md#queued-edits-across-a-lock). Follow `writeLocal` → `sequential` → `current(epoch)` in [the vault client](../src/lib/vault/client.ts). Identify what the queue captures before it waits. Compare a 401 for a retired session with a current 401 in `serverJson`.

- [ ] Locate the origin, owner, key and revision checks. Distinguish an empty workspace, a failed read, a rejected save and a lost response.

### 4. Reconstruct the data model · 35 min

Read `workspaceBackupSchema` and `parseWorkspaceBackup` in [workspace-backup.ts](../src/lib/workspace-backup.ts), then `ledgerSchema`, `indexLedger` and `invoiceBalances` in [ledger.ts](../src/lib/ledger.ts). Compare [finance and validateLedger](../src/lib/ledger-validation.ts). Follow one payment ID to its allocation, match and conversion. Skim [receipts.ts](../src/lib/vault/receipts.ts) for the independent file inventory and [backups](backups.md) for replacement rules.

Read [broken graph cases](../tests/unit/workspace-backup.test.ts), [file bundle tests](../tests/unit/receipts.test.ts) and the restore case in [invoice adjustments](../tests/unit/invoice-adjustments.test.ts).

- [ ] Explain why a valid encrypted envelope can still contain an unacceptable snapshot, and why a valid snapshot alone cannot restore attachments.

### 5. Price work and freeze an invoice · 35 min

Start with a [32-day timer](codebase-review.md#editing-a-stopped-timer). Follow `EntryForm` in [forms.tsx](../src/components/forms.tsx) through [inputTimestamp](../src/lib/types.ts) to `edit-entry` in [vault/workspace.ts](../src/lib/vault/workspace.ts). Compare [timerSeconds and duration](../src/lib/validation.ts). In the [workspace tests](../tests/unit/vault-data.test.ts), explain why a future end can appear in the draft picker while Home shows no ready time.

Read [billing.ts](../src/lib/billing.ts) for `effectiveRate`, [invoices.ts](../src/lib/invoices.ts) for `exactTrackedSeconds` and `lineAmount`, and [vat.ts](../src/lib/vat.ts) for `calculateVat`. Start at `beginReview` in [Invoices](../src/components/invoices.tsx). Compare a saved draft read with `previewInvoice` in [vault/invoices.ts](../src/lib/vault/invoices.ts). Trace `issue-preview` through `reviewedDraft` to the issue checks shared with saved drafts in `invoicesWrite`. Compare [prepareDocument and checkDocument](../src/lib/invoice-issue.ts) with [prepareAdjustment](../src/lib/invoice-adjustment.ts). Skim the nested `issue` handler in [InvoiceReview](../src/components/invoice-review.tsx) and [renderInvoice](../src/lib/invoice-pdf.ts).

Read [line arithmetic](../tests/unit/invoices.test.ts), [VAT cases](../tests/unit/vat.test.ts) and [issuance conflicts](../tests/unit/invoice-issue.test.ts). Compare the [notes-only saves](../tests/unit/vault-data.test.ts) with the [restored draft example](codebase-review.md#restored-draft-prices). Explain why the list and editor can show different totals before a save. Check reuse of source time on replacements. In the [comparison rules](architecture.md#comparing-saved-records), explain why moving the number field is harmless but moving a notice can block issue.

Follow [stageInvoicePdf](../src/lib/vault/invoice-pdfs.ts) from [workspaceRequest](../src/lib/vault/client.ts) through `upload`, `openFile` and `save`. In [the PDF tests](../tests/unit/invoice-pdfs.test.ts), find the point at which a failed upload stops the number being consumed. Compare the number, logical file ID, storage ID and digest before and after restore.

Follow **Prepare email** from [InvoiceDelivery](../src/components/invoice-delivery.tsx) through [the dialog](../src/components/invoice-email.tsx) to [invoiceEmailFile](../src/lib/invoice-email.ts). Check how the [browser tests](../tests/browser/invoice-email-browser.ts) compare the attachment with the PDF for the selected number.

Trace **Mark as sent** to `recordDelivery` in [vault/invoices.ts](../src/lib/vault/invoices.ts). Read [validDeliveryChange](../src/lib/invoice-delivery.ts) alongside the [retry tests](../tests/unit/invoice-delivery.test.ts). Explain why clearing a mark still leaves a previous record ID.

Trace **Review email** and **Send email** through [sendInvoiceEmail](../src/lib/vault/client.ts), [the reservation](../src/app/api/vault/route.ts) and [the mail handler](../src/app/api/invoice-mail/route.ts). Compare [lost responses](../tests/unit/invoice-send.test.ts) with [competing submissions](../tests/integration/invoice-mail.ts). Find the only request carrying the readable attachment and the point where a retry becomes a status check.

Follow an [SES event](smtp.md#invoice-delivery-events) from the [event route](../src/app/api/invoice-mail/events/route.ts) through [recordProviderEvent](../src/lib/invoice-events.ts) and [refreshDeliveries](../src/lib/vault/client.ts). Compare [deliveryState and preservesAttempt](../src/lib/invoice-send.ts) with the [out-of-order tests](../tests/unit/invoice-send.test.ts). Explain why a bounce on a first send can appear after a second send was delivered.

Compare [recording a reply](../src/components/invoice-email-history.tsx) with [editing a manual send](../src/components/invoice-delivery.tsx). Trace `recordReply` and `recordDelivery` through the [local writer](../src/lib/vault/invoices.ts) and the [backup tests](../tests/unit/invoice-pdfs.test.ts). Identify which dates the mail provider can supply and which only the sender enters.

- [ ] Find where a draft reserves time, where an issued snapshot fixes the language and number, and why a failed issue must leave both the number and time available in their prior state.

### 6. Reconcile a statement · 30 min

Follow [Wise import](#1-import-a-wise-csv) and [invoice payment](#2-reconcile-a-credit-against-an-invoice). Read `bankWrite` and `applyChange` in [vault/bank.ts](../src/lib/vault/bank.ts). Follow `classifyTransaction` and `releasePersonalShare` in [bank-classifications.ts](../src/lib/vault/bank-classifications.ts) to see how a split changes the available balance. Skim the [command schemas](../src/lib/vault/bank-commands.ts) using the [command table](testing.md#bank-operation-regression-tests). Trace the revision from [beginBankChange](../src/lib/vault/bank-ledger.ts) through a stale retry and Undo in the [bank operation tests](../tests/unit/bank-operations.test.ts).

Compare [initialBankTask, bankNavigation and classificationReview](../src/lib/bank-workflow.ts) with the [bank workflow tests](../tests/unit/bank-workflow.test.ts). Skim the [direct form](../src/components/direct-classification.tsx). Trace one Back action and one change to an existing personal share. Use the [repeated clear](codebase-review.md#clearing-a-missing-classification) to explain why an edit can fail even with the current revision.

- [ ] Explain the difference between a duplicate, a suggested match, an allocated payment and a confirmed posting. Predict what reversing only the second allocation changes.

### 7. Check currency and purchases · 40 min

Follow [GBP settlement](#3-convert-gbp-to-eur) and [expense entry](#4-record-an-expense). Start with [ratio](../src/lib/accounting/calculations/rounding.ts) and [distribute](../src/lib/accounting/calculations/allocation.ts) alongside [their tests](../tests/unit/accounting-arithmetic.test.ts). Check why the empty list behaves differently for zero paid and one cent. Trace one split from [impact](../src/lib/accounting/2026/items.ts) through [cumulativeShares](../src/lib/accounting/2026/euer.ts). Compare an ordinary purchase with [assetDeduction](../src/lib/accounting/2026/depreciation.ts) and the residual balances in [accounting.test.ts](../tests/unit/accounting.test.ts).

Compare [exchange.ts](../src/lib/exchange.ts) with [foreignSalePreview](../src/lib/accounting/2026/currency.ts). Use [conversion tests](../tests/unit/payment-conversion.test.ts) for the bank amount and [sterling tests](../tests/unit/sterling.test.ts) for the dated tax amounts.

Spend the last 10 minutes on [the expense editor](architecture.md#expense-editor). Read `ExpenseEditor` and [the draft tests](../tests/unit/expense-draft.test.ts) together. Trace `ExpenseItem` → `expenseItemChange` → `patchExpense` → `expenseReview`. Skim the markup. Follow the [bill date correction](codebase-review.md#manual-depreciation-can-be-replaced) through [startingExpenseDraft and updateExpenseAsset](../src/lib/expense-draft.ts). Compare an untouched suggestion with a saved method. At [expenseCommand](../src/lib/expense-review.ts), identify what survives a save while the asset needs review.

- [ ] Explain which changes affect only the display, which require a save and which invalidate a tax confirmation.

- [ ] Reconcile the gross receipt, difference, fee and net credit. Explain how an unpaid bill can affect VAT and where the second instalment gets its rounding cent.

### 8. Audit a worksheet · 40 min

Follow [EÜR generation](#5-trace-a-2026-eür-worksheet). Skim the [public exports](../src/lib/accounting.ts). Compare [release selection](../src/lib/tax-rules.ts) with [calculator selection](../src/lib/accounting/calculators.ts). Read [reporting.ts](../src/lib/accounting/reporting.ts) and [tax-overview.ts](../src/lib/tax-overview.ts) closely. Check one line in [2026 rules](../src/lib/accounting/2026/rules.ts) against the [form sources](accounting.md#form-definitions-and-assumptions). Compare [tax history](../tests/unit/tax-history.test.ts) and [overview tests](../tests/unit/tax-overview.test.ts). Inspect the [dated profile reader](../src/lib/profile-history.ts) and [VAT period tests](../tests/unit/vat-period.test.ts) when dates disagree.

- [ ] Explain why the pending count can differ from the unclassified count, why an incomplete estimate can have amounts and why an unsupported year has none.

### 9. Verify a year independently · 25 min

Start at [annual.test.ts](../tests/annual/annual.test.ts). Compare the [architect calendar](../tests/annual/professions/architect.yaml) with its [expected journal](../tests/annual/professions/architect-expected.yaml), [2026 inputs](../tests/annual/years/2026.yaml) and [expected overrides](../tests/annual/years/2026-expected.yaml). Follow [replay](../tests/annual/replay.ts) into [runScenario](../tests/annual/run-scenario.ts). Inspect `Practice.save`, `Practice.importCsv` and `Practice.restore` in [practice.ts](../tests/annual/practice.ts). Read `compareFields`, `compareSources` and `yearChecks` in [checks.ts](../tests/annual/checks.ts). Skim the [edge suite](../tests/annual/edge-cases/edge.test.ts).

- [ ] Find the expected amount for a month before looking at the calculator. Identify which checks would catch two errors that cancel out in annual profit. Distinguish the [browser replay](testing.md#accounting-regression-coverage) from real HTTP persistence.

### 10. Return to the UI · 25 min

1. Skim `renderScreen` in [WorkspaceApp](../src/components/workspace-app.tsx) and the [screen map](architecture.md#workspace-screens). Read `refresh` and `mutate` in [useWorkspaceData](../src/components/workspace/use-workspace-data.ts). Follow a client from [Directory](../src/components/workspace/directory.tsx) through [WorkspaceDialogs](../src/components/workspace/workspace-dialog.tsx) to [ClientForm](../src/components/forms.tsx). Compare the two conflicts and the deliberate retry in [checkWorkspace](../tests/browser/workspace-browser.ts). Then follow `acceptSection` in [BusinessProfileForm](../src/components/business-profile.tsx) and [the conflict tests](../tests/unit/form-conflicts.test.ts). Which fields does a refresh replace while the editor is open?
2. Follow [TimeEntryBar](../src/components/time-entry-bar.tsx) through [manualInterval](../src/lib/manual-time.ts) to [workspaceWrite](../src/lib/vault/workspace.ts). Trace a date from [ReportFilters](../src/components/workspace/report-filters.tsx) through [useWorkspaceView](../src/components/workspace/use-workspace-view.ts) and [workspaceQuery](../src/lib/workspace-time.ts) to `workspaceRead`. Use [checkTrackerRollover](../tests/browser/workspace-browser.ts) to trace how [the clock](../src/components/workspace/use-workspace-clock.ts) advances Tracker totals at local midnight without moving a report date. Compare [the totals](../src/components/workspace/time-summary.tsx) with [one page](../src/components/workspace/time-entries.tsx). Read [date and selection tests](../tests/unit/workspace-time.test.ts) and [workspace tests](../tests/unit/vault-data.test.ts).
3. Compare `ReportEntries` and `TrackerEntries`. Which one gives [TimeEntryRow](../src/components/workspace/time-entry-row.tsx) editing controls? In Tracker’s [TimeSelection](../src/components/workspace/time-selection.tsx), compare a bulk status change with the stricter `invoiceSelectionClient` check before [stageInvoiceEntries](../src/lib/vault/client.ts). Read [checkReports and checkTrackerSelection](../tests/browser/workspace-browser.ts) together.
4. Trace the two `PeriodSwitch` controls in [Home](../src/components/home-dashboard.tsx) back to the month and year summaries in [vault/data.ts](../src/lib/vault/data.ts). Compare how [summarizeProjectTime and summarizeWork](../src/lib/dashboard.ts) use the same completed entries. Check why a sixth project can affect Home’s five bars in the [dashboard tests](../tests/unit/dashboard.test.ts). Skim [navigation guards](../src/components/navigation.tsx), [language state](../src/components/language-provider.tsx) and [catalogue checks](../tests/unit/i18n.test.ts).

- [ ] Explain why a stale revision can be rejected while a refreshed tab can still overwrite another tab's changes.
- [ ] Predict what survives navigation, reload, language switching and manual lock. Explain why Home, Reports, an invoice and EÜR can all show different amounts for the same work.

## Walkthroughs

For the first four traces, follow the same save path after the editor. `useFinanceDialogs` in [finance-dialogs.tsx](../src/components/finance-dialogs.tsx) shares [useFinance](../src/components/finance-controls.tsx) across Bank, Expenses and Taxes. Its `save` passes a `BankRequest` and any files to [saveBankCommand](../src/lib/vault/local.ts). Follow the **local** path `/api/bank` into [workspaceRequest](../src/lib/vault/client.ts). [writeData](../src/lib/vault/data.ts) delegates to [bankWrite](../src/lib/vault/bank.ts), which validates the command, clones the snapshot, applies it and revalidates the graph. Trace how `previousLedger` supplies the Undo data and why `validatedLedger` must keep its object identity. The [sixth walkthrough](#6-save-lock-and-reopen-a-financial-record) follows the resulting encrypted write. Unit tests that call `writeData` directly end before that write.

### 1. Import a Wise CSV

1. Start at `load` in [StatementImport](../src/components/statement-import.tsx) with [wise-history.csv](../tests/fixtures/wise-history.csv). Follow `readStatement`, `detectFormat` and `suggestMapping` in [bank-csv.ts](../src/lib/bank-csv.ts). [profileChoices and applyProfile](../src/lib/import-profiles.ts) can reuse column names and the destination account.
2. Select EUR as the balance currency. In `mapStatement`, `historyLeg` selects the completed internal credit on 2 March 2026. Expect **7,761 euro cents** and an original amount of 6,600 pence. Selecting GBP instead gives debits of 6,610 and 400 pence. The first includes the source fee. The cancelled row drops out. Compare the signed amounts from [wise-balance.csv](../tests/fixtures/wise-balance.csv).
3. Inspect `previewImport`, `pairRows` and `resolvedImport` in [bank.ts](../src/lib/bank.ts). Exact repeats consume one saved occurrence. Ambiguous pairs require a decision tied to the incoming index and saved ID. A reused account-scoped ID with different facts is an error.
4. `confirm` submits `import` with expected indices. In [bank-imports.ts](../src/lib/vault/bank-imports.ts), follow `importStatement` into `resolveAccounts`. The writer resolves account IDs before recomputing the preview and checking the exact indices. A file import saves rows, [a batch receipt](../src/lib/import-history.ts) and any chosen profile in payload version 8. The original CSV stays outside the workspace.
5. In `undoImport`, check which IDs the batch owns. Explain why skipping a duplicate on import protects that row when the later batch is undone.

**Check** [imports.test.ts](../tests/unit/imports.test.ts) for both balances and Undo, then [bank.test.ts](../tests/unit/bank.test.ts) for overlapping statements in either order. The annual helper `Practice.importCsv` omits the filename and skips the UI batch receipt path.

### 2. Reconcile a credit against an invoice

1. Use [receivables.ts](../tests/fixtures/receivables.ts) with a €500 net invoice at 19% and credits of €238 and €357. Follow [Classification](../src/components/bank-tax.tsx) to [Incoming](../src/components/incoming-payment.tsx). Inspect `incomingOptions` and `incomingPayment` in [the matching logic](../src/lib/incoming-payment.ts). Matching a plain EUR credit to issued invoices sends `allocate` to [allocateInvoicePayments](../src/lib/vault/bank-sales.ts).
2. Look at `bankBalances` and `invoiceBalances` in [ledger.ts](../src/lib/ledger.ts). The first guards available bank money. The second guards outstanding invoice value. `addInvoicePayment` writes a payment, allocation and match for each share. The caller adds an unconfirmed conversion for its tax review, even in EUR. After the first save €357 remains due. After both saves the invoice is settled and the issued record is unchanged.
3. In [RecordedSale](../src/components/recorded-sale.tsx), compare the [draft preview](../src/lib/sale-review.ts) with the command that confirms the receipt and derived VAT date via [reviewSale](../src/lib/vault/bank-tax-review.ts). [validateLedger](../src/lib/ledger-validation.ts) checks the confirmed sale against [invoicePreview](../src/lib/accounting/2026/income.ts). Only reviewed shares enter [summary](../src/lib/accounting/reporting.ts). In [reconcileInstalments](../src/lib/vault/bank-payments.ts), compare `invoiceBalances(...).before(paymentId)` for both payment orders. This is the `amountPreviouslyPaid` used to calculate the next share of invoice VAT.
4. Follow [ReverseSale](../src/components/bank-links.tsx) to [reverseInvoicePayment](../src/lib/vault/bank-sales.ts). A grouped credit needs a payment ID to pick one match. Find the balance snapshot taken before detaching the payment. In [reopenChangedInstalments](../src/lib/vault/bank-payments.ts), explain why the other invoice keeps its confirmation. Compare the `reverse` and `reopen` history payloads under one revision in [bank-operations.test.ts](../tests/unit/bank-operations.test.ts).
5. Contrast unlinking with cancelling a paid invoice. Follow `adjust` in [invoicesWrite](../src/lib/vault/invoices.ts) through `invoiceBalances` to [taxOverview and annualBalance](../src/lib/tax-overview.ts). Use [invoice-adjustments.test.ts](../tests/unit/invoice-adjustments.test.ts) to explain why an address correction leaves the annual balance available while cancellation withholds it. Check which source supplies the December VAT.
6. In [RefundMatch](../src/components/direct-classification.tsx), select the original invoice for a €119 refund. Follow `refundInvoiceId` into [classifyTransaction](../src/lib/vault/bank-classifications.ts) and [validateLedger](../src/lib/ledger-validation.ts). Trace [refundLimits](../src/lib/invoice-refunds.ts) for the [three dates](accounting.md#matching-a-customer-refund). Use [invoice-refunds.test.ts](../tests/unit/invoice-refunds.test.ts) to explain why €595 received can mean €476 credit remaining, why a reference alone changes nothing and what happens if a receipt moves to a later date.

**Check** [receivables.test.ts](../tests/unit/receivables.test.ts) for partial settlement, excess, grouped reversal and changed dates. [External invoices](../tests/unit/external-invoice.test.ts) use the separate full-payment path.

**Check the reporting period.** In [sale-vat-period.test.ts](../tests/unit/sale-vat-period.test.ts), follow the €119 December payment through [invoiceTiming](../src/lib/accounting/2026/sale-timing.ts), `saleReview` and `taxOverview`. Compare Kz 81 in Q1 and Q4, annual Kz 177 and the EÜR receipt date. Restore the [old Q1 decision](codebase-review.md#vat-reporting-periods). Explain why the backup opens but the sale stays out of totals, how reconfirmation preserves the match, and why changing [frequency](../src/lib/profile-history.ts) cannot move the payment.

### 3. Convert GBP to EUR

Use the fictional `match` and `review` helpers in [sterling.test.ts](../tests/unit/sterling.test.ts). Separate the payment on 5 December, conversion on 10 December and EUR statement booking on 12 December 2026.

1. [conversionTerms](../src/lib/payment-conversion.ts) distinguishes an unknown fee, a confirmed zero and a positive charge. Follow [settlement](../src/lib/exchange.ts). £1,000 at 1.16 EUR/GBP is €1,160 before fees. Exchanging £995 after a £5 fee gives **€1,154.20**. A €5.80 fee after conversion gives the same credit.
2. `Incoming` sends `receipt` to [recordInvoiceReceipt](../src/lib/vault/bank-sales.ts). Follow `resolveReceiptInvoice` for an issued or external invoice. Verify the entire invoice is outstanding, then compare the gross invoice amount with the net amount matched to the statement. [recordFee](../src/lib/vault/bank-payments.ts) creates a paid expense with method `conversion`. No second bank debit is consumed. A provisional net ratio with an unknown fee leaves the sale pending.
3. In [reviewSettlement and saleReview](../src/lib/sale-review.ts), compare the saved values with `suggestedSaleRates`. Check what `command(false)` saves before confirmation. Delayed conversion needs a separate receipt valuation. Follow `reviewSale` into [foreignSalePreview](../src/lib/accounting/2026/currency.ts). Trace the €10 gain from `proceedsBeforeFee` (€1,160) minus `receiptValue` (€1,150). The separate VAT quote of 0.8 GBP/EUR gives a `vatBase` of €1,250 for this export.
4. Confirm the eligible fee separately with evidence. For this fixture, €1,150 + €10 − €5.80 gives €1,154.20 profit. Follow `conversionLeg` in [ledger.ts](../src/lib/ledger.ts) for later source-account transfers with no extra posting.
5. In [converted-receipt.ts](../tests/fixtures/converted-receipt.ts), the same 100,000 minor units mean USD 1,000, JPY 100,000 or KWD 100.000. Compare [their fees and VAT evidence](../tests/unit/foreign-settlements.test.ts). Trace `requiresDailyVatRate` through [saleReview](../src/lib/sale-review.ts) to [DailyVatDate](../src/components/sale-vat.tsx). Why does `matchesVatQuoteDate` reject a different day in the same month for KWD?
6. Change direction in [foreign-credit.ts](../tests/fixtures/foreign-credit.ts). A €119 invoice clears against $130.90. Follow [supportsSettlement](../src/lib/accounting/2026/currency.ts) through [invoicePreview](../src/lib/accounting/2026/income.ts) to the pending bank source in [summary](../src/lib/accounting/reporting.ts). Compare an old confirmation with a new match in [settlement-currencies.test.ts](../tests/unit/settlement-currencies.test.ts). Both balances reconcile. Neither sale enters the worksheets.

**Check** [payment-conversion.test.ts](../tests/unit/payment-conversion.test.ts) for unresolved fees and rate direction. The [2026 valuation assumptions](accounting.md#settlement-currencies-in-2026) need human review.

### 4. Record an expense

1. Start at [Expenses](../src/components/expenses.tsx) → `newExpense` in [ledger.ts](../src/lib/ledger.ts) → [ExpenseEditor](../src/components/expenses/expense-editor.tsx). Follow `startingExpenseDraft` and `patchExpense` in [expense-draft.ts](../src/lib/expense-draft.ts). Inspect the `ExpenseDraft` containing an expense, assets and payments with [proposed bank links](../src/lib/expense-links.ts). Compare `expenseAllocations` with `progress`. Payment status and bank matching answer different questions.
2. Use the €19.98 gross office purchase in [accounting.test.ts](../tests/unit/accounting.test.ts). Trace [expensePreview](../src/lib/accounting/2026/expenses.ts) with regular VAT status, full business use, reviewed invoice, evidence and valid dates. Compare [expenseVatDay](../src/lib/accounting/2026/vat.ts) with [postExpensePayments](../src/lib/accounting/2026/euer.ts). Two €9.99 payments split into €8.40 cost plus €1.59 input VAT, then €8.39 plus €1.60. The VAT worksheet gets €3.19 once in the eligible period.
3. Add a second line in [ExpenseItems](../src/components/expenses/expense-items.tsx). Compare `addExpenseItem` with `removeExpenseItem`. A split retains the entered bill total. When removal leaves a single line, its gross becomes the bill total. Check how [ExpenseVat](../src/components/expenses/expense-vat.tsx) responds when only one item needs a reporting period.
4. Compare `expenseReview`, `expenseChanges` and `expenseCommand` in [expense-review.ts](../src/lib/expense-review.ts). The form submits `expense` with the ledger revision and confirmation choice. [Queued files](../src/components/expenses/expense-evidence.tsx) travel separately. The client handles files before the ledger edit. In [saveExpense](../src/lib/vault/bank-expenses.ts), follow the old draft through `detachForEdit` and `saveExpensePayments`. Moving a payment to another bank row preserves its allocation ID but drops the old match’s right to delete the bill. In [reviewExpenseEdit](../src/lib/vault/bank-tax-review.ts), compare `taxFacts` with the eligibility check. Trace how `expenseComparisonKey` handles object fields and ordered items. Removing evidence can change eligibility even if the amounts stayed the same.
5. After the encrypted save, `indexLedger` reconstructs the draft. Follow `confirmExpenses` through a failed batch in [accounting.test.ts](../tests/unit/accounting.test.ts). No selected change is published. Compare `reopenReview` with the historical cases in [tax-history.test.ts](../tests/unit/tax-history.test.ts).

6. Trace `linkBills` through the [two-bill test](../tests/unit/bill-pairs.test.ts). The €95.20 debit matches an existing €71.40 payment and creates a €23.80 payment. Compare what `unlinkExpensePayment` can undo for each share using [expenseMatchUndo](../src/lib/ledger.ts). Follow `deleteExpense` for a deliberate deletion.

**Check** the [split browser scenario](../tests/browser/split-browser.ts) alongside [receipt tests](../tests/unit/receipts.test.ts). Identify which original files survive deletion and immediate Undo.

### 5. Trace a 2026 EÜR worksheet

1. Open `/taxes?year=2026&period=Q4`. [Taxes](../src/components/taxes.tsx) receives `Finance` from `workspaceRead` via the local `bank` query flag. It calls [taxOverview](../src/lib/tax-overview.ts), which calls [summary](../src/lib/accounting/reporting.ts). There is no report endpoint.
2. Follow [calculatorFor](../src/lib/accounting/calculators.ts) through `rulesForYear` to `DE-2026.5`. Compare [expensePreview](../src/lib/accounting/2026/expenses.ts) with [directPreview and invoicePreview](../src/lib/accounting/2026/income.ts). [collector](../src/lib/accounting/2026/forms.ts) maps each amount to a form, line and field number (Kz). Return to `summary` to check confirmation and rule compatibility before counting any amount.
3. Use `books` in [tax-history.test.ts](../tests/unit/tax-history.test.ts). The €11.90 sale produces €10 on EÜR line 15 (Kz 112) and €1.90 on line 17 (Kz 140). The VAT base goes to Kz 81 and 177 on different forms. Follow `include` in `reportGroups` to the dated contributions in `TaxCard`. Trace the grouped fields back to [businessTotals and vatTotals](../src/lib/accounting/2026/forms.ts).
4. The complete fixture yields €1,171.90 income less €208.10 expenses, or **€963.80 profit**. Switch to January. The advance return changes while EÜR and annual VAT remain fixed. Select 2027 and check that no worksheet amounts appear.

**Check** [tax-overview.test.ts](../tests/unit/tax-overview.test.ts) for missing evidence, unpaid invoices and the annual balance. The screen previews contributions and links to ELSTER help. It does not file a return.

### 6. Save, lock and reopen a financial record

1. Use the expense from walkthrough 4, this time with a fictional receipt. Follow [saveBankCommand](../src/lib/vault/local.ts) into `workspaceRequest`. Check when it copies the selection in the [queued expense test](../tests/unit/vault-client.test.ts). [stageOriginals](../src/lib/vault/client.ts) calls [inspect and upload](../src/lib/vault/receipts.ts) for a new file. A known digest reuses its document. For a new object, reserve an ID, `sealFile`, upload ciphertext, fetch it back and `openFile` to check the original digest. Only document metadata and IDs enter the snapshot.
2. After `bankWrite` and `parseWorkspaceBackup`, `save` calls [encryptWorkspace](../src/lib/vault/crypto.ts) for revision N + 1. `serverJson` sends the envelope, expected revision N and new object IDs to [PUT](../src/app/api/vault/route.ts). Check the conditional update and file count in the same SQL transaction. A 409 leaves the candidate unpublished. A pending upload alone cannot make an expense visible.
3. After acknowledgement, `stillOpen` protects the in-memory assignment. Lock the tab conceptually at this point. [EncryptionGate](../src/components/encryption-gate.tsx) reads status again. `unlock` obtains the latest envelope, imports the recovery key or unwraps the remembered secret and imports it, then calls `decryptWorkspace`.
4. Authenticated plaintext passes through `readWorkspaceBackup`, `parseWorkspaceBackup` and `validateLedger` before `openVault`. The next local read rebuilds `Finance`. Receipt bytes are fetched separately via `readReceipt`. Check that a wrong key, a damaged file and a stale save fail at different stages.

**Check** [vault-client.test.ts](../tests/unit/vault-client.test.ts) for mocked transport, [receipts.test.ts](../tests/unit/receipts.test.ts) for object binding and [encryption-integration.ts](../tests/integration/encryption-integration.ts) for real local storage and ownership checks. See the [review priorities](codebase-review.md) before extending this path.
