# Changelog

## Unreleased — 0.1.0

Initial development version of Freiberio.

### Added

- Public homepage GitHub link, prominent pre-release README warning and development handover notes.

- Next.js routes for workspace sections and individual invoice drafts, with direct-link sign-in return, browser history and unsaved-change protection.
- Invoice drafts from completed billable time and manual items, with editable lines, saved rate snapshots and protection against duplicate billing.
- Per-line VAT with 0%, 7% and 19% choices; required reasons for 0% and explicit handling of unfinished VAT settings. Saved historical percentages remain intact.
- Drafts identified by client and creation date without a separate title or required invoice period; optional period filtering belongs to the billable-time picker.
- Matching logo icons for browser tabs, Apple home screens, Android/maskable shortcuts, Windows tiles and Safari pinned tabs.
- Homepage copy for the planned time-tracking and invoicing launch, including PDF export; PDF implementation remains required before deployment.
- Business profiles with invoice identity, tax references, optional bank details and billing defaults.
- Client billing addresses and preferred currencies; hourly rates with project → client → business default precedence in the same currency.
- Business addresses automatically use Germany; client countries remain selectable.
- Wider client editor with two columns on desktop and a single column on mobile.
- Clients, projects and separate signed-in workspaces.
- Persistent timers, manual time entry and editable time records.
- Billable, Non-billable and Billed statuses.
- Filterable reports and CSV exports.
- Responsive light and dark themes.
- Next.js application with MySQL storage and DDEV configuration.
- Automated version, test, type and production-build checks.
