# Testing Freiberio

The commands below run existing checks. The [release plan](development-backlog.md#release-plan) lists additional checks required before real use.

## Test folders

| Folder | What belongs here |
| --- | --- |
| [unit](../tests/unit/) | Focused checks of individual rules, components and in-memory workflows. |
| [annual](../tests/annual/) | Financial and browser drivers, assertions, coverage and [year references](../tests/annual/years/). |
| [annual/professions](../tests/annual/professions/) | Reusable YAML calendars and separate expected journals. Edit these to change a fictional practice. |
| [annual/years](../tests/annual/years/) | [Year inputs and independent expected overrides](tax-year-testing.md#reuse-across-years) for practices and edge cases. |
| [annual/edge-cases](../tests/annual/edge-cases/) | Calendar changes, checkpoint actions, independent journals and tests for [financial edge cases](tax-year-testing.md#annual-edge-cases). |
| [browser](../tests/browser/) | Standalone browser checks of screens and user journeys, with shared navigation helpers. |
| [integration](../tests/integration/) | Checks requiring a disposable app, database, mail service or command-line environment. |
| [fixtures](../tests/fixtures/) | Shared example records, imports and test helpers. |

`npm test` discovers `*.test.ts` recursively under `tests/`. Standalone browser and integration scripts use separate commands. The [annual browser replay](#accounting-regression-coverage) stays next to the financial driver because they share one set of calendars. `npm test` also includes the financial edge cases. [Large-volume stress tests](tax-year-testing.md#planned-stress-tests) remain separate future work.

**Testordner.** Die Vorlagen stehen in `tests/annual/professions/` und `tests/annual/edge-cases/`. Unter `tests/annual/years/` stehen die jährlichen Eingaben und die davon getrennten Änderungen an den Sollwerten. Mit `npm test` laufen die Fachtests und die finanziellen Jahrestests. Die Grenzfälle laufen auch separat mit `npm run test:annual:edge`. Browser- und Integrationstests haben eigene Befehle.

## Checks without a database

With Node.js 24 and npm, run the [unit tests](../README.md#run-the-unit-tests). The [CI workflow](../.github/workflows/checks.yml) also generates the Prisma client, checks TypeScript and builds the app. For those additional checks, use a fresh checkout after `npm ci`.

```sh
node scripts/setup.mjs
npm run db:generate
npm run typecheck
npm run build
```

The first command creates local configuration only if `.env` is missing. These checks do not start a MySQL server. The [registration test](../tests/unit/registration.test.ts) in `npm test` exercises Better Auth handlers with in-memory storage and simulated mail, including pending links issued before confirmation became mandatory.

Run `npm run test:registration` on a host with Brave or set `PASSKEY_TEST_BROWSER` to a Chromium executable. It renders the English and German forms with first-account, open and closed registration policies and intercepts all requests. It needs no running app, database or mailbox.

## Finance drawer decisions

Read [bank-workflow.test.ts](../tests/unit/bank-workflow.test.ts) and [expense-draft.test.ts](../tests/unit/expense-draft.test.ts) alongside [the drawer logic](architecture.md#finance-previews). These decisions assume otherwise valid drafts. Amounts in commands use minor units. Run the [bank operation tests](#bank-operation-regression-tests) separately to check what the vault actually accepts.

| Input | Expected decision |
| --- | --- |
| Plain €100 credit, €30 already used, €50 and €20 allocated to two outstanding invoices | Allow both shares in one allocation. Reject a zero share, an overpaid invoice or a total above €70. |
| €117 credit for a €119 invoice with a €2 fee | Record one full settlement. A used credit, a prior instalment, a different statement fee or a one-cent net difference blocks it. |
| External invoice with a duplicate number after trimming and ignoring case, invalid total or invalid VAT | Block the receipt. An incomplete total must not produce a statement conflict. |
| GBP invoice paid into EUR, no fee decision yet | Wait for a choice. An explicitly unknown fee permits a provisional receipt with a net ratio and no tax valuations. |
| Saved payment with fee pending, missing source or conversion before receipt | Withhold rate suggestions and confirmation. A pending fee excludes the income valuation even on a draft save. |
| Same-day GBP to EUR receipt with regular VAT and rates available | Preview suggested rates without marking the form edited. Keep explicit values, persist suggestions only on confirmation and require acknowledgement. |
| Edit the date of an instalment | Preview its share using the proposed payment order. Keep the saved ledger untouched. |
| Queued expense evidence, invalid payment allocation or a file check in progress | Count a queued original for preview only. Block submission during checks or while allocations are invalid. |
| Confirmed expense with new notes or a proposed bank link | Keep confirmation if eligibility and tax facts still agree. A proposed link still needs saving. A changed tax amount requires review. |
| Split a €119 bill with a €90 net line at 19% VAT | Start the second line at €11.90 gross. Removing it also removes its asset and restores the €107.10 total. |
| One standard line and one foreign VAT line | Keep the shared dates while the standard line has deductible input VAT. Hide them when neither line needs a period. Keep the entered foreign rate when switching treatments. |
| A debit with an original foreign amount is partly used | Never infer a foreign remainder from the original amount. Preserve independently edited payment shares when changing the bill total. |

For the local adapter, [vault-client.test.ts](../tests/unit/vault-client.test.ts) checks queued copies, cancelled reads, the CSV response, encrypted writes, file reuse and error statuses. [Issue and restore tests](../tests/unit/invoice-issue.test.ts) exercise [JSON comparisons](architecture.md#comparing-saved-records).

## Bank operation regression tests

Run `node --import tsx tests/unit/bank-operations.test.ts` before and after changing [bankWrite](../src/lib/vault/bank.ts). The [scenarios](../tests/unit/bank-operations.test.ts) exercise the local command boundary without a database. Read each `save` call as a command followed by its expected effects. Check the focused tests below for variants.

Each successful command advances the ledger revision once, even when it changes several records. A stale revision must fail without changing the input. The first bank write initializes missing collections and raises older payloads to at least version 6. Importing with a filename or saving a profile enables version 8. The ledger revision is separate from the [encrypted save revision](architecture.md#a-save-and-the-next-read).

| Command | Records and history to check | Immediate Undo |
| --- | --- | --- |
| `import` | Adds fresh rows and any new account. With a filename, records the inserted IDs in a batch. Can save a profile in the same write. | No |
| `profile`, `deleteProfile` | Change mappings independently of saved transactions. | No |
| `remove`, `undoImport` | Archive the row or batch IDs. Batch reversal marks the batch undone. Links or classifications block removal. | No |
| `classify` | Archives a previous classification. Removing transfer evidence can reopen a fee. | Yes |
| `expense` | Saves the bill, assets, evidence and payments. Edits archive the prior draft. Confirmation adds history. | Edits and new bills with bank links |
| `bills` | Archives both drafts. Linking an existing payment preserves its review. Creating a payment clears the bill's review. | Yes |
| `unlink`, `deleteExpense` | Archive the draft. Unlink can retain the payment, remove it or delete the bill. Deletion also releases matches, allocations and assets. | Yes |
| `confirm` | Confirms all selected expenses in one write. For each `confirmed` event, the field named `before` holds the **already confirmed** draft. A failure rejects the whole selection. | No |
| `allocate`, `receipt` | Create payments, allocations, matches and sale reviews. A receipt can add a fee bill and payment. Replacing a personal share archives it, as for `expense`. | Yes |
| `reviewSale` | Archives the conversion, payment and match. A date correction can reorder instalments and reopen affected reviews. | Yes |
| `reopen` | Archives the selected classification, bill or sale and clears its confirmation. | Yes |
| `reverse` | Archives the selected settlement, removes its fee and linked transfers, and reopens later instalments of that invoice. Keeps statement rows. | Yes |
| `undo` | Restores prior ledger records, retains document metadata and appends an audit entry. For a newly linked bill created by `expense`, keeps the unconfirmed bill and its assets. | No |

Immediate Undo needs the returned ledger object, token and revision. A restored copy cannot use that token. [Import history](../tests/unit/imports.test.ts) uses persisted row IDs and works after reload.

For financial changes, compare individual contributions as well as totals in [receivables](../tests/unit/receivables.test.ts), [GBP settlements](../tests/unit/sterling.test.ts) and [accounting](../tests/unit/accounting.test.ts). Two €9.99 instalments in the bank scenarios contribute €8.39 and €8.40 net respectively. Reversing the first changes the rounding basis for the second.

## Database and integration checks

Use a [local DDEV installation](development.md#database-setup) with disposable fictional accounts. Keep credentials, keys, exports and diagnostics private. Never test against production, reset a shared database, send invoices, initiate payments or file a return.

```sh
ddev exec npm run test:setup
ddev exec npm run test:integration
ddev exec npm run test:mail-limits
```

[Setup checks](../tests/integration/setup-integration.ts) use a temporary project directory and a randomly named database. They compare the created tables with the tracked schema, check that there are no users, and verify refusal of repeat setup and remote targets. The mail limit suite uses a separate database and sends no email.

The integration suite uses the running local app and its database. It covers authentication redirects, workspace access, localisation, ciphertext storage, workspace isolation, repeated initialization, conflicting saves and lost-key replacement. It removes its fictional fixtures. See [account authentication tests](authentication.md#implementation-and-verification) for passkey, password and email recovery checks.

## Browser checks

Use isolated browser profiles and clean up disposable fixtures. Run browser commands on the host with the local site running. Check both languages, narrow screens, keyboard navigation, focus return, dark and light themes, decimal commas and long labels. Check that unsaved edits survive language changes.

- `node --import tsx tests/browser/encryption-gate-browser.ts` checks loading, retry and incomplete responses. A failed read must never trigger a second initialization.
- `node --import tsx tests/browser/timer-browser.ts` checks editable timer starts, autofill, reload prompts, manual and idle locking, and cross-tab behaviour. It intercepts vault requests. Use integration tests for persistence.

## Bank and expense browser checks

The CSV regressions in [bank.test.ts](../tests/unit/bank.test.ts) map the [first statement](../tests/fixtures/overlap-first.csv) and [overlap](../tests/fixtures/overlap-next.csv) in both row orders. They check the saved references and counterparties as well as the total. The browser scenarios check direct VAT input through reopening, discard prompts with a queued PDF, equal-value paid and unpaid bills, and table layout and actions in both themes.

Run the following from the repository root with the existing local DDEV site running. Browser tests use isolated Brave contexts, disposable fictional accounts and intercepted encrypted vault responses. The integration suites separately exercise local HTTP and database persistence with disposable fixtures.

```sh
BANK_TEST_MATRIX=1 BANK_TEST_HISTORY=1 node --import tsx tests/browser/bank-browser.ts
BANK_TEST_MATRIX=1 BANK_TEST_STOCK=1 node --import tsx tests/browser/bank-browser.ts
BANK_TEST_MATRIX=1 BANK_TEST_IMPORTS=1 node --import tsx tests/browser/bank-browser.ts
BANK_TEST_MATRIX=1 BANK_TEST_INCOME=1 node --import tsx tests/browser/bank-browser.ts
BANK_TEST_MATRIX=1 BANK_TEST_LOCALE=en node --import tsx tests/browser/bank-browser.ts
BANK_TEST_MATRIX=1 BANK_TEST_LOCALE=de node --import tsx tests/browser/bank-browser.ts
BANK_TEST_MATRIX=1 BANK_TEST_SPLITS=1 node --import tsx tests/browser/bank-browser.ts
BANK_TEST_MATRIX=1 BANK_TEST_DRAWERS=1 node --import tsx tests/browser/bank-browser.ts
BANK_TEST_MATRIX=1 BANK_TEST_UX=after node --import tsx tests/browser/bank-browser.ts
```

The [CSV import check](../tests/browser/imports-browser.ts) rejects one encrypted save before storage, checks that the preview remains open and retries it. The decrypted fixture must contain one account, profile, row and batch. It then reloads and tests overlapping imports, profile edits and batch reversal. This simulates a refused save. A lost acknowledgement after a successful write is a [separate recovery case](codebase-review.md).

The [historical stock check](../tests/browser/stock-browser.ts) uses a [fictional version 6 backup](../tests/fixtures/legacy-stock.json) created before the category was retired. It filters a mixed expense by its second line and checks that the original category stays visible without becoming available on another line.

The [dated settings browser check](../tests/browser/settings-history-browser.ts) saves address and VAT changes, checks date boundaries and manual overrides, and compares issued invoices, ledger and time records after an encrypted round trip. Run `BANK_TEST_PROJECTS=1 node --import tsx tests/browser/bank-browser.ts` to check the client filter, project defaults and sidebar shortcuts.

The [categorisation scenarios](../tests/browser/bank-categorisation-browser.ts) use a [fictional workspace](../tests/fixtures/bank-categorisation.ts). They exercise desktop keyboard controls, mobile touch, the Wolkenpost split, an instalment with two bank links, the converted invoice payment, failed saves, filters, partial balances and stale Undo. Set `BANK_TEST_SHORTCUTS=1` to run just these scenarios. The broader suite also covers category browsing, Escape and focus, statement imports, tax review and backup restoration. The [accounting](../tests/unit/accounting.test.ts) and [sterling](../tests/unit/sterling.test.ts) tests compare posting totals before and after changes.

## Split payment regression

The [split walkthrough](../tests/browser/split-browser.ts) uses a fictional €95.20 debit, a €71.40 hosting payment with a receipt and €23.80 open. It opens the split from Bank and Taxes, checks the tax preview, replaces the personal share with another bill and exercises multiple expenses, cancellation, stale edits, Enter, Ctrl+Enter, ⌘+Enter and Undo. The browser checks the decrypted fixture after each save. The [ledger tests](../tests/unit/accounting.test.ts) independently reject excessive amounts, verify the specific pending reasons and check line 107 and profit.

Use `BANK_TEST_SPLITS=1` with the full matrix to capture the split drawers in `docs/local/split-review`. The desktop viewport is 1605 × 899 and the touch viewport is 360 × 800. Overflow measurements depend on the fixture, language, fonts and viewport.

## Reviewing the drawer and workspace

The [motion checks](../tests/browser/drawer-browser.ts) verify that the slide and backdrop fade both finish while the native dialog is open. They cover the close button, Cancel, Escape, desktop backdrop clicks, keeping or discarding edits, a failed save and a successful retry. Each viewport runs in both themes with normal and reduced motion.

For [expense editor](architecture.md#expense-editor) changes run `node --import tsx tests/unit/expense-draft.test.ts` and the `BANK_TEST_DRAWERS` matrix above. [checkMixedPurchase](../tests/browser/drawer-browser.ts) adds a second line, hides and restores its foreign rate and manual depreciation fields, then removes it. Check the original line and VAT period. The [full workflow](../tests/browser/bank-browser.ts) also switches a €0.03 gross line to net and back, queues two originals and saves a mixed bill.

The [layout checks](../tests/browser/ux-browser.ts) capture a fictional paid paper purchase with an encrypted attachment, a possible bill match, the Bank menu, the expense list and the remaining workspace pages. They exercise final-field focus, background scroll lock, hidden validation, dirty drafts and backup history. The tests compare the decrypted fixture with its initial state after the walkthrough.

The last command writes PNGs and CSS pixel measurements to the ignored `docs/local/ux-review/after-*` directories. Use 1440 × 899 and 360 × 800 for comparisons. The 720 × 450 checks exercise the layout space available at 200% zoom on a 1440 × 900 screen. Keep local screenshots out of version control.

## Accounting regression coverage

**Current checks.** The [2026 reference books](../tests/unit/tax-history.test.ts) assert exact fields and amounts, preserve earlier confirmations and prevent unsupported years from inheriting 2026 totals. [Accounting](../tests/unit/accounting.test.ts), [receivables](../tests/unit/receivables.test.ts), [invoice adjustments](../tests/unit/invoice-adjustments.test.ts) and [currency conversion](../tests/unit/sterling.test.ts) cover individual workflows.

**Annual simulations.** Both drivers load [eleven fictional practices](tax-year-testing.md) from shared YAML templates for every enabled release. The [year files](tax-year-testing.md#reuse-across-years) supply the inputs and independent expected differences. See [adding a practice](tax-year-testing.md#adding-a-practice) for the calendar and expected results format. The [workflow](../.github/workflows/checks.yml) runs both tests on every branch push and pull request. The commands below use fictional records in memory. All annual commands accept `--year` and `--profile`, separately or together. The [coverage check](tax-year-testing.md#reuse-across-years) validates all pairs before selecting a subset. Only 2026 has an enabled tax release.

| Command | Purpose |
| --- | --- |
| `npm run test:annual` | Run the financial checks, including mixed expense categories, invoice grouping, tax payments, date changes, missing evidence and encrypted recovery. |
| `npm run test:annual -- --year=2026 --profile=architect` | Run the framework checks and only the 2026 architect simulation and its variants. |
| `npm run test:annual:edge` | Run all 34 [financial variants](tax-year-testing.md#annual-edge-cases) for each enabled year, including encrypted recovery. |
| `npm run test:annual:edge -- --profile=consulting-engineer --year=2026 --edge=uneven-instalments` | Check the May and June receipt shares, both monthly returns and the annual difference. |
| `npm run test:annual:edge -- --profile=journalist --edge=mixed-rate-instalments` | [Check each invoice line](tax-year-testing.md#mixed-rate-instalments) across June, July, both VAT quarters and encrypted restoration. |
| `npm run test:annual:coverage` | Print [expense category coverage](tax-year-testing.md#expense-category-coverage) for each profession and tax year. Add `-- --locale=de` for German. |
| `npm run test:annual:watch` | Rerun those checks when source or test files change, including the calendar, journal and year reference. Stop with Ctrl+C. |
| `npm run test:annual:browser` | Run every calendar in both languages headlessly, including PDF generation and invoice approval. |
| `npm run test:annual:show -- --locale=en` | Watch all practices with slower clicks and a Berlin timeline. Use `--locale=de` for German or omit the locale to watch both languages. |
| `npm run test:annual:show -- --year=2026 --profile=consulting-engineer --locale=de` | Watch the engineer’s 2026 simulation in German. |
| `npm run test:annual:show -- --profile=patent-attorney --locale=de` | Follow delayed GBP receipts and compare the estimated VAT refund with the balance after declared advances. |
| `npm run test:annual:show -- --profile=translator --locale=en` | Compare the translator’s German, Austrian and UK invoices. |
| `npm run test:annual:show -- --profile=web-developer --locale=en` | Watch the web developer enter fees in GBP against net EUR credits. |

The additional [review-only purchases](tax-year-testing.md#expense-category-coverage) and deliberate changes to a calendar run in the financial tests. The browser replays the baseline. The dedicated edge command accepts any combination of `--profile`, `--year` and `--edge`. Its cases run through `npm test` in CI. The original `test:annual`, watch and expense coverage commands keep their existing scope. The financial tests also run with `ddev npm run test:annual`. Run the browser commands on the host. They use Brave at `/usr/bin/brave-browser` by default. Set `ANNUAL_TEST_BROWSER` to another Chromium executable if needed. Visible mode requires a desktop session. The test opens a temporary window and closes it when finished. No local server, database, mailbox or sign-in is needed.

The [browser steps](../tests/annual/annual-browser.ts) operate the real invoice review, conversion fee and tax components. Setup, timers, drafts, bank imports, expense entry, matching and backup operations run through local functions in the browser. The timeline describes these steps while the test runs. Navigation and encrypted storage are isolated substitutes. Use the separate integration and full-app checks for routing, authentication and persistence.

When extending coverage, record the fictional inputs, independent expected results and actual postings by date. Verify the applicable tax year separately.

- Check [instalment rounding](accounting.md#amounts-and-instalments) after reopening a purchase. Switching between net and gross display must preserve payment allocations and confirmation.
- For a [converted invoice payment](accounting.md#invoice-receipts-and-conversion), use different receipt, conversion and bank credit dates. Test both rate directions, an unknown fee, a one-cent mismatch, reversal, rematching and a later import of the source account. Each income and fee should appear only once.
- Split a payment across items with different VAT rates and business shares. Keep an unrelated personal purchase separate from the private share of a business expense. Reject excess allocations.
- Check mixed evidence, reverse charge, unknown VAT and different business profiles. Removing required evidence or changing a tax fact must trigger review. An invalid bulk selection must leave the entire group unchanged.
- For assets, check the acquisition date, useful life and residual value. An acquisition must never be expensed and depreciated twice. Test payments spanning year boundaries and ensure that changing a VAT period leaves annual amounts intact.

## Backup and isolation checks

Use distinctive fictional names, amounts, references, notes and files. In the isolated test environment verify that readable business content, filenames and documents stay out of server-bound payloads, logs, storage and diagnostic reports. Inventory required operational metadata separately. Check that the normal download path warns about readable files. Test account isolation with two fictional accounts using supported app interfaces.

Save a workspace with attachments, lock it, reopen it and restore a portable encrypted backup into an empty disposable workspace. Compare normalised business records, relationships and original attachment bytes. Ignore randomised encryption output and export timestamps. Test wrong keys, damaged or missing files, cancelled restores, interrupted uploads and concurrent changes. Failures must leave the last valid workspace recoverable. Keep keys, traces and raw financial data out of reports.

The separate [infrastructure recovery drill](backups.md#infrastructure-recovery-drill) must also restore the database and private file storage on a fresh instance.

## Core accounting

Run the following checks on the host against the local DDEV site.

- `BANK_TEST_MATRIX=1 BANK_TEST_CORE=1 node --import tsx tests/browser/bank-browser.ts` checks account name collisions and duplicate previews, unique and competing two-bill suggestions, partial and grouped receipts, selective unlink and Undo, invoice review from Taxes, and Back and Forward navigation. It tests correction dismissal and issuance, paid cancellation on desktop, replacement drafts on mobile, downloaded PDF text (requires Poppler’s `pdftotext`) and encrypted restore.
- `BANK_TEST_MATRIX=1 BANK_TEST_SHORTCUTS=1 BANK_TEST_LAYOUT=1 node --import tsx tests/browser/bank-browser.ts` measures the first complete mobile transaction in both languages and themes at normal and enlarged text sizes.

Unit tests cover account upgrades, partial and grouped receipts, tax rounding, selective unlinking, stale changes, replacement drafts and encrypted backup round trips with receipts. The invoice tests check PDF generation and preservation of original content. They do not establish format compliance.
