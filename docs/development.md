# Development guide

For a fresh checkout, start with the [local app instructions](../README.md#run-the-app-locally). For a code-only change, see [testing without a database](testing.md#checks-without-a-database).

## Runtime and local environment

The application uses Next.js App Router, React, TypeScript, Better Auth, Prisma and **MySQL 8**. Use Node 24 as selected by `.nvmrc`, `package.json` and DDEV. See the [lockfile](../package-lock.json) for exact dependency versions. Prisma uses `@prisma/adapter-mariadb` with the MySQL provider and connection URL. Database timestamps are UTC.

The DDEV project `freiberio` runs at `https://freiberio.ddev.site`. `.ddev/config.next.yaml` exposes port 3000 and runs the development server. Preserve the existing database. Never reset a shared installation for tests.

Authentication, API handlers and database reads require a server; this is not a static export. Environment values and backups are private and must stay outside version control. `.env.example` is the template, never a source of production secrets.

The planned public site at `freiberio.de` and `www.freiberio.de` is separate from the Next.js app at `app.freiberio.de`. The standalone homepage files are outside this repository. App development uses the local DDEV address.

## Database setup

DDEV provisions an empty MySQL database named `db`. On a new installation, run `ddev exec npm run setup` from the repository root, then `ddev restart`. For German setup messages use `ddev exec npm run setup -- --lang=de`.

1. [Local configuration](../scripts/setup.mjs) creates a Git-ignored `.env` with a random authentication secret if the file is absent. Existing configuration is preserved. The default origin is `https://freiberio.ddev.site`.
2. Prisma generates the client. The [database initializer](../scripts/init-dev-db.ts) requires a DDEV project, a matching local app URL and the local MySQL service. It stops if it finds any tables or views. The default database URL is `mysql://db:db@db:3306/db`. Isolated tests can use a separate database on the same service with a name beginning with `freiberio` followed by lowercase letters or digits.
3. Prisma computes the difference from an empty schema to [schema.prisma](../prisma/schema.prisma). The MySQL client applies that definition directly. Setup creates no accounts, sessions, workspaces or sample records. Follow the [first account steps](authentication.md#new-accounts) using [Mailpit](smtp.md#1-try-it-now-with-mailpit).

### Existing databases

Skip setup. Use `ddev exec npm run db:generate` to refresh the client without changing tables. On a configured local installation, inspect schema differences with the following read-only command.

```sh
ddev exec npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma
```

Setup creates no migration history. SQL files stay local during pre-launch development, so `npm run db:migrate` depends on separately maintained migration files. Never apply old migrations to a database initialized from the current schema. A supported upgrade path is still pending. Preserve existing databases, local migrations and receipt storage. Do not reset a database to resolve a setup error.

F5 adds the `InvoiceMailAttempt` table, its workspace foreign key and an index. F6 adds its nullable unique `eventKey` and the related `InvoiceMailEvent` table. Existing installations need these additive changes before using this build, including for restores. Review the diff, preserve the current records, regenerate Prisma and restart the Next.js worker so it loads the new client. Existing attempts retain their outcomes. Only newly configured [SES submissions](smtp.md#invoice-delivery-events) have an event key.

If setup fails during table creation, inspect the schema first. MySQL can retain tables created before the failure. A second setup run will refuse a partially initialized database. Check for local configuration overrides if the URL check fails.

## Verification

See the [testing guide](testing.md) for unit, build, database and browser checks. New UI, accessible labels, validation, exports and generated documents must support [English and German](translations.md). Use the existing light and dark themes and check focus and contrast in both.

## Code map

Use the [reading guide](CODEBASE_READING_GUIDE.md) for a first pass. The [architecture and module index](architecture.md#module-index) links screens to business logic and tests. Check [business rules](business-rules.md) for calculations and [review priorities](codebase-review.md) for unresolved cases.

For shared controls, start with [selectors](../src/components/select-field.tsx), [dialogs](../src/components/dialog.tsx), [billing fields](../src/components/billing-fields.tsx), [billing validation](../src/lib/billing-validation.ts) and [VAT choices](../src/components/invoice-vat-fields.tsx). See [icons and sign-in](#icons-and-sign-in-page) for branding.

## Account authentication

Read [account authentication and recovery](authentication.md) before changing sign-in. Registration requires a Freiberufler and EÜR self-declaration on both client and server, followed by a single-use email link before account or session creation. The first owner can register on an empty installation. Registration then closes unless `ALLOW_SIGNUP=true`. Check the policy at request and redemption time.

Keep account access separate from mandatory [workspace initialization](encryption.md#workspace-initialization). Preserve verified-email-only password access, fresh-session checks, passkey verification, session revocation and the guarded [sole-owner reset](authentication.md#sole-owner-terminal-reset-without-smtp). Account recovery cannot decrypt the workspace. Use fictional accounts and [local Mailpit](smtp.md#1-try-it-now-with-mailpit) for tests.

## Routing

[The root page](../src/app/page.tsx) handles `/`. The [account page](../src/app/account/page.tsx) checks the session itself so recovery works before unlock. Other workspace pages use the `(workspace)` route group.

| URL                 | View                                        |
| ------------------- | ------------------------------------------- |
| `/`                 | Signed-in home overview                     |
| `/tracker`          | Timer, time edits, bulk billing and invoice selection |
| `/reports`          | Read-only time list, filters, totals and CSV export |
| `/clients`          | Client management                           |
| `/projects`         | Projects & Clients landing page with client filter |
| `/business-profile` | Business details and address                |
| `/business-profile/billing` | Billing defaults                    |
| `/business-profile/tax` | Tax details and VAT frequency           |
| `/business-profile/payment` | Payment details                     |
| `/account`          | Account access in Settings or standalone while locked |
| `/bank`             | CSV import, classification and payment matching |
| `/taxes`            | Income and VAT estimates and detailed form lines |
| `/taxes/review`     | Pending review across all years, for a selected year, or for a linked transaction |
| `/expenses`         | Expenses, supporting documents and asset register |
| `/backups`          | Encrypted/plaintext backup and restoration |
| `/invoices`         | Drafts and issued invoices                   |
| `/invoices/new`     | Unsaved draft editor                        |
| `/invoices/[id]`    | A draft or read-only issued invoice                    |

`src/lib/routes.ts` is the shared path map. `src/components/workspace-page.tsx` checks the session for Home and the `(workspace)` routes. Every workspace page renders the encryption gate before business views. Invoice existence is checked in the unlocked browser because the server has no plaintext invoice index; known invoice routes return the gate, then a local not-found error for absent IDs. Vault API handlers independently enforce authorization and workspace binding. `WorkspaceApp` is keyed by the canonical path so state cannot bleed between drafts.

Unauthenticated direct links return through `/signin?next=...`. `safeReturnPath` accepts only supported workspace paths and `/account`; never replace it with unrestricted redirects. `/` renders the authenticated home overview and sends other visitors to `/signin?next=%2F`. Sign-in defaults to `/`; explicit supported deep links still take precedence. Password and passkey sign-in retain the requested workspace destination; email-link sign-in goes through `/account` with a validated return path. Old recognized section hashes are translated with `router.replace`; new links never generate hashes. Creating a draft does not persist anything until Save; saving a new draft replaces `/invoices/new` with its ID URL.

Use `WorkspaceLink` from `src/components/navigation.tsx` for internal workspace links. It wraps Next Link and asks before discarding dirty business-profile or invoice forms. Modified clicks retain normal browser behaviour. Same-page clicks are a no-op. `useUnsavedChanges` registers blockers with the persistent root provider; native `beforeunload` covers leaving/reloading a dirty page. The encryption gate does not request confirmation just because the workspace is unlocked: browsers label that prompt as potential unsaved changes, which is misleading for a saved workspace. Reloading still locks the data. The gate subscribes to the vault with `useSyncExternalStore`; lock/unlock updates its display directly, including after internal navigation. Manual locking is available during saves and hides business views immediately; an already-sent encrypted request may still complete. Browsers control prompt wording; normal internal navigation is unaffected. Programmatic navigation following a successful save/delete is intentional and must update form state first.

`src/lib/navigation-history.ts` preserves Next's history state while recording entry positions. Its capture-phase popstate listener restores the original position when Back/Forward is cancelled, without inserting dummy entries. The small head script in `src/app/layout.tsx` captures the position **before hydration**: Next can overwrite custom history state before client modules execute. Guard installation is deferred to a microtask so Next installs its own wrappers first and React's development effect replay does not retain retired wrappers. Keep the reload regression test and browser-check cancellation after a full reload when changing Next or this code. Do not modify Next's private history fields.

The business profile layout keeps unsaved edits in memory inside the encryption gate across tab changes and Back and Forward navigation. Each page checks the session and preserves its own sign-in return path. Each tab validates and saves only its own fields, merging them into the current encrypted workspace. The first save can start on any tab using the existing defaults. A legal name is required when saving Business details. Leaving the profile, reloading or manually locking warns if any tab still has unsaved edits.

Read [dated business settings](accounting.md#dated-business-settings) before adding consumers of the business profile. Resolve dated fields through `profileOn` in `src/lib/profile-history.ts`. Finance screens receive just VAT status and frequency histories through `finance`. Use `taxSettingsOn` for suggestions on the relevant date. Saved facts take precedence. Review the [tax release checklist](accounting.md#adding-a-tax-year) before changing any published calculation.

## Billing and draft invariants

See [issuing and PDF export](invoicing-roadmap.md#issuing-and-pdf-export). The browser prepares issued snapshots in `src/lib/invoice-issue.ts`, validates them in `src/lib/vault/invoices.ts` and [stores each final PDF](architecture.md#original-invoice-pdfs) with the issued document. After issue the linked time stays locked as Billed. The home draft totals exclude issued records. Payload version 2 extends version 1 with numbering and issued records. The encryption envelope remains version 1. Run `node --import tsx tests/browser/invoice-browser.ts` on the host for fictional desktop and narrow-screen checks of settings, selection, issuing, download, [email attachments](invoicing-roadmap.md#email-attachments), [confirmed sending](invoicing-roadmap.md#sending-from-freiberio) and [manual sends](invoicing-roadmap.md#recording-invoice-delivery).

- Every project belongs to a client. Business addresses currently store Germany automatically; client countries are selectable.
- Project colours use 12 distinct named presets plus custom hex colours. `src/lib/project-colors.ts` supplies light/dark shades for labels, icons, stripes and report bars. Custom values are stored exactly (normalised to lowercase); only their displayed shades adjust for readability. Creation allocates an unused preset within the workspace (including archived projects), then the least-used preset after exhaustion. Browser operations are serialized locally; encrypted whole-workspace revision checks arbitrate competing devices. Editing offers the presets and a custom colour picker with a theme-aware preview; Browser validation accepts only six-digit hex colours. Omitting colour on edit preserves it.
- Hourly-rate precedence is project → client → business default, using only matching currencies. Blank means inherit; zero is an explicit zero rate. Currency changes never convert a saved rate silently.
- Completed **Billable** time can be added to one draft, individually or grouped by project/rate. Running timers appear in the tracker bar and enter the time-entry list only after Stop. Tracker/manual mode remembers the last selection. The timer start label opens a date/time editor before starting or while running. New timers default to the time Start is pressed unless explicitly backdated. Applying a running start change saves only its timestamp; future or invalid local times are rejected. The editor uses device-local time and preserves seconds when an existing start is left unchanged.
- Starts must be at or before the current time. The 31-day limit applies to manual entries and changes to either endpoint. Stop and edits that preserve both timestamps retain the [recorded interval](codebase-review.md#editing-a-stopped-timer). See the [time rules](business-rules.md#work-and-invoicing) for future ends, Reports, Home and issue.
- There is no separate draft title and no required invoice From/To range. The optional Billable time period filter is only a selection filter; changing it does not dirty the draft. Existing historical period values remain stored.
- Drafts snapshot descriptions, source durations, quantities, unit rates and VAT. Each draft has one currency. Preserve exact seconds until the billable quantity is edited. Calculate money in integer minor units with half-up line rounding; calculate VAT from the rounded net line amount.
- [Reviewing unsaved work](architecture.md#comparing-saved-records) leaves time links unchanged. Saving a draft reserves Billable time through the encrypted snapshot’s `invoiceLineId`. It cannot be edited, deleted or reassigned while linked. Removing a line/deleting a draft releases it. Browser graph validation, draft versions and ciphertext revision checks protect against duplicate linking and stale edits.
- Time-entry statuses are Billable, Non-billable and Billed. Do not introduce “Unbilled” as a replacement for Billable, or conflate these statuses with future invoice/payment states.
- In Tracker, select completed entries on the current page to change billing status. A draft or issued invoice locks its linked time. Only unlinked Billable entries for one client and currency can start an invoice. Reports displays running and finished entries and links to existing invoices. Use Tracker to change or continue work.
- VAT choices are Not set yet, 0%, 7%, 19%. There is no custom-rate field. Numeric rates are persisted, so historical nonstandard rates stay readable and unchanged when editing other data. Unset VAT is incomplete, not zero; the final total remains undetermined.
- 0% requires a reason. Five common service cases are offered with explanatory dropdown text. The visible export label is “This is an export outside of the EU”. The historical internal enum `OUTSIDE_GERMANY` is retained; its help refers to qualifying services and place of supply. Do not choose VAT treatment from a client's country alone. Specific exemptions require additional explanation; legacy reasons remain editable only when already saved.
- Invoicing covers professional services. Automatic FX pricing, payment collection and live bank synchronization are outside the current scope.

See [the invoicing roadmap](invoicing-roadmap.md) for detailed decisions, references and EUR reconciliation. Review current official requirements when implementing issuing or tax reporting; draft UI labels are not a compliance determination.

## Signed-in home overview

Home highlights time ready to invoice, drafts and upcoming deadlines. VAT reminders depend on the saved filing frequency. Until that is set, Home shows only income-tax dates and links to Tax details. The default destination is `/`. Time tracking is at `/tracker`.

The unlocked browser computes the dashboard from the complete decrypted snapshot and bounds the requested reporting period to at most 367 days. Aggregates cover all matching entries, including archived projects, rather than the tracker's first page. The old dashboard HTTP endpoint is retired. Month/year boundaries follow the browser's local timezone and entry start dates. Running timers and non-billable time do not contribute to earnings. Earnings use current project → client → business rates, retain exact seconds, round once per project, keep currencies separate and explicitly flag missing rates. These are estimates before VAT, not paid income or immutable invoice amounts. Zero is a valid rate. Draft amounts remain their saved snapshots; they are displayed separately and are never added to earnings. “Ready to invoice” covers all completed Billable entries not already reserved in a draft.

On Home, **Time by project** and **Estimated earnings** each default to **This month**. Switch either card to **This year** independently. The chart ranks the five projects with the most completed time in the selected period, including non-billable time, invoice-linked work and archived projects. Each bar shows the project's share of all completed time in that period. The chart stays available in an empty month if there is earlier work this year.

Reports shows **Unbilled, including drafts** for the selected period and filters. It includes completed billable time assigned to drafts. Compare it with Home only after accounting for the date range, filters and reserved time. The unit test covers a common period with 24 hours available and 7 hours reserved.

The home overview refreshes each minute, on window focus, cross-tab storage updates and the workspace refresh button. Failed refreshes keep any prior figures with a visible stale-data warning and retry action; initial loading and empty workspaces have distinct states.

Reminders show the next VAT and income-tax dates. Monthly and quarterly settings include advance VAT returns as well as the annual filing deadline. Yearly settings include only the annual VAT filing deadline. The annual reminder does not establish a payment due date. Income-tax advances and the standard annual income-tax return remain candidates. A calendar date in a future year does not imply support for that year's calculations.

Tax reminders are an in-app calendar, not email/push notifications or a filing/payment record. Dates use the current Berlin calendar day, advance to the next occurrence, and account for weekends and nationwide public holidays. Regional holidays, individual notices, adviser filing deadlines and permanent VAT extensions need individual checking; the UI explains these limits and links to official guidance. The rules were checked on 13 December 2026 against [§ 18 UStG](https://www.gesetze-im-internet.de/ustg_1980/__18.html) (monthly/quarterly VAT), [§ 37 EStG](https://www.gesetze-im-internet.de/estg/__37.html) (income-tax advances), [§ 149 AO](https://www.gesetze-im-internet.de/ao_1977/__149.html) (standard mandatory self-filed annual returns), [§ 108 AO](https://www.gesetze-im-internet.de/ao_1977/__108.html) (deadline shifts), and [§ 46 UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__46.html) (VAT extensions). Recheck current rules before release or changing this logic.

## Icons and sign-in page

The logged-in sidebar includes “Report an issue” on every workspace page. `src/components/report-issue.tsx` explains that GitHub reports are public and require a GitHub account, then links to existing issues or a new issue with static reproduction prompts. Both links open in a new tab; no workspace records, account details or current page URL are included. Keep the reminder to use fictional examples and redact screenshots. This is a public bug-reporting route, not a private support or security-reporting channel.

The public homepage is separate from the app. Sign-in and the workspace sidebar use the [logo as a Home link](../src/components/brand.tsx). Unlock, account access and password reset use the same artwork without a link. The [theme styles](../src/app/globals.css) select the [light](../public/logo-light.svg) or [dark](../public/logo-dark.svg) wordmark. Below 138 px of available logo space the header switches to the compact mark so the controls still fit.

**Nordic Teal (27 December 2026).** The [shared theme](../src/app/globals.css) uses separate colours for teal fills, text on those fills and links. In light mode, using the fill colour for text on selected rows would fall below 4.5:1. Keep muted text darker than secondary icons for the same reason. The backup shortcut stays teal even when due. Use amber for warnings and review, red for errors and destructive actions, and green for success. Preserve stored project colours when updating the brand. The [contrast checks](../tests/unit/project-colors.test.ts) cover both themes.

The [compact mark](../src/app/icon.svg) is also the browser SVG favicon. Keep its single filled path and 64 × 64 view box. After replacing it, run `npm run icons:generate` to rebuild the ICO, Apple touch icon, standard and maskable PNGs, pinned tab and Windows tiles. The [generator](../scripts/generate-icons.mjs) leaves the source SVG intact. Check [icon metadata](../src/app/layout.tsx) and the [web manifest](../src/app/manifest.ts) when changing asset names or sizes. There is no service worker or offline support.

## Encryption and workspace backups

Read the [encryption design](encryption.md) and [backup procedures](backups.md) before changing persistence. Business logic runs in the unlocked browser. Use [the local request functions](../src/lib/vault/local.ts) from components. `src/lib/vault/client.ts` queues the operations and publishes the encrypted result. The server stores authenticated ciphertext and synchronization metadata. Account metadata remains readable. Keys and unlock passphrases stay in the browser. The only readable business upload is [one explicitly confirmed email and PDF](encryption.md#confirmed-invoice-email).

Preserve mandatory browser setup, verified recovery keys, device-local wrapping, single initialization, workspace isolation, revision checks and the retired plaintext endpoints. Test changes with old payloads and complete [backups with files](backups.md#backups-with-files). Downloaded PDFs, CSVs, plaintext exports and old database copies can expose readable records.

Bank imports use `src/lib/bank-csv.ts` and `src/lib/bank.ts`. The [local writer](../src/lib/vault/bank.ts) delegates statement changes to [bank-imports.ts](../src/lib/vault/bank-imports.ts). Import one account per UTF-8 CSV with a header, up to 5 MiB and 10,000 rows. See [mapping, overlap checks and import history](accounting.md#statement-import-and-payments) and [payload versions](backups.md#accounts-and-invoice-history). Preserve account IDs, source facts and invoice numbering across imports and upgrades.

The [tax overview](../src/lib/tax-overview.ts) derives estimates from confirmed postings in the unlocked browser. Home and the sidebar share counts for unclassified bank rows and records awaiting review across all years. The [Taxes screen](accounting.md#taxes) filters by year and preserves the VAT period in review links. Blank VAT stays unknown. Invoice settlement follows allocations and leaves issued snapshots unchanged.

Bank, Expenses and Taxes share the native drawer and local draft guard. Keep the form and attached footer submitters together when changing save behaviour. The [browser checks](testing.md#bank-and-expense-browser-checks) cover layouts, keyboard and touch, reminder history and cross-account isolation.

DDEV mounts a private named volume for [encrypted supporting documents](encryption.md#supporting-documents). Include the volume and database together in infrastructure recovery. Matching runs in the unlocked browser. [Live bank connections](encryption.md#bank-statements-and-future-connections) need a separate privacy design.

## Remaining release work

Use the [release plan](development-backlog.md#release-plan) for priorities, acceptance criteria and production safeguards. The [test directory guide](testing.md#test-folders) lists the separate unit, browser, integration, fixture and annual test folders. Edit [profession calendars and expected results](../tests/annual/professions/) together when changing a scenario. The [annual regression guide](tax-year-testing.md) explains how both drivers select profiles and years, check coverage against enabled releases and replay dated events. Check the [2027 source review](accounting.md#preparing-2027) and [annual checklist](accounting.md#adding-a-tax-year) before enabling another year. The current preview remains limited to 2026.
