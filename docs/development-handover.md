# Development handover

Updated: 13 December 2026. **Early development — not ready for use or deployment.** Read `AGENTS.md` before changing code. The README carries the public warning.

## Product decisions to preserve

- Freiberio is free, open-source time tracking and invoicing for freelancers in Germany, with clients worldwide. The repository is `https://github.com/joehuggans/freiberio`; the intended domain is `freiberio.de`. Keep the existing GPL-3.0-only licence.
- English and German are the only supported languages. All future features must include both translations; see [the translation guide](translations.md). Do not frame the product around one foreign client country.
- Use the existing sans-serif typography, blue light/dark palettes, icon theme toggle and device theme default. Keep logged-in text functional.
- The owner requires complete invoice PDF export before the first deployment. Homepage PDF wording describes the intended launch, not an implemented capability.
- Public installation and deployment instructions are deliberately deferred. Paid hosted services, donations and bank integration are possibilities, not agreed product or licensing changes.
- The owner requested a local commit of this work on 13 December 2026. A local commit does not authorize pushing, merging, publishing a release or deploying; those remain separate steps.

## Runtime and local environment

The application uses Next.js App Router, React, TypeScript, Better Auth, Prisma and **MySQL 8**. The current lockfile resolves Next 16.5.1 and Prisma 7.10.1; Node 24 is selected by `.nvmrc`, `package.json` and DDEV. Prisma's `@prisma/adapter-mariadb` driver supports the MySQL database; the provider and connection URL remain MySQL. Database timestamps are UTC.

The existing checkout is `/home/joe/web/freiberio`. DDEV project name: `freiberio`; local URL: `https://freiberio.ddev.site`. `.ddev/config.next.yaml` exposes port 3000 and runs the development server. The owner manages hosts-file changes. Reuse this environment and preserve its existing database; do not recreate/reset it to test a change.

Production is planned on CloudPanel with a Node.js process and MySQL. Authentication, API handlers and database reads require a server; this is not a static export. Environment values and backups are private and must stay outside version control. `.env.example` is the template, never a source of production secrets.

## Code map

| Area                                   | Primary files                                                                                                                     |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Auth and workspace isolation           | `src/lib/auth.ts`, `src/lib/workspace.ts`, `src/lib/db.ts`                                                                        |
| Schema and local migrations            | `prisma/schema.prisma` (tracked), `prisma/migrations/` (SQL ignored)                                                               |
| Tracker, reports, clients and projects | `src/components/workspace-app.tsx`, `src/lib/vault/workspace.ts`                                                              |
| Signed-in homepage and estimates       | `src/components/home-dashboard.tsx`, `src/lib/vault/data.ts`, `src/lib/dashboard.ts`, `src/lib/tax-reminders.ts`        |
| Timer/manual input                     | `src/components/time-entry-bar.tsx`, `src/lib/manual-time.ts`, `src/lib/validation.ts`                                            |
| Business and client billing            | `src/components/business-profile.tsx`, `src/components/billing-fields.tsx`, `src/lib/billing.ts`, `src/lib/billing-validation.ts` |
| Draft invoices and calculations        | `src/components/invoices.tsx`, `src/lib/vault/invoices.ts`, `src/lib/invoices.ts`                                             |
| VAT choices and validation             | `src/components/invoice-vat-fields.tsx`, `src/lib/vat.ts`                                                                         |
| Shared selectors and dialogs           | `src/components/select-field.tsx`, `src/components/dialog.tsx`                                                                    |
| Public homepage/sign-in                | `src/components/sign-in.tsx`, `src/app/signin/page.tsx`                                                                           |
| Brand and device icons                 | `src/components/brand.tsx`, `scripts/generate-icons.mjs`, `public/icons/`, app icon/manifest files                                |

## Account authentication

Read [account authentication and recovery](authentication.md). Better Auth 1.7.30 and its matching passkey plugin provide discoverable WebAuthn sign-in with required user verification and exact origin/RP binding. The `/account` page manages passkeys and email verification independently of the encryption gate, with links from both locked and unlocked workspaces. Password authentication is disabled, including direct sign-in, creation, change, verification and reset routes. The owner enrolled/tested their passkey and explicitly chose password retirement before recovery-email verification. Their remaining credential was removed; the temporary form, credential queries and automatic retirement hook are gone. Their passkey and existing sessions were preserved. New accounts verify email before registration and passkey onboarding. Email recovery requires a verified address, does not decrypt business data and revokes other account sessions.

DDEV captures account messages in local Mailpit; outside DDEV, SMTP must be configured. No real-owner credentials are enrolled by tooling and no encryption keys are sent to auth endpoints. `Passkey` was added with a reviewed additive local schema push; no production deployment scripts were added.

## Routing

Registration closes after the first account is created, unless `ALLOW_SIGNUP=true` explicitly enables it. Both the sign-in page and the server-side account-creation hook enforce this setting; an empty database still allows initial owner setup. On 13 December 2026, the current local installation had the override disabled, showed no registration controls and rejected a direct sign-up request with HTTP 403 without creating an account.

Workspace pages use real Next.js routes under the `(workspace)` route group:

| URL                 | View                                        |
| ------------------- | ------------------------------------------- |
| `/`                 | Signed-in home overview                     |
| `/tracker`          | Timer and time entries                      |
| `/reports`          | Filters, bulk billing status and CSV export |
| `/clients`          | Client management                           |
| `/projects`         | Project management                          |
| `/business-profile` | Seller details and billing defaults         |
| `/backups`          | Encrypted/plaintext backup and restoration |
| `/invoices`         | Saved drafts                                |
| `/invoices/new`     | Unsaved draft editor                        |
| `/invoices/[id]`    | A particular saved draft                    |

`src/lib/routes.ts` is the shared path map. `src/components/workspace-page.tsx` checks the session on every server-rendered page. Every workspace page renders the encryption gate before business views. Invoice existence is checked in the unlocked browser because the server has no plaintext invoice index; known invoice routes return the gate, then a local not-found error for absent IDs. Vault API handlers independently enforce authorization and workspace binding. `WorkspaceApp` is keyed by the canonical path so state cannot bleed between drafts.

Unauthenticated direct links return through `/signin?next=...`. `safeReturnPath` accepts only supported workspace paths and `/account`; never replace it with unrestricted redirects. `/` renders the authenticated home overview and sends other visitors to `/signin?next=%2F`. Sign-in defaults to `/`; explicit supported deep links still take precedence. The public introduction remains on `/signin`. Passkey sign-in retains the requested workspace destination; email sign-in goes through `/account` with a validated return path. Old recognized section hashes are translated with `router.replace`; new links never generate hashes. Creating a draft does not persist anything until Save; saving a new draft replaces `/invoices/new` with its ID URL.

Use `WorkspaceLink` from `src/components/navigation.tsx` for internal workspace links. It wraps Next Link and asks before discarding dirty business-profile or invoice forms. Modified clicks retain normal browser behaviour. Same-page clicks are a no-op. `useUnsavedChanges` registers blockers with the persistent root provider; native `beforeunload` covers leaving/reloading a dirty page. Programmatic navigation following a successful save/delete is intentional and must update form state first.

`src/lib/navigation-history.ts` preserves Next's history state while recording entry positions. Its capture-phase popstate listener restores the original position when Back/Forward is cancelled, without inserting dummy entries. The small head script in `src/app/layout.tsx` captures the position **before hydration**: Next can overwrite custom history state before client modules execute. Guard installation is deferred to a microtask so Next installs its own wrappers first and React's development effect replay does not retain retired wrappers. Keep the reload regression test and browser-check cancellation after a full reload when changing Next or this code. Do not modify Next's private history fields.

## Billing and draft invariants

- Every project belongs to a client. Business addresses currently store Germany automatically; client countries are selectable.
- Project colours use 12 distinct named presets plus custom hex colours. `src/lib/project-colors.ts` supplies light/dark shades for labels, icons, stripes and report bars. Custom values are stored exactly (normalised to lowercase); only their displayed shades adjust for readability. Creation allocates an unused preset within the workspace (including archived projects), then the least-used preset after exhaustion. Browser operations are serialized locally; encrypted whole-workspace revision checks arbitrate competing devices. Editing offers the presets and a custom colour picker with a theme-aware preview; Browser validation accepts only six-digit hex colours. Omitting colour on edit preserves it.
- Hourly-rate precedence is project → client → business default, using only matching currencies. Blank means inherit; zero is an explicit zero rate. Currency changes never convert a saved rate silently.
- Completed **Billable** time can be added to one draft, individually or grouped by project/rate. Running timers appear in the tracker bar and enter the time-entry list only after Stop. Tracker/manual mode remembers the last selection.
- There is no separate draft title and no required invoice From/To range. The optional Billable time period filter is only a selection filter; changing it does not dirty the draft. Existing historical period values remain stored.
- Drafts snapshot descriptions, source durations, quantities, unit rates and VAT. Each draft has one currency. Preserve exact seconds until the billable quantity is edited. Calculate money in integer minor units with half-up line rounding; calculate VAT from the rounded net line amount.
- Linked time remains Billable but is reserved by the encrypted snapshot’s `invoiceLineId`. It cannot be edited, deleted or reassigned while linked. Removing a line/deleting a draft releases it. Browser graph validation, draft versions and ciphertext revision checks protect against duplicate linking and stale edits.
- Time-entry statuses are Billable, Non-billable and Billed. Do not introduce “Unbilled” as a replacement for Billable, or conflate these statuses with future invoice/payment states.
- VAT choices are Not set yet, 0%, 7%, 19%. There is no custom-rate field. Numeric rates are persisted, so historical nonstandard rates stay readable and unchanged when editing other data. Unset VAT is incomplete, not zero; the final total remains undetermined.
- 0% requires a reason. Five common service cases are offered with explanatory dropdown text. The visible export label is “This is an export outside of the EU.” The historical internal enum `OUTSIDE_GERMANY` is retained; its help refers to qualifying services and place of supply. Do not choose VAT treatment from a client's country alone. Specific exemptions require additional explanation; legacy reasons remain editable only when already saved.
- Start with services. No broad Accountable-style category picker, automatic FX pricing, payment collection or bank sync is implemented.

See [the invoicing roadmap](invoicing-roadmap.md) for detailed decisions, references and the later EUR reconciliation workflow. Review current official requirements when implementing issuing or tax reporting; draft UI labels are not a compliance determination.

## Signed-in home overview

Home includes a welcome message, estimated month/year earnings, completed time totals, billable time ready to add to a draft, the five most recently updated drafts and German tax reminders. Business profile → Tax details now saves a VAT frequency: Monthly, Quarterly or Yearly. Existing and new profiles start at “Not set yet”; the homepage links to the setting and includes only income-tax dates until a frequency is chosen. The Home sidebar link and default sign-in destination are `/`; time tracking remains at `/tracker`.

The unlocked browser computes the dashboard from the complete decrypted snapshot and bounds the requested reporting period to at most 367 days. Aggregates cover all matching entries, including archived projects, rather than the tracker's first page. The old dashboard HTTP endpoint is retired. Month/year boundaries follow the browser's local timezone and entry start dates. Running timers and non-billable time do not contribute to earnings. Earnings use current project → client → business rates, retain exact seconds, round once per project, keep currencies separate and explicitly flag missing rates. These are estimates before VAT, not paid income or immutable invoice amounts. Zero is a valid rate. Draft amounts remain their saved snapshots; they are displayed separately and are never added to earnings. “Ready to invoice” covers all completed Billable entries not already reserved in a draft.

The home overview refreshes each minute, on window focus, cross-tab storage updates and the workspace refresh button. Failed refreshes keep any prior figures with a visible stale-data warning and retry action; initial loading and empty workspaces have distinct states.

Tax reminders show the next VAT item and the next income-tax item, ordered by date. Both remain visible when their dates coincide; there is at most one item per tax. VAT advance returns follow the saved monthly/quarterly frequency; all three configured frequencies also include the annual VAT return. Yearly excludes advance VAT returns. The annual reminder is a filing deadline, not a payment due date. Income-tax advances and the standard annual income-tax return remain candidates. The Germany badge has been removed. The historical local migration `20261213220000_vat_frequency` added `BusinessProfile.vatFrequency`; this field now lives inside the encrypted snapshot and the legacy table has been removed. SQL remains ignored; after generating the Prisma client for a schema change, restart the running dev process so its cached client picks up the new field.

Tax reminders are an in-app calendar, not email/push notifications or a filing/payment record. Dates use the current Berlin calendar day, advance to the next occurrence, and account for weekends and nationwide public holidays. Regional holidays, individual notices, adviser filing deadlines and permanent VAT extensions need individual checking; the UI explains these limits and links to official guidance. The rules were checked on 13 December 2026 against [§ 18 UStG](https://www.gesetze-im-internet.de/ustg_1980/__18.html) (monthly/quarterly VAT), [§ 37 EStG](https://www.gesetze-im-internet.de/estg/__37.html) (income-tax advances), [§ 149 AO](https://www.gesetze-im-internet.de/ao_1977/__149.html) (standard mandatory self-filed annual returns), [§ 108 AO](https://www.gesetze-im-internet.de/ao_1977/__108.html) (deadline shifts), and [§ 46 UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__46.html) (VAT extensions). Recheck current rules before release or changing this logic.

## Icons and public homepage

The logged-in sidebar includes “Report an issue” on every workspace page. `src/components/report-issue.tsx` explains that GitHub reports are public and require a GitHub account, then links to existing issues or a new issue with static reproduction prompts. Both links open in a new tab; no workspace records, account details or current page URL are included. Keep the reminder to use fictional examples and redact screenshots. This is a public bug-reporting route, not a private support or security-reporting channel.

The public header links to GitHub with an icon and “Open source” label. The link opens in a new tab and remains available on small screens. There are no external badge/image dependencies.

`npm run icons:generate` regenerates device assets from the Freiberio F mark. Keep browser SVG/ICO, Apple touch icon, standard/maskable manifest icons, pinned-tab SVG and Windows tile assets consistent with the logo. Explicit icon metadata is in the root layout; the web manifest is `src/app/manifest.ts`. There is no service worker or offline support.

## Encryption and workspace backups

Read [the encryption design](encryption.md) before changing any persistence or business-data flow. Setup is mandatory for every account. Keys are generated/imported in the browser; only a passphrase-wrapped device key may persist in browser storage. Decrypted snapshots stay in memory and lock on reload, sign-out, manual lock and 15 minutes without interaction.

`src/lib/vault/crypto.ts` uses native Web Crypto: 256-bit random recovery secrets, per-write HKDF-SHA-256 keys and AES-256-GCM. The versioned envelope authenticates workspace/key IDs and revision. Device wrapping uses PBKDF2-HMAC-SHA-256 at 600,000 iterations. Account/auth metadata is still readable. Browser delivery, device compromise, weak passphrases and rollback across fresh sessions remain limitations; do not claim independent auditing or universal quantum security.

`src/lib/vault/client.ts` dispatches business requests locally to `workspace.ts`, `invoices.ts` and `data.ts`. Network requests go to `/api/vault` with ciphertext only. `EncryptedWorkspace` stores a strict envelope, key ID and monotonically increasing revision. Conditional updates reject competing saves. The old workspace/invoice/profile/dashboard/backup HTTP endpoints return 410 after authentication; never reopen them for convenience.

The owner completed conversion using their own key. The temporary conversion screen, plaintext reader and legacy business tables are removed; see [the audit scope and results](encryption.md#completed-conversion-and-database-verification). New accounts build an empty snapshot locally with `createEmptyWorkspace()`, verify a generated key and an encrypt/decrypt roundtrip, then upload only an envelope to `POST /api/vault/setup`. The unique workspace ID prevents repeated/concurrent setup from overwriting an existing vault. `GET /api/vault/setup` returns 405. No server API accepts or returns business plaintext. Keep mandatory setup and independent backup/key-loss recovery; do not restore the retired conversion path. Old database pages and backups are not securely erased by deleting rows or tables.

The `/backups` screen defaults to encrypted download, retains optional plaintext exports and validates restored data in the browser before encrypting under the destination key. The current backup download and explicit replacement confirmation remain required. IDs stay inside isolated encrypted snapshots and no longer require remapping. The locked screen offers explicit replacement from a plaintext export after losing all keys. Only exported records can be recovered. Limits remain 64 MiB plaintext and 100,000 rows per top-level collection; encrypted request bodies are capped at 90 MiB. See [backup instructions](backups.md).

Future bank statement imports and invoice matching belong in the unlocked browser. Unattended bank sync needs a separate privacy design; do not give connectors the workspace key. Whole-snapshot storage may need encrypted chunking for large bank histories. No banking integration is implemented.

## Database changes in this work

The owner requested that SQL files remain outside version control while there is no production database. All SQL files, including migration SQL, are now ignored, and previously tracked SQL files have been removed from the Git index while preserving their local copies. Keep `prisma/schema.prisma` tracked. Do not force-add SQL files or restore the migration exception without a new owner decision.

Encryption first added `EncryptedWorkspace` with a reviewed additive local schema push. After the owner completed conversion, a read-only audit confirmed all six legacy business tables were empty and the sole workspace had a valid encrypted envelope. A second reviewed local schema push removed those empty tables and the generic `Workspace.name` column. The account and ciphertext were preserved; the encrypted row’s digest was unchanged. No production deployment/migration scripts were added. The earlier local migration history is preserved. The five additive invoice migrations introduced in this work are:

1. `20261213140000_invoice_foundations`
2. `20261213150000_client_hourly_rates`
3. `20261213170000_invoice_drafts`
4. `20261213180000_draft_line_vat`
5. `20261213190000_optional_draft_period`

The last migration makes legacy draft periods nullable; it does not drop saved period data. Routing and homepage links require no migration. Preserve the existing local database and local migration files; do not use `prisma migrate reset`. Private local database backups exist outside the repository and must not be copied into commits, screenshots or artifacts.

The current `setup` and `db:migrate` scripts still use `prisma migrate deploy` and therefore depend on these local SQL files. A fresh checkout will not have them and cannot initialize the database with those scripts. Before supporting fresh installations or deployment, agree and implement a reproducible database setup workflow, against the current encrypted-only schema. The old business-table migrations and their timer constraints describe the retired plaintext design; they are not a current initialization recipe. Do not replace migration deployment with an automatic reset or a potentially destructive schema push against the existing database.

`20261213200000_project_color_palette` introduced the initial palette and changed only project colours and their schema default. The owner then requested fewer, more distinct colours and custom colour support. `20261213210000_twelve_project_colors` reassigns existing projects from the final 12 presets in creation order within each workspace, including archived projects, repeating only after 12. All six existing local projects received different presets. The migration was also checked against a fictional workspace with 24 projects: each preset was assigned exactly twice.

## Verification

Run commands in the repository through the existing DDEV environment:

```sh
ddev exec npm run version:check
ddev exec npm test
ddev exec npm run typecheck
ddev exec npm run build
```

`npm run test:integration` chains encryption HTTP/database, routing/gating and localization suites. `npm run test:passkeys` runs on the host against the same local DDEV app using installed Brave, Playwright Core, virtual authenticators and Mailpit; see [authentication test instructions](authentication.md#implementation-and-verification). Run only against the existing local DDEV app on port 3000. Fixtures are fictional and removed in `finally`. Plaintext API suites were replaced when those APIs were retired: browser data/transport tests now cover CRUD, timers, invoice arithmetic/reservations, currency/rate snapshots, dashboard/CSV, atomic local failures and ciphertext-only saves. The encryption integration suite covers mandatory initialization, absent legacy reader, rejection of repeated/concurrent setup, account isolation, conflicts, key-loss replacement and retired endpoint denial. A disposable integration CI database remains release work.

```sh
ddev exec npm run test:integration
```

The routing suite checks authentication redirects, sign-in return URLs, mandatory encryption gates on every workspace route, unknown-route 404s, absence of private data in server HTML and that visiting the new-draft page leaves the encrypted snapshot unchanged. Missing draft IDs are now resolved after browser unlock. Navigation unit tests cover cancel/accept Back/Forward, forward-history replacement, preservation of router state and reloaded-entry positions.

The current CI check is `Version, tests and build`. It runs version validation, unit tests, type checking and a production build with dummy credentials; integration tests are not yet in CI. The following results are local checks, not a production audit.

Verified on 13 December 2026:

- Password transition removal: the owner had one registered passkey but an unverified email, so the old credential was still present. After the owner explicitly chose retirement before email verification, deleted that credential without reading its hash. The final metadata audit found one user, one passkey, zero password-bearing rows and zero credential-provider records; the encrypted workspace checksum was unchanged. Existing sessions were preserved and email recovery remains unavailable until verification. Removed the temporary UI/queries/retirement hook, disabled password authentication and blocked its HTTP routes. All 63 unit tests, three integration suites, TypeScript, production build and version checks passed. Updated the virtual-authenticator suite to prove that even a seeded old hash cannot enable password login, and that passkey enrollment/testing, email verification/recovery, session revocation and separate local unlock still work. Sign-in button/help/recovery-link spacing was checked in English/German on desktop and mobile, and the long German heading was made responsive. Fixtures and temporary audit helpers were removed; no schema/deployment migration was needed.
- Passkey authentication: all 63 unit tests, three integration suites, TypeScript, production build and version checks passed. The host browser suite used real WebAuthn ceremonies with virtual authenticators to verify enrollment/names, origin binding, required user verification, signature and replay rejection, verified-email transition, password retirement, session revocation, account isolation, fresh-session checks, deep links, and separate vault unlock. A fresh browser recovered through email, removed its lost passkey and registered a replacement; expired/replayed email links failed. English/German account layouts passed at 360×640 dark and 1280×900 light. Fixed early enrollment input so a name typed before hydration is retained. Fictional users and their mail were removed. The real database still had one user, one vault, no passkeys and its original password credential; the encrypted row's digest matched the pre-authentication baseline. At that stage the owner’s enrollment was still pending; subsequent retirement is recorded above. Production SMTP, an isolated first-owner onboarding test and independent security review remain release work; see the dependency advisory in the security backlog.
- Conversion retirement: the owner enabled encryption; a read-only audit found one valid encrypted envelope, no unencrypted workspace and zero rows in all six legacy business tables. Removed the temporary UI/reader/fingerprint code, obsolete tables and generic workspace-name column. The account and encrypted row were preserved, with an identical ciphertext digest before removal and after all tests. The audit did not use the owner's key or decrypt their records; historical database copies/log files were not erased. All 60 unit tests, three integration suites, TypeScript, production build and version checks passed. An isolated fictional account completed mandatory setup in English/German (1280×900 light and 360×640 dark), then reloaded and unlocked with its local passphrase. No legacy GET request, overflow or browser error occurred. Test accounts and temporary helpers were removed.
- Earlier encryption setup follow-up (before conversion retirement): the button explained unfinished backup/key/passphrase/acknowledgement steps in English and German. Saved backups are compared using all business fields while ignoring the export timestamp, so a reload does not reject unchanged data. All 62 unit tests, type checking and production build passed. An isolated browser confirmed the missing-backup explanation, successful verification with a different export timestamp, and button enablement in both languages with no overflow at 360px. No user account conversion was performed; the fictional test account was removed.
- Browser encryption: 57 unit tests, all three current integration suites, type checking, production build and version validation passed. Coverage includes authenticated encryption/tampering, local key wrapping, ciphertext-only transport, browser business invariants, one-time conversion, account isolation, stale/concurrent saves and key-loss replacement. Browser checks used only a fictional account: existing-data backup/key verification, conversion, encrypted backup preview/restore, correct/wrong local passphrases, locking, key import/forgetting, plaintext recovery under a new key, internal navigation and an invoice edit/reload preserving totals and linked time. English/German controls were checked at 360×640 dark and 1280×900 light; the lock control was made compact to remove mobile overflow, and no browser errors remained. The fictional account and helpers were removed. At that stage the owner’s records still awaited their own key setup; the subsequent completed conversion and retirement are recorded above. No production deployment scripts were added. This is functional verification, not an independent security audit.
- English/German localization: all 43 unit tests, five integration suites, version validation, type checking and production build passed. Checks cover language negotiation, cookie precedence, catalogue placeholders, formatting, server HTML/metadata, manifest, 404s, translated CSV headings/statuses with unchanged user data, and tax reminders with identical dates. Browser checks at 360×640 dark and 1280×900 light confirmed remembered selection, translated VAT controls/errors, preserved unsaved profile/invoice edits across language changes, saved draft reload, logo navigation and cancellation, and no horizontal overflow or browser errors. The fictional preview account and records were removed. The site meta title names freelancers in Germany in both languages; the logo links Home using the existing navigation guard.
- Reminder selection now keeps one upcoming obligation per tax, so the 11 January 2027 VAT deadline appears alongside the 10 March 2027 quarterly income-tax advance. All 36 unit tests, dashboard integration checks, version validation, type checking and the production build passed. Regression cases cover shared due dates, annual returns for both taxes and independent rollover after Berlin midnight.
- VAT-frequency follow-up: all 35 unit tests, version validation, type checking, production build and dashboard integration checks passed. Coverage includes monthly/quarterly/yearly selection, annual VAT returns, Berlin due-day boundaries, saving/reloading all choices, invalid values, omitted-field preservation and workspace isolation. Browser checks at 1280×900 light and 360×640 dark confirmed dropdown descriptions and keyboard selection, saved Quarterly after reload, Yearly selection, no Germany tag, no horizontal overflow and no browser errors. The fictional preview account and helper were removed afterwards.
- All 33 unit tests passed, including the reload/history regression, earnings calculations, Berlin/DST reporting boundaries, tax-date rollover/holiday handling, palette allocation/validation and at least 4.5:1 contrast for all 12 presets and sampled custom colours across the RGB spectrum on the background, panel and raised surfaces in both themes.
- Type checking, production build and version metadata checks passed.
- All four integration suites passed: workspace, invoice, routing/authorization and dashboard coverage. The dashboard checks include more than 50 entries, currency separation, missing rates, running/non-billable exclusions, reserved time, all-draft totals, month/year boundaries and a foreign workspace.
- The workspace suite also verifies preset/custom colour editing and preservation, rejection of invalid colour input, concurrent unused-colour assignment, archived-project colours, workspace isolation and balanced reuse after all 12 presets are used.
- The 12-colour picker was checked at 1280×900 in light mode and 360×640 in dark mode. Keyboard selection, preset/custom switching, saving/reloading custom black, and readable black/white previews worked, with no horizontal overflow or browser errors. The fictional preview workspace and helper were removed afterwards.
- Browser checks covered direct draft links, saving a new draft to its ID URL, reloading, Back/Forward, cancelling Back after reload, and cancelling/accepting sidebar navigation with unsaved edits.
- Home was checked with empty and populated fictional workspaces at 1440px in light mode and 360px in dark mode. Default sign-in, month/year switching, draft links, Home navigation with dirty drafts, offline stale-data warnings and recovery via Retry worked. There was no horizontal overflow or browser error during normal use. Temporary homepage fixtures and the preview helper were removed after verification.
- The public GitHub link points to the repository and fits desktop and 360px mobile layouts. Small screens use the icon with an accessible text label.
- The workspace issue-reporting dialog was checked at 1280×800 in light mode and 360×640 in dark mode. The report link opens GitHub sign-in in a separate tab with the static prompts preserved in its return URL. Escape restores keyboard focus; cancelling leaves unsaved business-profile edits intact, and no account or form values appear in either external link. No issue was submitted. All 24 unit tests, version validation, type checking and the production build passed after this addition. The fictional preview account and helper script were removed.
- The fictional browser-preview account and records were removed; no preview helper remains in the repository. The owner subsequently requested a local handover commit. No production deployment was made during this work.
- `git diff --check` passed.

When using browser automation with native confirmation dialogs, handle the dialog in the same tool call as the navigation. The browser test tooling may resolve an unattended dialog between calls; that can make a cancelled-navigation check appear to fail. Root-head script changes also require a full reload during development.

For browser checks on this workstation, obtain the bundled `chrome-devtools` CLI through the IDE's `get_chrome_connect_cli` tool. Its default Google Chrome path is absent; the installed Chromium-based Brave browser works with `start --executablePath /usr/bin/brave-browser --isolated true --headless true`, followed by `new_page https://freiberio.ddev.site`. Run the CLI outside the shell sandbox if its daemon cannot start there. Use an isolated profile and fictional local accounts, then remove the fixtures. No browser installation inside DDEV is needed for this setup.

## Remaining release work

1. Implement invoice issuing, unique numbering, dates, party snapshots and immutable issued records. Separate invoice/payment states from time-entry status.
2. Implement and verify full PDF export before first deployment, including long/multipage invoices, supported characters, currencies and VAT wording. Structured e-invoices are separate work.
3. Complete the deferred production privacy/security work, including secret scanning, log review, server-only boundaries, isolated integration CI, dependency review and private backups. See [the security backlog](development-backlog.md); unchecked tasks are not implemented safeguards.
4. Configure CloudPanel and an owner-approved GitHub production deployment workflow. The protected environment was configured previously, but no deployment workflow or live environment secrets are configured in this work. Recheck repository settings before relying on them.
   Agree and implement reproducible database initialization before deployment or fresh installations; SQL migrations are currently local-only at the owner's request.
5. Later: payments/reconciliation, expenses, imports, VAT/EÜR exports and optional bank integration. All of these must support English and German. Do not add a closed-source split or subscription system without a separate product decision.
