# Development backlog

## Privacy and security safeguards

The owner separately approved browser encryption, mandatory setup, existing-account conversion and encrypted/plaintext backup recovery. These are implemented; see [encryption](encryption.md) and [backups](backups.md). The owner has enabled encryption; verification found an encrypted vault and zero remaining legacy business rows. The temporary conversion flow and empty business tables have been removed. Passkey authentication and verified-email recovery are also implemented. The owner has retired their password and the temporary password transition has been removed; see [account authentication](authentication.md). Independent cryptographic/security review and review of the web-code delivery threat remain release requirements. This work does not complete the deployment, secret-scanning or infrastructure-backup safeguards below.

Recorded: 13 December 2026.

**Status: deferred.** The owner asked to document this work and move on to invoicing. The unchecked items below are planned work, not implemented protections. Revisit this backlog when preparing production hosting and before accepting other users' financial records.

### Existing safeguards

Verified during the repository review on the date above:

- Git ignores local environment files, private keys, database dumps, backups and logs. At the owner's request, all SQL files, including migration SQL, are excluded from version control during pre-launch development. The example environment file and `prisma/schema.prisma` remain tracked.
- The current CI workflow uses dummy build credentials, a read-only token and actions pinned to full commit SHAs. It does not use production credentials or deploy the application.
- The active default-branch ruleset requires pull requests and the `Version, tests and build` check, with the branch up to date before merging. Force pushes and deletion are blocked, and no bypass actors are configured. A second reviewer is not required for the solo maintainer.
- GitHub secret protection and push protection are enabled. These are pattern-based safeguards, not a guarantee that every sensitive value will be detected.
- The `production` environment has the repository owner as its only required reviewer, with administrator bypass disabled. Self-review remains allowed so the owner can approve a deployment they initiated. No production deployment workflow or environment secrets have been configured yet.
- Cross-workspace ciphertext access and mandatory initialization tests now live in `tests/encryption-integration.ts`; browser data/transport tests cover the former plaintext operations. The current CI workflow runs unit tests, type checks and build, but not the local database integration suites.

These observations are a baseline, not a complete security audit. Recheck repository settings when implementing the remaining work.

### 1. Prevent accidental publication

- [ ] Add local secret scanning before commits/pushes, using maintained tooling and narrowly scoped exceptions for known dummy fixtures.
- [ ] Add a required CI secret scan, with findings redacted so the scanner cannot print a credential into public logs.
- [ ] Add a check for accidentally tracked private files: real environment files, keys, dumps, backups, user exports and uploads. Allow harmless templates and `prisma/schema.prisma`; SQL migration files have no exception under the current pre-launch policy.
- [ ] Review staged changes before publishing, including documentation, screenshots, issue attachments and test fixtures. Use fictional customer data throughout.
- [ ] Document that local hooks can be bypassed and `.gitignore` does not protect files already tracked or force-added. CI runs after a push and therefore cannot undo public disclosure.

Acceptance: synthetic scanner fixtures verify detection without using real credentials; known safe templates and the Prisma schema pass, while SQL files are rejected; checks report filenames or rule IDs without secret values; the CI check is required before merge.

### 2. Separate tests, deployment and production secrets

- [ ] Keep live database credentials and the authentication secret on the CloudPanel server, readable only by the accounts that need them and outside publicly served directories.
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
- [ ] Extend isolation tests as invoicing is added: business profiles, client billing addresses, invoices, PDFs, receipts and payment records must stay within the signed-in workspace.
- [ ] Store future private uploads outside the public directory and require authorization for every download/export. Use suitable private-cache policies for authenticated financial responses.
- [ ] Plan restricted, encrypted backups, retention and restore checks when production hosting is configured.

Acceptance: tests use only synthetic data and prove that one account cannot read, change or download another account's records, including by supplying a known foreign record ID.

### 5. Maintain the safeguards

- [ ] Add durable development and publishing instructions to `AGENTS.md` when implementing this work; include staged-file review, synthetic fixtures and credential handling.
- [ ] Enable dependency alerts and security-update PRs; review code scanning and private vulnerability reporting. Resolve the previously identified dependency advisory before production launch, using a reviewed compatible update.

  The passkey implementation's `npm audit` check still reported three high-severity entries in the existing Prisma → `@prisma/config` → `effect` dependency chain ([GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw)). The proposed automatic fix downgraded Prisma across a major version and was not applied as part of authentication work. Review a compatible fix before release; passing functional tests does not resolve this advisory.
- [ ] Document credential rotation and incident handling. If a secret is published, revoke or rotate it first, inspect use, then clean exposed files/logs/history as appropriate. Deleting a commit does not invalidate a credential or remove copies in forks.
- [ ] Revisit access permissions and these checks when adding collaborators or changing deployment workflows. Record completed work and verification here.

### References

- [GitHub: secure use of Actions](https://docs.github.com/en/actions/reference/security/secure-use)
- [GitHub: secret-scanning scope and push-protection limitations](https://docs.github.com/en/code-security/reference/secret-security/secret-scanning-scope)
- [GitHub: deployment environments and approval rules](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
- [Next.js: environment variables](https://nextjs.org/docs/app/guides/environment-variables)
- [Next.js: the public-bundle implications of the env configuration](https://nextjs.org/docs/app/api-reference/config/next-config-js/env)
