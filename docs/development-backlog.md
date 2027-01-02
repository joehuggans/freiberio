# Development backlog

## Release plan

**Development only. Use fictional data.** The [README](../README.md#what-works-today) describes what can be tested now. The steps below describe what still needs to happen. Keep the warning until the release checks are complete. Record each result against a commit, with the environment, reviewer, evidence and unresolved exceptions. Keep private evidence outside the repository.

**Freigabeplan.** Vor dem Einsatz mit echten Daten müssen wir die Buchungshistorie, die Steuerberechnungen und Rechnungen unabhängig prüfen lassen sowie Datenschutz, Datensicherung und Wiederherstellung testen. Die Jahrestests umfassen elf Berufsbilder und alle 84 auswählbaren Ausgabenkategorien. Die [34 Grenzfälle](tax-year-testing.md#annual-edge-cases) laufen bei jedem Push und Pull Request. Weitere Varianten, separate Lasttests und die Prüfung der Steuerregeln für 2027 stehen noch aus. Die Steuervorschau bleibt auf 2026 beschränkt.

### 1. Establish the financial baseline

- [x] Replay the [2026 architect example](tax-year-testing.md#worked-example-for-2026) against separately calculated amounts. Compare each quarter, annual VAT and EÜR, including after encrypted restores. Exercise issuing and tax review in both languages.
- [x] Run the [2026 consulting engineer](tax-year-testing.md#consulting-engineer-in-2026) through the same drivers. Check monthly VAT, partial and late payments, private transfers and two accounts. Discover new calendar and journal pairs automatically.
- [x] Reuse the profession calendars, regression checks and edge cases across years. Keep [year inputs and independent journal changes](tax-year-testing.md#changing-one-year) separate. Check leap years, adjacent dates and field changes without enabling a new calculator.
- [x] Check [each practice for every enabled year](tax-year-testing.md#reuse-across-years). Match the rule revision, use independent form fields and verify that a January credit survives encrypted restore without changing the prior year.
- [x] Replay the [2026 web developer](tax-year-testing.md#web-developer-in-2026) with UK business clients. Enter conversion fees in GBP, reconcile a single EUR account and check the VAT valuation separately from the bank rate.
- [x] Run the [translator](tax-year-testing.md#translator-in-2026) with domestic, Austrian and UK clients and the [journalist](tax-year-testing.md#journalist-in-2026) with two VAT rates, late payments and mixed-use expenses.
- [x] Check depreciation and a quarter without sales for the [artist](tax-year-testing.md#artist-in-2026). Check gross costs and the absence of VAT worksheets for the [domestic interpreter](tax-year-testing.md#interpreter-in-2026).
- [x] Check [lawyer](tax-year-testing.md#lawyer-in-2026) instalments, shared credits and replacement invoices. Check delayed GBP settlements, missing valuations and VAT refunds for the [patent attorney](tax-year-testing.md#patent-attorney-in-2026).
- [x] Reopen the [tax adviser's](tax-year-testing.md#tax-adviser-in-2026) June backup after moving office. Check rent, year-end receipts and the address on issued invoices.
- [x] Replay the [physician's taxable expert reports](tax-year-testing.md#physician-in-2026). Verify that exempt and mixed payments and expenses with other exempt status remain unresolved.
- [x] Report [expense category coverage](tax-year-testing.md#expense-category-coverage) by profession and tax year. Distinguish verified postings, expected reviews and gaps.
- [ ] Have a second person verify the arithmetic and a German tax professional review the assumptions. Record any differences and the review decision before accepting the baseline.
- [ ] Extend the [profile matrix](tax-year-testing.md#profiles-to-cover) with opening balances and adjacent enabled years. Keep calculation of exempt services deferred. Require every enabled year to pass before merge.
- [x] Run [34 annual edge cases](tax-year-testing.md#annual-edge-cases) with the normal tests on each push and pull request. Check changed and unaffected periods, source entries, exclusions, pending reviews and encrypted restoration. Include settings history, external invoices, direct receipts and mixed-use asset restrictions.
- [x] Check [mixed-rate instalments](tax-year-testing.md#mixed-rate-instalments), repeated imports without transaction IDs on two accounts, overpayments and partial refunds, cross-year GBP settlement, a dated VAT transition, depreciation projections and repeated encrypted restoration of a synthetic version 5 workspace.
- [x] Check [three mixed-rate receipts and a middle reversal](tax-year-testing.md#reversing-the-middle-instalment). Reopen affected confirmations when rematching an earlier payment. Cover payment date corrections, split expense evidence, partial reversals, ambiguous imports, an open invoice spanning a VAT status change and a historical expense correction.
- [ ] Extend [edge coverage](tax-year-testing.md#coverage-and-limits) to partial refunds after formal adjustments, actual asset disposal and a pair of verified adjacent years as the workflows become available. Verify recovery with archived fixtures and on a fresh device.
- [ ] Complete the [2027 source review](accounting.md#preparing-2027) in parallel. Until calculations are verified, allow recording and review for unsupported years without offering unverified totals.

**Done when** a deliberately misplaced payment or altered cent fails the correct period and field, and a clean run reproduces every reviewed historical result.

### 2. Preserve accounting history and resolve corrections

- [ ] Protect [restored drafts with conflicting prices](codebase-review.md#restored-draft-prices). Compare stored line amounts with the result of pricing the original inputs. Show the affected lines and the saved and recalculated net, VAT and total. Require confirmation before overwriting them, even on a notes-only save. Let users cancel without losing their edits. Keep [older backups](../tests/unit/workspace-backup.test.ts) readable without automatic repairs and retain strict issue checks. Test both languages and ensure consistent drafts save without a prompt.
- [ ] Record who changed what, when and why, with prior versions and links to supporting evidence. Cover imports, expenses, payments, valuations, allocations, evidence, undo and reversals. Provide a readable history inside the encrypted workspace. Review traceability with a qualified adviser against [§ 146 AO](https://www.gesetze-im-internet.de/ao_1977/__146.html).
- [x] Preserve [street corrections](accounting.md#what-changes-after-a-correction) without blocking the annual VAT balance.
- [x] Track partial and full [EUR refunds](accounting.md#matching-a-customer-refund) against customer credit and show the remaining balance.
- [ ] Decide how to handle refunds involving foreign currencies, fees or a single debit covering multiple invoices. Keep the current restrictions until those cases are verified.
- [ ] Resolve the tax effects of cancellations, replacements and refunds for each affected return. Preserve the original contributions, show any difference and leave unrelated checks open.
- [ ] Follow the [submission sequence](accounting.md#implementation-sequence-for-submission-tracking). Preserve exact submitted figures and lock each return separately. Check every write and restore. Route a later change through a linked amendment showing the original, proposed amounts and differences.
- [ ] Compare [rule revisions](accounting.md#corrections-to-released-rules) on the same saved facts. Request review only where a change affects the result.

**Done when** a late bill, altered instalment, undo, old backup or new rule cannot silently change a recorded submission. An independent reviewer can trace an amended amount back to the original document.

### Independent Financial and Regulatory Audit

**Planned after [reliability P1](complexity-reduction-plan.md#after-p7--review-the-documented-bugs) and the [accounting history and corrections work](#2-preserve-accounting-history-and-resolve-corrections).** Repeat for each supported tax year and revisit affected cases when rules or form mappings change.

- [ ] Prepare fictional [practice calendars and edge cases](tax-year-testing.md) tied to a commit, tax year and rule revision. Ask independent reviewers and at least three AI providers to calculate the same cases separately before seeing Freiberio's results, expected journals or each other's answers. Record assumptions, methods and year-specific primary sources.
- [ ] Compare EÜR, UStVA and annual VAT field by field, tracing amounts, dates, rounding, exclusions and pending reviews back to individual transactions. Include foreign currency, depreciation, cancellations, refunds and amendments. Review the implementation and accounting history against the findings.
- [ ] Invite public verification in English and German through the GitHub README and a page on the separate project website. Offer a single calculation someone can check without installing the app, links to full scenarios and a way to submit reproducible findings through issues or pull requests. Publish the evidence, review status and unresolved questions. Use fictional data only and keep security reports private.
- [ ] Investigate discrepancies against primary sources, record decisions and add regression tests for confirmed errors. Keep uncertain treatments out of automatic totals. Model agreement cannot replace independent arithmetic checks or German tax professional review. Leave those release checks open if reviewers are unavailable.

### 3. Verify invoices and tax results

- [ ] Arrange independent review with a German tax professional. Compare complete fictional years against the applicable forms and guidance, including cent rounding, VAT timing, foreign services, depreciation, year-end payments and exclusions. Resolve differences before enabling each year.
- [ ] Complete the [invoice release checks](invoicing-roadmap.md#first-deployment-requirement) for original and adjusted documents. Review numbering, payment instructions, currencies, VAT wording, character coverage, long PDFs, replacements, cancellations and actual refunds in both languages.
- [ ] Determine required inbound and outbound structured invoice scenarios. Implement and validate the formats needed for the intended launch scope, including an assessment of XRechnung and ZUGFeRD. Identify unsupported cases before issue. Retain the original documents.
- [ ] Make each unresolved tax item actionable. Explain what is missing, what is excluded and what must be handled separately. Prepare an accountant export with records, evidence and traceable figures. Warn before exporting readable data.

**Done when** reviewers can reconcile the supported forms to source records and the application clearly identifies incomplete cases. The scope must distinguish a worksheet, a recorded external submission and electronic filing.

### 4. Prove security, upgrades and recovery

Start this work alongside the financial checks. Complete it before hosting real records.

- [ ] Complete the [security checklist](#privacy-and-security-safeguards) and arrange independent review of authentication, workspace isolation, encryption, key handling, browser code delivery and production configuration. Check security headers, trusted proxies, shared request limits, [mail abuse controls](smtp.md#4-limit-account-email) and log redaction. Restrict access during initial owner registration.
- [ ] Define the [database upgrade path](development.md#existing-databases). Rehearse a fresh install, an upgrade from each supported version, interruption and rollback. Validate older encrypted payloads and document inventories. Keep newer data readable during recovery.
- [ ] Automate restricted, encrypted backups of MySQL and private receipt storage together. Agree the acceptable recovery time and data loss. Restore onto a clean server and record measured results. Separately rehearse a new device with a user-held recovery key and [portable backup](backups.md#backups-with-files).
- [ ] Agree privacy notices, account metadata handling, export, retention, legal holds, deletion, incident response and a private support route. Explain the consequences of losing every usable key.

**Done when** the recovery drills preserve complete files, invoice numbers, history, tax figures and account isolation. Verify failed saves and restores leave the previous workspace usable. Resolve release-blocking review findings and repeat affected tests.

### 5. Test day-to-day use and capacity

- [ ] Walk through registration, key verification, business and VAT settings, the first client and invoice, statement matching, expenses, tax review and backup without developer assistance. Test both languages, mobile and desktop, keyboard, screen readers, zoom, focus and contrast.
- [ ] Test expired sessions, interrupted uploads, slow connections, simultaneous tabs, stale revisions and missing evidence. Explain what was saved and how to retry safely.
- [ ] Run [repeatable stress tests](tax-year-testing.md#planned-stress-tests) separately on a schedule and before release. Measure unlock, save, import, reports, export and restore with several years of fictional data. Start with 10,000 bank rows, 5,000 expenses and 2,000 invoices. Test small devices and slow uploads. Set performance budgets from the results before changing the encrypted storage design.
- [ ] Show remaining [document capacity](encryption.md#supporting-documents) before users reach the byte or object limit. Test approaching, reaching and exceeding both limits, including recovery with a full inventory.

**Done when** the complete workflow is reproducible in English and German, users can recover from ordinary errors and no limit causes silent data loss.

### 6. Pilot and release

- [ ] Start with a supervised, fictional-data pilot after the preceding checks. Include users with different VAT reporting frequencies. Trace a service from time entry through billing and payment, correct a prior period, prepare the year and restore on a fresh device.
- [ ] Resolve pilot failures and add regression cases. Before admitting real records, document the independent reviews, allowed use cases, unsupported cases, recovery results and approval to proceed.
- [ ] Rehearse a controlled release with health, mail, capacity and backup monitoring, private incident reporting and a tested rollback. Publish the exact supported scope, year, release notes and recovery instructions. Recheck the README warning at release.

**Done when** a release owner can demonstrate the full workflow and restoration, explain the remaining limits and identify who handles a failed deployment or incorrect calculation.

## Privacy and security safeguards

Freiberio requires [browser encryption](encryption.md) and supports [backup recovery](backups.md) and [account authentication](authentication.md). The following checklist tracks the outstanding production safeguards.

### Existing safeguards

- Git ignores local environment files, private keys, database dumps, backups, logs and SQL files, including migration SQL. The example environment file and `prisma/schema.prisma` remain tracked.
- The current CI workflow uses dummy build credentials, a read-only token and actions pinned to full commit SHAs. It does not use production credentials or deploy the application.
- [Local integration tests](../tests/integration/encryption-integration.ts) cover cross-workspace ciphertext access and mandatory initialization. CI currently runs unit tests, type checks and a production build. Adding isolated database and browser checks remains open.

### Repository settings to verify

- [ ] Require pull requests and the `Version, tests and build` check on the default branch. Require an up-to-date branch and block force pushes, deletion and bypasses.
- [ ] Verify secret scanning and push protection where available.
- [ ] Protect the `production` environment with required deployment approval and disable administrator bypass.

### 1. Prevent accidental publication

- [ ] Add local secret scanning before commits/pushes, using maintained tooling and narrowly scoped exceptions for known dummy fixtures.
- [ ] Add a required CI secret scan, with findings redacted so the scanner cannot print a credential into public logs.
- [ ] Add a check for accidentally tracked private files: real environment files, keys, dumps, backups, user exports and uploads. Allow harmless templates and `prisma/schema.prisma`; SQL migration files have no exception under the current pre-launch policy.
- [ ] Review staged changes before publishing, including documentation, screenshots, issue attachments and test fixtures. Use fictional customer data throughout.
- [ ] Document that local hooks can be bypassed and `.gitignore` does not protect files already tracked or force-added. CI runs after a push and therefore cannot undo public disclosure.

Acceptance: synthetic scanner fixtures verify detection without using real credentials; known safe templates and the Prisma schema pass, while SQL files are rejected; checks report filenames or rule IDs without secret values; the CI check is required before merge.

### 2. Separate tests, deployment and production secrets

- [ ] Keep live database credentials and the authentication secret on the production server, readable only by the accounts that need them and outside publicly served directories.
- [ ] Store the deployment credential only in protected `production` environment secrets, not repository-wide variables or secrets. Use a dedicated deployment account with limited permissions rather than root access.
- [ ] Make the future deployment job explicitly reference `production`, wait for the owner's approval and deploy only an approved release/commit that passed checks. Configure allowed deployment branches/tags as part of that workflow.
- [ ] Keep fork pull-request jobs on disposable GitHub-hosted runners with dummy credentials and test data. Never execute untrusted PR code with production secrets, including through `pull_request_target` or downloaded artifacts.
- [ ] Review workflow, dependency and deployment-script changes before approving a deployment. Environment approval allows the approved job to use its secrets; it does not prevent that code from disclosing them.
- [ ] Keep production environment files, uploads, receipts, backups and private configuration out of CI artifacts and caches.

Acceptance: PR jobs cannot access production credentials; a deployment remains pending until the owner approves it; approval does not grant another user access to the server; no real secret is present in build output or logs.

### 3. Prevent browser and log exposure

- [ ] Add server-only boundaries to modules that handle credentials, authentication and database access, with verification appropriate to the installed Next.js version.
- [ ] Keep secrets out of `NEXT_PUBLIC_*`, Next.js `env` configuration, client props, API responses and browser bundles.
- [ ] Review and sanitise unexpected-error logging. The plaintext workspace API was retired during encryption work. Audit all remaining authentication, transport and infrastructure logs for credentials, payloads and customer records.
- [ ] Review authentication logs, CI failure output and deployment logs. Do not rely solely on GitHub's automatic secret masking, particularly for transformed values.

Acceptance: server modules cannot accidentally be imported into client code; controlled errors and synthetic marker checks demonstrate that secrets/customer records are absent from browser responses, generated assets and public logs.

### 4. Automate private-data isolation checks

- [ ] Run the existing integration suite in CI against an isolated, disposable MySQL 8 database and a temporary application instance. Add an explicit guard against using a real development or production database.
- [ ] Require successful integration checks before merging, including authentication, cross-workspace reads, writes and exports.
- [ ] Extend isolation tests for invoicing. All business profiles, client billing addresses, invoices, PDFs, receipts and payment records must stay within the signed-in workspace.
- [ ] Verify private storage and authorization on every download and export. Use suitable private-cache policies for authenticated financial responses.
- [ ] Plan restricted, encrypted backups, retention and restore checks when production hosting is configured.

Acceptance: tests use only synthetic data and prove that one account cannot read, change or download another account's records, including by supplying a known foreign record ID.

### 5. Maintain the safeguards

- [ ] Add durable development and publishing instructions to `AGENTS.md` when implementing this work; include staged-file review, synthetic fixtures and credential handling.
- [ ] Enable dependency alerts and security-update PRs. Review code scanning and private vulnerability reporting.
- [ ] Check the locked Prisma dependency chain against [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw). The reviewed lockfile includes `effect@3.20.0`. Verify the dependency tree after a compatible update and repeat the application checks. A version match alone does not establish exposure in Freiberio.
- [ ] Document credential rotation and incident handling. If a secret is published, revoke or rotate it first, inspect use, then clean exposed files/logs/history as appropriate. Deleting a commit does not invalidate a credential or remove copies in forks.
- [ ] Revisit access permissions and these checks when adding collaborators or changing deployment workflows. Record completed work and verification here.

### References

- [GitHub: secure use of Actions](https://docs.github.com/en/actions/reference/security/secure-use)
- [GitHub: secret-scanning scope and push-protection limitations](https://docs.github.com/en/code-security/reference/secret-security/secret-scanning-scope)
- [GitHub: deployment environments and approval rules](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
- [Next.js: environment variables](https://nextjs.org/docs/app/guides/environment-variables)
- [Next.js: the public-bundle implications of the env configuration](https://nextjs.org/docs/app/api-reference/config/next-config-js/env)

## Deferred work

Keep the first release focused on Freiberufler in Germany using EÜR. Continue to test the boundaries of unsupported cases.

- [ ] Review [VAT-exempt professional services](accounting.md#vat-exempt-professional-services) as one change covering invoicing, mixed treatments, external and direct income, cash receipts, input VAT and tax fields. Implementation remains deferred.
- [ ] **Foreign currency balances (stage 3).** Extend [full conversions into EUR](accounting.md#settlement-currencies-in-2026) to money retained in a foreign account, including EUR invoices paid into it. Track each original receipt and its EUR value, subsequent partial or pooled exchanges, fees and remaining balances. Verify how to assign costs and realised gains or losses before posting. Test a balance carried across year end, a later source-account import, reversals and restore. Reconcile each currency to the statement without counting sales or VAT twice.
- [ ] Evaluate asset pooling, special depreciation, disposals and further year-end cases only with verified rules and independent examples.
- [ ] Assess the [ELSTER worksheet assistant](accounting.md#planned-elster-submission-assistant) separately from recording a submission. Automatic filing, [live bank connections](encryption.md#bank-statements-and-future-connections), receipt recognition and native apps are outside the first release.

## Reports and invoice delivery

**Next is [F8](#hosted-document-storage).** F6 and F7 are available for fictional testing. [Live delivery events](smtp.md#invoice-delivery-events) require separate setup and verification before use.

- [x] **F1 · Read-only Reports.** Reports retains filters, totals, pagination, CSV export and invoice links. Tracker owns editing, bulk billing and creating invoices from selected time. Home shows the top five projects by completed time this month or this year. See the [workspace checks](testing.md#workspace-screens).
- [x] **F2 · Delivery status.** Filter issued invoices by **No send recorded** or **Sent manually**. [Record or correct an external send](invoicing-roadmap.md#recording-invoice-delivery) with its date and optional recipient. Each numbered document has independent history.
- [x] **F3 · Original PDFs.** [Preserve each numbered PDF at issue](architecture.md#original-invoice-pdfs), including corrections and cancellations. Verify identical downloads and [recovery through both backup formats](backups.md#backups-with-files).
- [x] **F4 · Recipient access.** [Prepare an email](invoicing-roadmap.md#email-attachments) with one original PDF in the unlocked browser. The [attachment decision](architecture.md#invoice-email-drafts) covers protected links, provider visibility and the limits of revocation.
- [x] **F5 · Sending.** [Confirm each send or resend](invoicing-roadmap.md#sending-from-freiberio) of one original PDF. Record **Sent** on acceptance. [Check an interrupted attempt](architecture.md#confirmed-invoice-sends) without another submission or invoice number.
- [x] **F6 · Delivery history.** [Review delays, deliveries and bounces](invoicing-roadmap.md#email-delivery-events) for each send. Duplicate and late events preserve the outcome of a resend. Manual sends stay separate.
- [x] **F7 · Acknowledgement.** [Request a reply](invoicing-roadmap.md#acknowledging-receipt) and record its date privately. [Keep open and click tracking off](architecture.md#delivery-events-and-acknowledgements).

## Hosted document storage

**F8 · Defer S3 until after [invoice delivery](#reports-and-invoice-delivery).** Keep the existing [private directory](encryption.md#supporting-documents) available for local installations. A hosted adapter must preserve workspace isolation, immutable originals, revision checks, ciphertext-only transfers and [portable backups](backups.md#backups-with-files).

- [ ] Which receipts and invoice PDFs should move to S3? How will existing files be verified during migration, and how can users retrieve and export them if hosted storage is later disabled?
- [ ] For an S3 adapter, block public access, disable ACLs, require TLS, use narrowly scoped service permissions and keep credentials server-side. Evaluate versioning, create-only writes and version-specific reads.
- [ ] Define retention, archiving and deletion separately from unlinking. Review storage, transfer and recovery costs.
- [ ] Test modified objects, cross-workspace requests, interrupted uploads, conflicting saves, locking during download and a complete restore into empty storage.
