# Development handover

Updated: 13 December 2026. **Early development — not ready for use or deployment.** Read `AGENTS.md` before changing code. The README carries the public warning.

## Product decisions to preserve

- Freiberio is free, open-source time tracking and invoicing for freelancers in Germany, with clients worldwide. The repository is `https://github.com/joehuggans/freiberio`; the intended domain is `freiberio.de`. Keep the existing GPL-3.0-only licence.
- Keep the interface in English for now; German localisation comes later. Do not frame the product around one foreign client country.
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
| Schema and migrations                  | `prisma/schema.prisma`, `prisma/migrations/`                                                                                      |
| Tracker, reports, clients and projects | `src/components/workspace-app.tsx`, `src/app/api/workspace/route.ts`                                                              |
| Timer/manual input                     | `src/components/time-entry-bar.tsx`, `src/lib/manual-time.ts`, `src/lib/validation.ts`                                            |
| Business and client billing            | `src/components/business-profile.tsx`, `src/components/billing-fields.tsx`, `src/lib/billing.ts`, `src/lib/billing-validation.ts` |
| Draft invoices and calculations        | `src/components/invoices.tsx`, `src/app/api/invoices/route.ts`, `src/lib/invoices.ts`                                             |
| VAT choices and validation             | `src/components/invoice-vat-fields.tsx`, `src/lib/vat.ts`                                                                         |
| Shared selectors and dialogs           | `src/components/select-field.tsx`, `src/components/dialog.tsx`                                                                    |
| Public homepage/sign-in                | `src/components/sign-in.tsx`, `src/app/signin/page.tsx`                                                                           |
| Brand and device icons                 | `src/components/brand.tsx`, `scripts/generate-icons.mjs`, `public/icons/`, app icon/manifest files                                |

## Routing

Workspace pages use real Next.js routes under the `(workspace)` route group:

| URL                 | View                                        |
| ------------------- | ------------------------------------------- |
| `/tracker`          | Timer and time entries                      |
| `/reports`          | Filters, bulk billing status and CSV export |
| `/clients`          | Client management                           |
| `/projects`         | Project management                          |
| `/business-profile` | Seller details and billing defaults         |
| `/invoices`         | Saved drafts                                |
| `/invoices/new`     | Unsaved draft editor                        |
| `/invoices/[id]`    | A particular saved draft                    |

`src/lib/routes.ts` is the shared path map. `src/components/workspace-page.tsx` checks the session on every server-rendered page. Invoice pages also check workspace ownership and return a generic 404 for missing or foreign draft IDs. API handlers independently enforce authorization. `WorkspaceApp` is keyed by the canonical path so state cannot bleed between drafts.

Unauthenticated direct links return through `/signin?next=...`. `safeReturnPath` accepts only supported workspace paths; never replace it with unrestricted redirects. `/` sends authenticated visitors to `/tracker` and others to the public sign-in page. Old recognized section hashes are translated with `router.replace`; new links never generate hashes. Creating a draft does not persist anything until Save; saving a new draft replaces `/invoices/new` with its ID URL.

Use `WorkspaceLink` from `src/components/navigation.tsx` for internal workspace links. It wraps Next Link and asks before discarding dirty business-profile or invoice forms. Modified clicks retain normal browser behaviour. Same-page clicks are a no-op. `useUnsavedChanges` registers blockers with the persistent root provider; native `beforeunload` covers leaving/reloading a dirty page. Programmatic navigation following a successful save/delete is intentional and must update form state first.

`src/lib/navigation-history.ts` preserves Next's history state while recording entry positions. Its capture-phase popstate listener restores the original position when Back/Forward is cancelled, without inserting dummy entries. The small head script in `src/app/layout.tsx` captures the position **before hydration**: Next can overwrite custom history state before client modules execute. Guard installation is deferred to a microtask so Next installs its own wrappers first and React's development effect replay does not retain retired wrappers. Keep the reload regression test and browser-check cancellation after a full reload when changing Next or this code. Do not modify Next's private history fields.

## Billing and draft invariants

- Every project belongs to a client. Business addresses currently store Germany automatically; client countries are selectable.
- Hourly-rate precedence is project → client → business default, using only matching currencies. Blank means inherit; zero is an explicit zero rate. Currency changes never convert a saved rate silently.
- Completed **Billable** time can be added to one draft, individually or grouped by project/rate. Running timers appear in the tracker bar and enter the time-entry list only after Stop. Tracker/manual mode remembers the last selection.
- There is no separate draft title and no required invoice From/To range. The optional Billable time period filter is only a selection filter; changing it does not dirty the draft. Existing historical period values remain stored.
- Drafts snapshot descriptions, source durations, quantities, unit rates and VAT. Each draft has one currency. Preserve exact seconds until the billable quantity is edited. Calculate money in integer minor units with half-up line rounding; calculate VAT from the rounded net line amount.
- Linked time remains Billable but is reserved by `TimeEntry.invoiceLineId`. It cannot be edited, deleted or reassigned while linked. Removing a line/deleting a draft releases it. API transactions and version checks protect against duplicate linking and stale edits.
- Time-entry statuses are Billable, Non-billable and Billed. Do not introduce “Unbilled” as a replacement for Billable, or conflate these statuses with future invoice/payment states.
- VAT choices are Not set yet, 0%, 7%, 19%. There is no custom-rate field. Numeric rates are persisted, so historical nonstandard rates stay readable and unchanged when editing other data. Unset VAT is incomplete, not zero; the final total remains undetermined.
- 0% requires a reason. Five common service cases are offered with explanatory dropdown text. The visible export label is “This is an export outside of the EU.” The historical internal enum `OUTSIDE_GERMANY` is retained; its help refers to qualifying services and place of supply. Do not choose VAT treatment from a client's country alone. Specific exemptions require additional explanation; legacy reasons remain editable only when already saved.
- Start with services. No broad Accountable-style category picker, automatic FX pricing, payment collection or bank sync is implemented.

See [the invoicing roadmap](invoicing-roadmap.md) for detailed decisions, references and the later EUR reconciliation workflow. Review current official requirements when implementing issuing or tax reporting; draft UI labels are not a compliance determination.

## Icons and homepage

The public header links to GitHub with an icon and “Open source” label. The link opens in a new tab and remains available on small screens. There are no external badge/image dependencies.

`npm run icons:generate` regenerates device assets from the Freiberio F mark. Keep browser SVG/ICO, Apple touch icon, standard/maskable manifest icons, pinned-tab SVG and Windows tile assets consistent with the logo. Explicit icon metadata is in the root layout; the web manifest is `src/app/manifest.ts`. There is no service worker or offline support.

## Database changes in this work

Seven migrations are currently applied locally. The five additive invoice migrations introduced in this work are:

1. `20261213140000_invoice_foundations`
2. `20261213150000_client_hourly_rates`
3. `20261213170000_invoice_drafts`
4. `20261213180000_draft_line_vat`
5. `20261213190000_optional_draft_period`

The last migration makes legacy draft periods nullable; it does not drop saved period data. Routing and homepage links require no migration. Use migration files and preserve data; do not use `prisma migrate reset`. Private local database backups exist outside the repository and must not be copied into commits, screenshots or artifacts.

## Verification

Run commands in the repository through the existing DDEV environment:

```sh
ddev exec npm run version:check
ddev exec npm test
ddev exec npm run typecheck
ddev exec npm run build
```

`npm run test:integration` chains workspace, invoice and routing API/page suites. Run it only against a controlled local development/test environment with the app on port 3000 and the intended local database. The suites create fictional isolated accounts and remove their own fixtures; they are not read-only. An explicit production-database guard and disposable CI database are still backlog items.

```sh
ddev exec npm run test:integration
```

The routing suite checks authentication redirects, sign-in return URLs, all workspace pages, unknown routes, foreign/missing draft 404s and that visiting the new-draft page creates no database record. Navigation unit tests cover cancel/accept Back/Forward, forward-history replacement, preservation of router state and reloaded-entry positions.

The current CI check is `Version, tests and build`. It runs version validation, unit tests, type checking and a production build with dummy credentials; integration tests are not yet in CI. The following results are local checks, not a production audit.

Verified on 13 December 2026:

- All 24 unit tests passed, including the reload/history regression.
- Type checking, production build and version metadata checks passed.
- All three integration suites passed: workspace, invoice and routing/authorization coverage.
- Browser checks covered direct draft links, saving a new draft to its ID URL, reloading, Back/Forward, cancelling Back after reload, and cancelling/accepting sidebar navigation with unsaved edits.
- The public GitHub link points to the repository and fits desktop and 360px mobile layouts. Small screens use the icon with an accessible text label.
- The fictional browser-preview account and records were removed; no preview helper remains in the repository. The owner subsequently requested a local handover commit. No production deployment was made during this work.
- `git diff --check` passed.

When using browser automation with native confirmation dialogs, handle the dialog in the same tool call as the navigation. The browser test tooling may resolve an unattended dialog between calls; that can make a cancelled-navigation check appear to fail. Root-head script changes also require a full reload during development.

## Remaining release work

1. Implement invoice issuing, unique numbering, dates, party snapshots and immutable issued records. Separate invoice/payment states from time-entry status.
2. Implement and verify full PDF export before first deployment, including long/multipage invoices, supported characters, currencies and VAT wording. Structured e-invoices are separate work.
3. Complete the deferred production privacy/security work, including secret scanning, log review, server-only boundaries, isolated integration CI, dependency review and private backups. See [the security backlog](development-backlog.md); unchecked tasks are not implemented safeguards.
4. Configure CloudPanel and an owner-approved GitHub production deployment workflow. The protected environment was configured previously, but no deployment workflow or live environment secrets are configured in this work. Recheck repository settings before relying on them.
5. Later: payments/reconciliation, expenses, imports, VAT/EÜR exports, German localisation and optional bank integration. Do not add a closed-source split or subscription system without a separate product decision.
