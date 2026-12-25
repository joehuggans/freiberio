# Changelog

## Unreleased — 0.1.0

Initial development version of Freiberio.

### Added

- Eleven fictional 2026 practices check EÜR and applicable VAT returns after changes. The lawyer, patent attorney, tax adviser and physician add grouped credits, delayed GBP settlements, VAT refunds, a change of address and checks for excluded payments. The [expense report](docs/tax-year-testing.md#expense-category-coverage) covers all 84 selectable categories and distinguishes verified postings from expenses that require review. The [annual suite](docs/tax-year-testing.md#reuse-across-years) checks each practice against each enabled tax year and tests January rollover after encrypted restore. A [browser replay](docs/testing.md#accounting-regression-coverage) exercises invoice approval, GBP fee entry and tax review in English and German.

- Reload confirmations are limited to unsaved forms; saved workspaces reload without a misleading unsaved-changes warning. Manual locking immediately displays the unlock screen, including during pending saves. Unlock instructions now describe opening encrypted data on this device, with separate recovery-key guidance during setup. The unlock form supports Enter and password-manager autofill submission while keeping the passphrase browser-only.

- Larger time-entry Start/Add/Stop buttons with responsive spacing; automatic reload/close/inactivity locks now affect only their own tab, while explicit lock and sign-out still propagate.

- Editable timer start dates and times before starting and while running, with browser-local date/time validation, future-time rejection and English/German controls.

- Workspace inactivity lock extended to 24 hours, with bilingual timer-continuity information on the unlock screen and save warnings kept with editable forms. Added a regression test for timer continuity through account expiry and a 25-hour absence.

- Simpler account access with unnamed passkey enrollment, verified recovery-email controls hidden, and “Go to your workspace” navigation. Documented verification-first registration and clarified “Data unlock passphrase” wording in English and German.

- Passkey sign-in with required device verification, separate local workspace unlock, bilingual account management and verified-email recovery/signup. Verified accounts also support password sign-in and reset. The sign-in button, explanation and recovery link have clearer spacing on desktop and mobile.
- Local Mailpit/configurable SMTP delivery, hashed single-use recovery links and virtual-authenticator browser coverage.
- Clear English/German key, passphrase and acknowledgement prerequisites beside the encryption setup button.
- Mandatory browser encryption using AES-256-GCM and generated recovery keys, with device-local passphrase wrapping and import on additional devices.
- New accounts initialise an encrypted workspace in the browser. Lost-key recovery supports plaintext backup import.
- Browser-side business operations, invoice calculations, reports and CSV export; authenticated ciphertext storage with revision conflicts and closed plaintext endpoints.
- English/German encrypted backups, optional unencrypted recovery exports, local validation/restore, key-loss recovery, download history and reminders.
- Encryption architecture, recovery instructions, browser-delivery limitations and future bank-import trade-offs.

- Freiberufler and EÜR scope in English and German, with an explicit declaration before registration and continued email recovery for existing accounts.
- Dated business details and VAT settings. Existing invoice snapshots retain the original details.
- Expense tracking with encrypted supporting documents and portable backups. Existing stock for resale remains readable and filterable. New professional expenses can use project materials.
- Bank CSV import with saved mappings, import history, duplicate checks and split allocations. Plain EUR credits can settle partial or grouped EUR invoices.
- Profit and VAT previews for selected confirmed 2026 records, including rule revisions, historical reference tests and review of records outside the supported year.
- Local database setup from the Prisma schema for fresh DDEV installations.

- Next.js routes for workspace sections and individual invoice drafts, with direct-link sign-in return, browser history and unsaved-change protection.
- Invoice drafts from completed billable time and manual items, with editable lines, saved rate snapshots and protection against duplicate billing.
- Per-line VAT with 0%, 7% and 19% choices; required reasons for 0% and explicit handling of unfinished VAT settings. Saved historical percentages remain intact.
- Drafts identified by client and creation date without a separate title or required invoice period; optional period filtering belongs to the billable-time picker.
- Matching logo icons for browser tabs, Apple home screens, Android/maskable shortcuts, Windows tiles and Safari pinned tabs.
- Invoice issuing and English or German PDF downloads for completed services. Linked address corrections, cancellations and replacement drafts preserve the issued original.
- Business profiles with invoice identity, tax references, optional bank details and billing defaults.
- Client billing addresses and preferred currencies; hourly rates with project → client → business default precedence in the same currency.
- Business addresses automatically use Germany; client countries remain selectable.
- Wider client editor with two columns on desktop and a single column on mobile.
- Clients, projects and separate signed-in workspaces.
- Persistent timers, manual time entry and editable time records.
- Billable, Non-billable and Billed statuses.
- Filterable reports and CSV exports.
- Responsive light and dark themes.
- Next.js application with MySQL storage and DDEV configuration.
- Automated version, test, type and production-build checks.
