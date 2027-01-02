# Freiberio

> [!WARNING]
> **Not ready for use.** Freiberio is in early development. Use fictional data only. Do not use it for real business records, invoicing, tax filings or production deployment. Features and data formats may change.

Freiberio is a free, [source-available](#licence) accounting, invoicing and time-tracking application for **Freiberufler in Germany**.

It supports the **Einnahmenüberschussrechnung (EÜR)**, the simplified method of calculating profit commonly used by Freiberufler.

At registration, you confirm that you use EÜR for a professional activity under [§ 18(1) no. 1 EStG](https://www.gesetze-im-internet.de/estg/__18.html). Freiberio cannot determine your tax classification. Commercial activities (Gewerbe), corporations and balance sheet accounting (Bilanzierung) are outside the supported scope.

**Deutsch** · Mit Freiberio können **Freiberufler in Deutschland** kostenlos ihre Buchhaltung führen, Rechnungen erstellen und Arbeitszeiten erfassen. Der Quellcode ist [öffentlich einsehbar](#licence).

Freiberio unterstützt die **Einnahmenüberschussrechnung (EÜR)**, ein vereinfachtes Verfahren zur Gewinnermittlung, das viele Freiberufler nutzen.

Bei der Registrierung bestätigst du selbst, dass du den Gewinn aus deiner freiberuflichen Tätigkeit im Sinne von [§ 18 Abs. 1 Nr. 1 EStG](https://www.gesetze-im-internet.de/estg/__18.html) per EÜR ermittelst. Freiberio prüft deine steuerliche Einstufung nicht. Gewerbliche Tätigkeiten, Kapitalgesellschaften und Bilanzierung werden nicht unterstützt.

**Die Anwendung ist noch in Entwicklung. Verwende nur fiktive Daten.** Beachte die [Grenzen der Steuervorschau bei steuerfreien Leistungen](docs/accounting.md#steuerfreie-berufliche-leistungen).

Freiberio connects the hours you track to the invoice you issue and the payment on your bank statement. You can also record expenses, keep receipts and trace a figure in a tax worksheet back to the transactions behind it.

The app works in English and German. You can choose the invoice language independently, so you can work in German and download an English PDF.

**Version 0.1.0 is unreleased.** You can [run the unit tests](#run-the-unit-tests) with Node.js and npm or [set up the app locally](#run-the-app-locally) with DDEV. You can help by clarifying a message, adding a missing test case or improving the documentation.

## What works today

| Area | Available for testing | Current limits |
| --- | --- | --- |
| Time and projects | Track time with a timer or enter it manually. Set hourly rates by business, client or project. Filter reports and export CSV. | Earnings estimates stay separate by currency. |
| [Invoices](docs/invoicing-roadmap.md#issuing-and-pdf-export) | Issue invoices in English or German. Download the [original PDF](docs/architecture.md#original-invoice-pdfs) or [prepare an email with it attached](docs/invoicing-roadmap.md#email-attachments). Record [manual sends](docs/invoicing-roadmap.md#recording-invoice-delivery), check [delivery history](docs/invoicing-roadmap.md#email-delivery-events) and [request a reply](docs/invoicing-roadmap.md#acknowledging-receipt). Correct a buyer's street address, cancel or prepare a linked replacement. | Completed professional services only. Issued originals stay unchanged. Adjustments need separate tax review. [Send through Freiberio](docs/invoicing-roadmap.md#sending-from-freiberio) or use your mail app. No structured e-invoice output. |
| [Expenses and payments](docs/accounting.md#statement-import-and-payments) | Attach encrypted receipts, import bank CSVs and split expenses. Allocate plain EUR credits to part of an invoice or several EUR invoices. | Converted or fee-bearing credits require a single full settlement. No live bank connections. |
| [German tax preview](docs/accounting.md#taxes) | Trace confirmed 2026 records to Anlage EÜR, VAT advance returns (UStVA) and annual VAT (USt 2 A). | Selected cases only. [VAT-exempt professional services](docs/accounting.md#vat-exempt-professional-services) are excluded. There is no filing, submitted-return archive or period locking. |

## Road to release

**2026 is the only year with tax calculations.** You can record transactions for other years and review them separately. [2027 support is planned](docs/accounting.md#preparing-2027). Each year needs its own checked rules, forms and expected results.

1. **Test whole years after every change.** [Eleven fictional practices](docs/tax-year-testing.md) compare EÜR and applicable VAT returns with separate calculations. The [expense report](docs/tax-year-testing.md#expense-category-coverage) distinguishes 68 categories with verified postings and 16 covered only by review checks. Another [34 annual edge cases](docs/tax-year-testing.md#annual-edge-cases) check mixed-rate instalments, duplicate statements, year boundaries, corrections and recovery. Independent review, [more scenarios](docs/tax-year-testing.md#profiles-to-cover) and [stress tests](docs/tax-year-testing.md#planned-stress-tests) remain open.
2. **Protect the accounting history.** Preserve submitted figures and show how late entries, corrections and rule changes affect them. Arrange independent tax and invoice review.
3. **Prove the app is recoverable.** Complete security and privacy checks, rehearse upgrades and restore both the database and receipts. Test the full workflow on desktop and mobile in both languages before a pilot.

The [release plan](docs/development-backlog.md#release-plan) lists the work and how to verify it. The [changelog](CHANGELOG.md) covers changes already available for testing.

**Ausblick.** Die Steuervorschau berechnet derzeit nur ausgewählte Fälle für 2026. Die [Jahrestests](docs/tax-year-testing.md#run-after-every-change) begleiten elf fiktive Berufsfälle. Bei 68 Ausgabenkategorien prüfen sie die Buchungen, bei 16 weiteren den erforderlichen Prüfbedarf. Sie vergleichen die Anlage EÜR und die jeweils anwendbaren Umsatzsteuererklärungen mit separat berechneten Sollwerten. Mit `npm run test:annual:show -- --year=2026 --locale=de` lassen sich alle Fälle dieses Jahres im Browser verfolgen. Mit `npm run test:annual:edge` prüfst du die [34 Grenzfälle](docs/tax-year-testing.md#annual-edge-cases). Die fachliche Prüfung, weitere Varianten, Lasttests, die Regeln für 2027, die Änderungshistorie, der Datenschutz und die Wiederherstellung auf einem neuen Server stehen noch aus.

## How to contribute

Start with the [codebase reading guide](docs/CODEBASE_READING_GUIDE.md) for ten reading sessions and six worked examples. The [architecture diagrams](docs/architecture.md), [business rules and tests](docs/business-rules.md) and [review priorities](docs/codebase-review.md) are references for individual changes.

- **Found a problem?** [Open an issue](https://github.com/Freiberio/web-app/issues) with the steps, expected result and actual result. For a display problem, include your language, browser and screen size.
- **Know English or German?** Review a message in the [translation catalogue](src/lib/messages/de.json). Tell us which screen was confusing and suggest clearer wording. The [translation guide](docs/translations.md) explains how to change it.
- **Like working with numbers?** Check a [fictional year](docs/tax-year-testing.md#profiles-to-cover) or add a focused [accounting](tests/unit/accounting.test.ts) or [bank import](tests/unit/bank.test.ts) example. Include the assumptions and independent arithmetic.
- **Interested in a larger change?** Discuss the workflow in an issue first. Check the [release plan](docs/development-backlog.md#release-plan) and [invoicing roadmap](docs/invoicing-roadmap.md).

Use invented examples in issues, screenshots, fixtures and pull requests. Keep real records, credentials, recovery keys and backups private. Please report security vulnerabilities privately.

For a pull request, keep the change focused, explain who it helps and list the checks you ran. Include both languages for user-facing changes, including accessible labels, validation messages and exports. The [development guide](docs/development.md) covers setup, routes and release work.

## Run the unit tests

From the repository root with **Node.js 24** and npm, run the following. These checks need no database, account or email service.

```sh
npm ci
npm run version:check
npm test
```

The suite includes [2026 practice simulations](docs/tax-year-testing.md#adding-a-practice) and [tax history checks](tests/unit/tax-history.test.ts). The profession simulations and edge cases reuse the same [calendars and separate journals](tests/annual/professions/) across releases. [Year files](docs/tax-year-testing.md#reuse-across-years) supply rates, form fields and independently calculated changes to expected results. Run one case with `npm run test:annual -- --year=2026 --profile=architect`. Run the [edge suite](docs/tax-year-testing.md#annual-edge-cases) separately with `npm run test:annual:edge` or select one variant with `npm run test:annual:edge -- --edge=uneven-instalments`. Use `npm run test:annual:coverage` to see [expense categories covered by each practice](docs/tax-year-testing.md#expense-category-coverage). Run `npm run test:annual:watch` to repeat the financial checks as you edit. To watch invoice approvals and tax reviews in a browser, run `npm run test:annual:show -- --locale=en` on your host. See [testing](docs/testing.md#accounting-regression-coverage) for browser setup and coverage.

## Run the app locally

Use a fresh checkout with Docker and DDEV. DDEV provides Node.js 24, MySQL 8 and a local Mailpit inbox. The setup command creates tables from the [Prisma schema](prisma/schema.prisma) and stops if the database already contains tables.

```sh
ddev start
ddev exec npm ci
ddev exec npm run setup
ddev restart
ddev mailpit
```

1. Open [the local sign-in page](https://freiberio.ddev.site/signin), use a fictional address such as `alex@example.test` and confirm the intended Freiberufler and EÜR use for the test account.
2. Follow the verification link in Mailpit. Set a password or add a passkey. Registration closes after the first account by default.
3. Open the workspace, download the recovery key and verify it. Try importing the [fictional EUR statement](tests/fixtures/expenses-eur.csv) on the Bank page.

Already have a database? Skip setup and read the [database guide](docs/development.md#database-setup). For more checks, see [testing](docs/testing.md) and [local email](docs/smtp.md).

## Privacy and recovery

The unlocked browser handles business records and encrypts them before upload. The server can still see account details and access metadata. If you [confirm sending an invoice](docs/encryption.md#confirmed-invoice-email), the server briefly handles that readable email and PDF for the mail service. A compromised device or website can expose unlocked data. [Account recovery](docs/authentication.md) cannot recover your encryption key.

Keep your recovery key separate from encrypted backups. Downloaded PDFs, email drafts, CSVs and optional plaintext backups are readable outside the workspace. See [how encryption works](docs/encryption.md) and [how to restore a backup](docs/backups.md).

## Licence

Freiberio is available under the [Sustainable Use License 1.0](LICENSE) (`SUL-1.0`).

You can host, use and modify Freiberio free of charge for personal use, your own freelance work and other internal business purposes. You may distribute the software or give others access only free of charge and for non-commercial purposes. This rules out selling copies and charging others for hosted access. Third-party components retain their own licences.

**Deutsch** · Die [Sustainable Use License 1.0](LICENSE) erlaubt dir, Freiberio privat, für deine eigene freiberufliche Tätigkeit und für andere interne Geschäftszwecke kostenlos selbst zu hosten, zu nutzen und anzupassen. Du darfst die Software nur unentgeltlich und zu nichtkommerziellen Zwecken weitergeben oder anderen zugänglich machen. Der Verkauf von Kopien und kostenpflichtiges Hosting für Dritte sind damit ausgeschlossen. Für Komponenten Dritter gelten deren eigene Lizenzen.
