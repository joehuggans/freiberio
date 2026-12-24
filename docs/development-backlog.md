# Development backlog

## Privacy and security safeguards

Freiberio requires [browser encryption](encryption.md) and supports [backup recovery](backups.md), passkeys, verified-email password access and [account recovery](authentication.md). Independent security review and review of web code delivery remain release requirements.

**Status: deferred.** Revisit the unchecked items before production hosting or accepting real financial records.

### Existing safeguards

The following safeguards are part of the repository.

- Git ignores local environment files, private keys, database dumps, backups, logs and all SQL files, including migration SQL. The example environment file and `prisma/schema.prisma` remain tracked.
- The current CI workflow uses dummy build credentials, a read-only token and actions pinned to full commit SHAs. It does not use production credentials or deploy the application.
- Cross-workspace ciphertext access and mandatory initialization tests now live in `tests/encryption-integration.ts`; browser data/transport tests cover the former plaintext operations. The current CI workflow runs unit tests, type checks and build, but not the local database integration suites.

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
- [ ] Enable dependency alerts and security-update PRs; review code scanning and private vulnerability reporting. Resolve the previously identified dependency advisory before production launch, using a reviewed compatible update.

  Check the installed Prisma dependency chain against [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) and review any required update before release.
- [ ] Document credential rotation and incident handling. If a secret is published, revoke or rotate it first, inspect use, then clean exposed files/logs/history as appropriate. Deleting a commit does not invalidate a credential or remove copies in forks.
- [ ] Revisit access permissions and these checks when adding collaborators or changing deployment workflows. Record completed work and verification here.

### References

- [GitHub: secure use of Actions](https://docs.github.com/en/actions/reference/security/secure-use)
- [GitHub: secret-scanning scope and push-protection limitations](https://docs.github.com/en/code-security/reference/secret-security/secret-scanning-scope)
- [GitHub: deployment environments and approval rules](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
- [Next.js: environment variables](https://nextjs.org/docs/app/guides/environment-variables)
- [Next.js: the public-bundle implications of the env configuration](https://nextjs.org/docs/app/api-reference/config/next-config-js/env)

## Freiberufler and EÜR scope

- [ ] Review whether to retire **Stock for resale** from new expense selections, search and suggestions. Keep existing category IDs, old backups, issued documents and historical calculations readable. Retain materials used for professional services.
- [ ] Review the [current coverage gaps](accounting.md#scope-of-the-preview) for VAT-exempt professional services. Cover invoicing, external income, cash receipts, expense input VAT, mixed treatments and the correct VAT and EÜR fields together. Test against the relevant rules before enabling automatic confirmation.

## Accounting history, period locks and corrections

The [2026 rules and profile history](accounting.md#tax-rule-revisions) are implemented. The [submission workflow](accounting.md#implementation-sequence-for-submission-tracking), [rule correction policy](accounting.md#corrections-to-released-rules) and [annual release checklist](accounting.md#adding-a-tax-year) describe the remaining development work.

- [ ] Implement before-and-after comparisons for each rules revision, with selective review of affected open records and linked amendments for submitted returns.
- [ ] Verify and register each future year separately. Keep the 2026 reference cases unchanged.

Deferred on 20 December 2026. The current [Bank and Expenses](accounting.md) workflow retains selected confirmation, edit and reversal snapshots inside the encrypted workspace. These do not provide a complete audit trail or protect filed periods.

- [ ] Capture creation and modification timestamps, the responsible user, reasons, links and prior values for every accounting event, including evidence changes, imports, payments, matching, valuation and confirmation.
- [ ] Define a user-visible history with immutable submitted snapshots, tax rule revisions, supporting document versions, and the changes since each submission.
- [ ] Track open, prepared, submitted and locked periods independently for EÜR, VAT advances and annual VAT. Check affected dates on imports, edits, payment allocations, reversals, corrections and backup replacement. Prevent silent changes to locked periods.
- [ ] Lock each return and its period when submission is recorded. Keep previews and prepared drafts editable. Preserve the submission time, frequency, source versions and submitted figures. Check deletion, undo, reclassification, frequency changes and cross-period effects as well as direct edits. Route changes through a linked amendment showing differences from the original. Never silently move a late entry to the next open period. Test these safeguards on import and restore too. See [period locks and corrections](accounting.md#period-locks-and-corrections).
- [ ] Support documented reopening, cancellation, replacement and adjustment entries with links back to the original. Show which returns and amounts need correction, including cross-period VAT and asset effects.
- [ ] Agree original retention, legal holds, controlled deletion and retrieval, then test coordinated database and encrypted file recovery. Review retention and traceability requirements before real-world use.
- [ ] Review each new tax year and unsupported cases against primary sources. Include pooling, special depreciation, asset disposals, cross-year timing, advances, international income valuation and grouped invoice receipts.

## Hosted document storage

Current [receipt storage](encryption.md#supporting-documents) uses a private directory. A hosted adapter must preserve workspace isolation, immutable originals, revision checks, ciphertext-only transfers and [portable backups](backups.md#backups-with-files).

- [ ] For an S3 adapter, block public access, disable ACLs, require TLS, use narrowly scoped service permissions and keep credentials server-side. Evaluate versioning, create-only writes and version-specific reads.
- [ ] Define retention, archiving and deletion separately from unlinking. Review storage, transfer and recovery costs.
- [ ] Test modified objects, cross-workspace requests, interrupted uploads, conflicting saves, locking during download and a complete restore into empty storage.
