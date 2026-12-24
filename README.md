# Freiberio

> [!WARNING]
> **Not ready for use.** Freiberio is in early development. Use fictional data only. Do not use it for real business records, invoicing, tax filings or production deployment. Features and data formats may change.

Freiberio is a free, open-source workspace exclusively for **Freiberufler in Germany** who calculate profit using the **Einnahmenüberschussrechnung (EÜR)**. The term refers to professional activities under [§ 18(1) no. 1 EStG](https://www.gesetze-im-internet.de/estg/__18.html). Commercial activities (Gewerbe) and corporations are outside the supported scope. Registration asks you to confirm this yourself. Freiberio cannot determine your tax classification.

**Für wen ist Freiberio gedacht?** Ausschließlich für Freiberufler in Deutschland im Sinne von [§ 18 Abs. 1 Nr. 1 EStG](https://www.gesetze-im-internet.de/estg/__18.html), die ihren Gewinn per Einnahmenüberschussrechnung (EÜR) ermitteln. Gewerbliche Tätigkeiten und Kapitalgesellschaften sind ausgeschlossen. Bei der Registrierung bestätigst du selbst, wie du Freiberio nutzen möchtest. Freiberio prüft deine steuerliche Einstufung nicht. **Die Anwendung ist noch in Entwicklung. Verwende nur fiktive Daten.** Beachte die [Grenzen der Steuervorschau bei steuerfreien Leistungen](docs/accounting.md#steuerfreie-berufliche-leistungen).

Freiberio connects the hours you track to the invoice you issue and the payment on your bank statement. You can also record expenses, keep receipts and trace a figure in a tax worksheet back to the transactions behind it.

The app works in English and German. You can choose the invoice language independently, so you can work in German and download an English PDF.

**Version 0.1.0 is unreleased.** You can [run the unit tests](#run-the-unit-tests) with Node.js and npm or [set up the app locally](#run-the-app-locally) with DDEV. You can help by clarifying a message, adding a missing test case or improving the documentation.

## What works today

| Area | Available for testing | Current limits |
| --- | --- | --- |
| Time and projects | Track time with a timer or enter it manually. Set hourly rates by business, client or project. Filter reports and export CSV. | Earnings estimates stay separate by currency. |
| [Invoices](docs/invoicing-roadmap.md#issuing-and-pdf-export) | Turn billable time into a draft, check VAT, issue a numbered invoice and download a PDF. | Only completed services are covered. Issued invoices are read-only. Corrections, cancellations and structured e-invoices are pending. |
| [Expenses and payments](docs/accounting.md#statement-import-and-payments) | Attach encrypted receipts, import bank CSVs, split debits across expenses and match payments to invoices. | One incoming credit can settle one full invoice. Partial and grouped invoice payments and live bank connections are pending. |
| [German tax preview](docs/accounting.md#taxes) | Review profit and VAT estimates for selected, confirmed 2026 records. Inspect individual worksheet lines. | [VAT-exempt professional services](docs/accounting.md#vat-exempt-professional-services) are excluded. Freiberio cannot prepare a complete return or submit anything to ELSTER. |

Before release, the project still needs independent security and invoice review, broader accounting checks, and a tested process for database upgrades, deployment and recovery. See the [release checklist](docs/development.md#remaining-release-work) and [changelog](CHANGELOG.md).

## How to contribute

- **Found a problem?** [Open an issue](https://github.com/joehuggans/freiberio/issues) with the steps, expected result and actual result. For a display problem, include your language, browser and screen size.
- **Know English or German?** Review a message in the [translation catalogue](src/lib/messages/de.json). Tell us which screen was confusing and suggest clearer wording. The [translation guide](docs/translations.md) explains how to change it.
- **Like working with numbers?** Add a small, fictional example to the [invoice](tests/invoices.test.ts), [accounting](tests/accounting.test.ts) or [bank import](tests/bank.test.ts) tests. Show how you calculated the expected result so someone else can check it.
- **Interested in a larger change?** Discuss the workflow in an issue first. The [invoicing roadmap](docs/invoicing-roadmap.md) and [development backlog](docs/development-backlog.md) describe open work.

Use invented examples in issues, screenshots, fixtures and pull requests. Keep real records, credentials, recovery keys and backups private. Please report security vulnerabilities privately.

For a pull request, keep the change focused, explain who it helps and list the checks you ran. Include both languages for user-facing changes, including accessible labels, validation messages and exports. The [development guide](docs/development.md) maps features to source files and explains the browser encryption boundary.

## Run the unit tests

From the repository root with **Node.js 24** and npm, run the following. These checks need no database, account or email service.

```sh
npm ci
npm run version:check
npm test
```

For a first look at the code, compare the fictional [first statement](tests/fixtures/overlap-first.csv) with the [next statement](tests/fixtures/overlap-next.csv). A taxi ride and a stationery purchase cost the same amount on the same day. The importer needs to recognise the repeated purchase without losing the taxi ride. Run just the bank tests with `node --import tsx --test tests/bank.test.ts`.

## Run the app locally

Use a fresh checkout with Docker and DDEV. DDEV provides Node.js 24, MySQL 8 and a local Mailpit inbox. The setup command creates tables from the [Prisma schema](prisma/schema.prisma) and stops if the database already contains tables.

```sh
ddev start
ddev exec npm ci
ddev exec npm run setup
ddev restart
ddev mailpit
```

1. Open [the local sign-in page](https://freiberio.ddev.site/signin) and register with a fictional address such as `alex@example.test`.
2. Follow the verification link in Mailpit. Set a password or add a passkey. Registration closes after the first account by default.
3. Open the workspace, download the recovery key and verify it. Try importing the [fictional EUR statement](tests/fixtures/expenses-eur.csv) on the Bank page.

Already have a database? Skip setup and read the [database guide](docs/development.md#database-setup). For more checks, see [testing](docs/testing.md) and [local email](docs/smtp.md).

## Privacy and recovery

The unlocked browser handles business records and encrypts them before upload. The server can still see account details and access metadata. A compromised device or website can expose unlocked data. [Account recovery](docs/authentication.md) cannot recover your encryption key.

Keep your recovery key separate from encrypted backups. Downloaded PDFs, CSVs and optional plaintext backups are readable outside the workspace. See [how encryption works](docs/encryption.md) and [how to restore a backup](docs/backups.md).

## Licence

Freiberio is licensed under the [GNU General Public License v3.0 only](LICENSE).
