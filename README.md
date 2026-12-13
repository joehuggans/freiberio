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
- Sign-in and separate personal workspaces.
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
- German localisation.

The public introduction on the sign-in page describes the intended PDF-capable launch. These roadmap items are not capabilities of the current version; see [the invoicing roadmap](docs/invoicing-roadmap.md) for the launch requirements. Feedback and contributions are welcome as the project develops.

## Built with

Next.js, React, TypeScript, MySQL, Prisma and Better Auth. DDEV is used for local development; production hosting is planned on CloudPanel with Node.js and MySQL.

## Project status

The initial development version is **0.1.0**. Features and data structures may change during the 0.x series. See [the changelog](CHANGELOG.md) for progress. Developers and agents continuing the project should read [the development handover](docs/development-handover.md), [invoicing decisions](docs/invoicing-roadmap.md) and [the deferred security backlog](docs/development-backlog.md).

## Licence

Freiberio is licensed under the **GNU General Public License v3.0**. See [LICENSE](LICENSE).
