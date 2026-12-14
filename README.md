# Freiberio

> [!WARNING]
> **Not ready for use.** Freiberio is an early development project and is not ready for real business records, invoicing or production deployment. Invoice issuing and PDF export are not implemented yet; features and data structures may change.

Free, open-source time tracking and invoicing for freelancers in Germany.

Freiberio brings clients, projects, billable time and invoice drafts into one workspace, focused on German **Freiberufler**.

**Status:** early development. Time tracking and invoice drafts are available today. Issuing invoices, PDF exports, bookkeeping and tax reports are still in development or planned. The interface supports English and German; all future features will support both languages.

Planned home: **freiberio.de**.

## Available today

- English and German interfaces with a remembered language preference and localized dates, currency displays and CSV headings.
- A signed-in home overview with draft invoices, estimated earnings by currency, time ready to invoice and general German tax dates.
- Clients and projects, with archiving that preserves past work.
- Persistent timers and manual time entry, including overnight work.
- Descriptions and project assignments for every time entry.
- Billable, Non-billable and Billed statuses, including bulk updates in reports.
- Reports filtered by date, client, project, description and billing status, with CSV export.
- Mandatory browser encryption with user-held recovery keys, device-local passphrases and encrypted storage from the first save.
- Encrypted JSON backups, optional unencrypted recovery exports, validated restore and download reminders in English/German.
- Email/password and passkey sign-in, verified-email account recovery and separate personal workspaces.
- Responsive layouts, searchable project selectors, and light and dark themes that follow the device setting by default.
- Business profiles, client billing details and client/project hourly rates with explicit currencies, including GBP and EUR.
- Dedicated pages and shareable workspace URLs, including individual invoice drafts.
- Invoice drafts from tracked time and manual items, with saved quantities/rates and protection against using the same time twice.
- Per-line VAT with 0%, 7% and 19% choices and required reasons for 0% treatment.

## Roadmap

- Invoice issuing, numbering and PDF exports — required before the first deployment.
- Payment tracking and structured e-invoices.
- Expenses, receipt uploads and bank CSV imports.
- VAT reports and exports for review and submission through ELSTER.
- EÜR preparation.

The public introduction on the sign-in page describes the intended PDF-capable launch. These roadmap items are not capabilities of the current version; see [the invoicing roadmap](docs/invoicing-roadmap.md) for the launch requirements. Feedback and contributions are welcome as the project develops.

## Backups and privacy

Sign in with your email and account password or a passkey, then unlock your business data locally. Manage your password, passkeys and recovery email through **Account access / Kontozugang**. Password access and email recovery require a verified address. An interactive sole-owner password reset is available when SMTP is not configured. See [account sign-in and recovery](docs/authentication.md).

Encryption setup is mandatory before entering the workspace. Your browser generates a recovery key that Freiberio cannot recover; keep it safe. Devices can remember an encrypted key protected by a separate local passphrase. New accounts create an empty encrypted workspace before adding any business records. The initial owner’s conversion is complete, and its temporary conversion flow and legacy business tables have been removed.

The **Backups / Datensicherungen** page offers encrypted backups and optional plaintext recovery copies. An encrypted backup requires its original recovery key. A plaintext export can recover its records after losing every key, but anyone with that file can read it. Restoration is validated locally and encrypted before upload.

Business data is encrypted before server storage. Account details and access metadata remain visible, and a compromised website or device can capture unlocked data. Old database copies may retain pre-conversion plaintext. This implementation still needs independent security review before release. See [encryption architecture and setup](docs/encryption.md) and [backup/recovery instructions](docs/backups.md).

## Built with

Next.js, React, TypeScript, MySQL, Prisma and Better Auth. DDEV is used for local development.

## Project status

The initial development version is **0.1.0**. Features and data structures may change during the 0.x series. See [the changelog](CHANGELOG.md) for progress. Developers and agents continuing the project should read [the development handover](docs/development-handover.md), [invoicing decisions](docs/invoicing-roadmap.md) and [the deferred security backlog](docs/development-backlog.md).

## Licence

Freiberio is licensed under the **GNU General Public License v3.0**. See [LICENSE](LICENSE).
