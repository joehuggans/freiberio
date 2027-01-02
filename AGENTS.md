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

See [the invoicing roadmap](docs/invoicing-roadmap.md) for hourly billing, multi-currency reconciliation and invoice requirements. Full invoice PDF export is required before the first deployment. Issuing and PDF export are available for fictional testing. Check implementation and release requirements independently of planned homepage copy.

## Continuing development

Read [the development guide](docs/development.md) for the architecture, route/authentication behaviour, invoice invariants, validation commands and remaining release work. The project is not ready for use; preserve the prominent README warning until release requirements are met.

Read [encryption architecture](docs/encryption.md) and [backup/recovery instructions](docs/backups.md). Business operations must stay in the unlocked browser. Never send keys or data unlock passphrases to server APIs. The only exception for plaintext business data is [one confirmed invoice email](docs/encryption.md#confirmed-invoice-email) and its selected original PDF, handled transiently for SMTP. Keep previews, downloads and status checks free of plaintext business uploads. Preserve mandatory setup, account isolation, authenticated ciphertext, revision checks and complete backups. The temporary conversion reader, UI and legacy business tables have been removed. Keep new-account initialization ciphertext-only and reject repeated setup; do not restore legacy plaintext storage or use agent-held keys for user data. Do not claim that account metadata, plaintext exports or old database copies are encrypted.

Read [account authentication](docs/authentication.md) before changing sign-in. Email/password, passkeys and verified-email recovery authenticate the account; encryption keys and data unlock passphrases remain browser-only. Preserve verified-email-only password access, fresh-session password management, session revocation and the guarded interactive sole-owner reset command. Do not recover old password hashes from backups or set a real user password through agent tooling. Email recovery still requires mailbox verification. Do not enroll an agent-controlled authenticator for their account.

New registrations must verify mailbox ownership before account/session creation, passkey enrollment or workspace setup. Preserve the email-link-first flow described in [account authentication](docs/authentication.md); do not introduce an unverified registration shortcut.

## Maintaining code and documentation

- Name domain concepts, units and date meanings explicitly. Keep calculations testable separately from rendering and persistence. Prefer one clear rule over parallel interpretations. Preserve independent validation at trust boundaries.
- Comment on reasoning, constraints, rounding, side effects and surprising edge cases where the code alone leaves them unclear. Keep comments current and avoid narrating routine steps.
- Update the [architecture and module index](docs/architecture.md) and [reading guide](docs/CODEBASE_READING_GUIDE.md) in the same change when responsibilities, paths, entry points, workflows or relevant tests move. Record significant design decisions near the affected documentation with their date, rationale, alternatives, consequences and compatibility needs.
- Keep [business rules](docs/business-rules.md) and [accounting](docs/accounting.md) aligned with financial changes. Include a worked example, implementation and test references, applicable tax years and rule revisions. Link primary sources for tax interpretations and flag unverified assumptions. Preserve the historical basis for saved decisions.
- Cover new and changed behaviour with focused tests including boundaries and failures. Reproduce fixes with regression cases. Check historical data and both languages where affected. Run `npm test` and the relevant [additional checks](docs/testing.md). Report skipped or failed checks.
- Verify changed links, symbols and examples against the implementation. Keep one detailed explanation per topic and link to it. Leave unaffected documentation alone.

### Source documentation and spacing

- Start each source module with a short `/** @file … */` block. State what the module owns, where callers enter, and any important boundary or dependency. Point to a related module or a repository-relative guide such as `docs/architecture.md` when it helps navigation. Use the native comment syntax for other languages. Leave generated files and data formats without comments alone.
- Put JSDoc directly above functions, classes, methods, interfaces and types whose contract needs explaining. Describe what callers can rely on, especially units, date meanings, mutation, I/O, failure and ownership. Use `@param`, `@returns` and `@throws` for information missing from the signature. Skip obvious wrappers and avoid repeating types or the file summary.
- Use inline comments at the decision they explain. Record why a check, order of operations or apparent duplication matters. Keep legal sources, applicable years and unresolved assumptions with the business rules. Link to them from the relevant implementation. Flag unverified interpretations for human review.
- Update file headers, declaration docs, inline comments and linked guides in the same change as the code they describe. Remove stale explanations. For documentation-only edits, check the diff for changes to executable code, directives and literal text.
- Use **one blank line** after the file header, after a directive such as `"use client"`, after the import group and between top-level functions, classes and distinct declaration groups. Keep related imports or short constants together. Keep directives before imports.
- Leave **one blank line before a declaration's JSDoc** when it follows another declaration or statement, including documented class members. Leave **no blank line between JSDoc and its declaration**. Keep the first member next to the opening brace. Inside functions, separate logical steps with a single blank line and keep explanatory comments with the code they describe.

## Contextual form fields

Show fields, checks and guidance only when they affect the current task. Use the same applicability rules for display, validation and calculations. Hide empty sections and keep irrelevant values from blocking a save or review. Preserve existing user input when a field becomes temporarily irrelevant. Check that changing the selection brings required fields back, including on mixed-item records.

## English and German

English and German are the only supported languages; no additional languages are planned. All future work must support both from the start, including visible text, accessible labels, validation messages, exports and generated documents. Use the typed catalogue and locale-aware formatting described in [the translation guide](docs/translations.md). Do not hard-code new English UI text or translate user-entered content. Keep language switching independent of currencies, tax rules, stored invoice snapshots and workspace URLs.

## Public repository content

- Do not reference competing accounting or invoicing products in source code, comments, documentation, tests or commit messages.
- Describe functionality using independent, product-neutral requirements.
- Keep personal testing plans, subscription details, real financial information and third-party product comparisons outside the repository.
- Do not include private conversations or internal development discussions in public documentation.
