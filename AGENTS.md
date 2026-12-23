<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Deferred development work

See [the development backlog](docs/development-backlog.md) for the privacy and security safeguards planned for release. Treat unchecked items as planned work, not completed safeguards or an instruction to implement them during unrelated tasks.

See [the invoicing roadmap](docs/invoicing-roadmap.md) for hourly billing, multi-currency reconciliation and invoice requirements. Full invoice PDF export is required before the first deployment. The homepage intentionally describes that planned launch; do not treat its copy as proof that PDF export or invoice issuing is implemented.

## Continuing development

Read [the development guide](docs/development.md) for the architecture, route/authentication behaviour, invoice invariants, validation commands and remaining release work. The project is not ready for use; preserve the prominent README warning until release requirements are met.

Read [encryption architecture](docs/encryption.md) and [backup/recovery instructions](docs/backups.md). Business operations must stay in the unlocked browser; never send keys, data unlock passphrases or plaintext business data to server APIs. Preserve mandatory setup, account isolation, authenticated ciphertext, revision checks and complete backups. The temporary conversion reader, UI and legacy business tables have been removed. Keep new-account initialization ciphertext-only and reject repeated setup; do not restore legacy plaintext storage or use agent-held keys for user data. Do not claim that account metadata, plaintext exports or old database copies are encrypted.

Read [account authentication](docs/authentication.md) before changing sign-in. Email/password, passkeys and verified-email recovery authenticate the account; encryption keys and data unlock passphrases remain browser-only. Preserve verified-email-only password access, fresh-session password management, session revocation and the guarded interactive sole-owner reset command. Do not recover old password hashes from backups or set a real user password through agent tooling. Email recovery still requires mailbox verification. Do not enroll an agent-controlled authenticator for their account.

New registrations must verify mailbox ownership before account/session creation, passkey enrollment or workspace setup. Preserve the email-link-first flow described in [account authentication](docs/authentication.md); do not introduce an unverified registration shortcut.

## Contextual form fields

Show fields, checks and guidance only when they affect the current task. Use the same applicability rules for display, validation and calculations. Hide empty sections and keep irrelevant values from blocking a save or review. Preserve existing user input when a field becomes temporarily irrelevant. Check that changing the selection brings required fields back, including on mixed-item records.

## English and German

English and German are the only supported languages; no additional languages are planned. All future work must support both from the start, including visible text, accessible labels, validation messages, exports and generated documents. Use the typed catalogue and locale-aware formatting described in [the translation guide](docs/translations.md). Do not hard-code new English UI text or translate user-entered content. Keep language switching independent of currencies, tax rules, stored invoice snapshots and workspace URLs.

## Public repository content

- Do not reference competing accounting or invoicing products in source code, comments, documentation, tests or commit messages.
- Describe functionality using independent, product-neutral requirements.
- Keep personal testing plans, subscription details, real financial information and third-party product comparisons outside the repository.
- Do not include private conversations or internal development discussions in public documentation.
