# Account sign-in and local decryption

Passkeys authenticate the Freiberio account. The separate encryption recovery key decrypts business data in the browser. Neither the encryption key nor a data unlock passphrase is sent to account-authentication endpoints. Signing in with a passkey or an email link does not unlock the vault automatically.

## Everyday sign-in

Choose **Sign in with a passkey / Mit Passkey anmelden**. Your device or password manager selects the account and asks for its PIN, fingerprint, face recognition or security key. Freiberio requires a discoverable credential and user verification. Passkey private keys stay with the authenticator; the database holds public credentials and account metadata.

After sign-in, the existing encryption gate asks for this device's data unlock passphrase or the encryption recovery key/file. A data unlock passphrase works only where its wrapped key is already stored. On another device, import the encryption recovery key and optionally remember it under a new data unlock passphrase. Passkey synchronization by a password manager does not synchronize Freiberio's wrapped encryption keys.

Passkeys are bound to the hostname in `BETTER_AUTH_URL`; the expected WebAuthn origin is configured explicitly from that URL. A passkey registered on `freiberio.ddev.site` is not a production-domain credential. Browser/authenticator support is required. This is not a claim of post-quantum passkey authentication; the existing AES-256 business-data encryption is unchanged.

## Completed password retirement

The temporary password transition has been removed. On 13 December 2026 the owner confirmed that they had enrolled and tested their own passkey. A metadata-only check found one passkey and an unverified email, so the previous verification safeguard had retained the old password credential. The owner explicitly chose to retire password access and verify the email later.

The remaining credential record was deleted without reading its hash. The subsequent audit found zero password-bearing account rows and zero `credential` provider records, with the passkey and existing sessions preserved. The encrypted workspace checksum was unchanged. This check covers the current database; it does not erase historical database copies or backups.

Password sign-in, registration, setting/changing, verification and reset routes are blocked, and Better Auth email/password authentication is disabled. The sign-in form, legacy credential queries and automatic password-retirement hook have been removed. Restoring an old credential row cannot re-enable password sign-in. Better Auth's core `Account` model still includes its unused password column for schema compatibility; no schema migration or deployment script was needed.

Open **Account access / Kontozugang** from either the locked screen or the workspace sidebar to manage passkeys and verify the recovery email. The Recovery email section appears only while verification is outstanding. Account recovery by email requires a verified address. Development tools must never enroll an authenticator or encryption key for the real owner.

## New accounts

**Email verification is the first required registration stage.** When registration is open:

1. Enter a name and email. Requesting the link creates only a pending verification record, not a user account or signed-in session.
2. Follow the valid, single-use email link. Only then does Better Auth create the account with `emailVerified: true` and establish a session.
3. Add a passkey from Account access. There is no passkey-name prompt.
4. Choose **Go to your workspace / Zu deinem Arbeitsbereich** and complete mandatory encryption setup before entering business data.

An invalid, expired or reused link must not create an account. Passkey registration requires an authenticated session. Registration still closes after the first account unless `ALLOW_SIGNUP=true`; the database hook enforces this again when an email link is redeemed, including competing first-account registrations. Do not add a direct unverified-account signup path.

## Account recovery and passkey management

**Lost your passkey? Email me a sign-in link** sends a ten-minute, single-use link only to an existing verified account address. Unknown addresses, unverified existing accounts and closed-registration requests receive the same generic response. A short response-time floor reduces trivial timing differences; it is not a guarantee of constant-time network delivery. Tokens are hashed in the verification table and consumed atomically by Better Auth. Successful email sign-in revokes other account sessions and opens Account access, where a replacement passkey can be registered.

Email recovery grants account access and the ability to replace data, not decryption of existing data. Anyone controlling that mailbox can recover the account, so protect it appropriately. If every encryption key is also lost, use the separate explicit plaintext-backup replacement flow; see [backups](backups.md). No staff key recovery or escrow exists.

Adding or removing passkeys requires a sign-in within the last ten minutes. If a session is older, go to the workspace, sign out there (also available on the locked screen), and sign in again before changing passkeys. The account page has no test-sign-in, sign-in-again or sign-out buttons. Removal also requires a verified email and configured delivery, so removing the final passkey leaves an independent way back in. Removing a passkey does not by itself revoke existing sessions; email recovery revokes other sessions.

Multiple passkeys remain supported so a separate authenticator can serve as a backup; see [MDN's guidance on multiple passkeys](https://developer.mozilla.org/en-US/docs/Web/Security/Authentication/Passkeys#creating_multiple_passkeys). Adding a passkey requires no name. Existing labels are preserved and creation dates are shown; labels are readable account metadata.

**Go to your workspace** remains available even when no passkey is registered, so recovery users are not trapped on account settings. It navigates to the existing encryption gate; it does not unlock data or bypass mandatory encryption setup.

## Email delivery

DDEV always uses its local Mailpit SMTP listener (`127.0.0.1:1025`), without sending external email. Open `https://freiberio.ddev.site:8026` or run `ddev mailpit` to read locally captured messages. Captured login links are sensitive; do not copy them into logs, issues or screenshots. Tests search and delete only their own fictional messages.

Outside DDEV, configure `MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, and, if required, `SMTP_USER`/`SMTP_PASSWORD`. Implicit TLS uses `SMTP_SECURE=true` (normally port 465); otherwise STARTTLS is required (normally port 587). Without delivery configuration, email signup/recovery and passkey removal are unavailable; existing passkeys still work. No production SMTP credentials or deployment scripts are supplied here.

Email subjects, instructions, errors and all account controls support English and German. The request's language cookie takes precedence over `Accept-Language`. Never log account-email tokens, SMTP credentials or raw transport errors.

Next.js development request logging excludes `/api/auth/` so it does not print email authentication URLs. This setting does not configure production access logs. Before deployment, configure reverse proxies and monitoring to omit authentication query strings and review redirect/referrer handling; the broader log review remains release work.

Authentication rate limits currently use Better Auth's process-local memory store. Before running multiple production instances, configure shared rate limiting and verify which proxy supplies the trusted client IP.

## Implementation and verification

- `src/lib/auth.ts`: Better Auth passkey/magic-link plugins, origin/RP binding, required user verification, registration policy, fresh-session checks, rate limits and disabled password routes.
- `src/lib/auth-mail.ts`: local Mailpit or configured SMTP delivery with safe errors and bilingual text.
- `src/lib/auth-policy.ts`: recovery eligibility, language selection and safe account return paths.
- `src/components/sign-in.tsx`, `src/components/account-access.tsx`, `/account`: sign-in and account management. The account page is available while the vault is locked and contains no business data.
- `Passkey` is an additive table; encryption payloads are untouched. Credential IDs are stored up to 768 base64url characters with a unique index and exact case-sensitive verification in application code. Unsupported longer IDs fail explicitly; no truncation occurs. Passkey counters use MySQL unsigned 32-bit integers.

Run the usual DDEV unit, integration, type and build checks. The extra browser suite runs **on the host** with the existing DDEV app and installed Brave:

```sh
npm run test:passkeys
```

`PASSKEY_TEST_BROWSER` can select another installed Chromium executable. Playwright Core does not install a browser. The suite uses a disposable browser profile, virtual authenticators, guarded fictional accounts and locally captured email, and cleans up its fixtures. It does not enroll credentials for the real owner. Browser and database integration tests are local checks, not an independent security audit or an isolated CI environment.

HTTP fixtures bootstrap short-lived sessions with `tests/fixtures/auth-session.ts`, restricted to local DDEV and explicitly fictional user IDs/email addresses. This is test-only code, not an application endpoint. The browser suite then exercises real passkey and email sign-in, and proves that a deliberately seeded old password hash cannot enable password routes. `PASSKEY_TEST_SCREENSHOTS` can select a directory for English/German public sign-in screenshots; it never captures real account or business data.

Allow at least one minute without authentication test traffic before repeating a failed browser run: local runs share an IP and use the application's actual rate limits. The suite waits once when its initial recovery request is throttled; it does not disable rate limiting.

The implementation follows [Better Auth passkeys](https://better-auth.com/docs/plugins/passkey), [magic links](https://better-auth.com/docs/plugins/magic-link) and [WebAuthn](https://www.w3.org/TR/webauthn-3/). Future changes must preserve the separation between authentication credentials and workspace decryption keys.

## Session duration and running timers

Account sessions last 14 days and become eligible for renewal after one day. The separate browser workspace lock now allows 24 hours without interaction; reload, sign-out and manual locking still discard the in-memory key. Closing/reloading or leaving one tab idle does not lock another active tab; explicit manual lock and sign-out still propagate across tabs. Passkey management retains its ten-minute fresh-sign-in requirement.

Starting a timer saves its start timestamp in the encrypted workspace. Account expiry, workspace locking and closing the browser do not stop it. After signing in and unlocking again, elapsed time includes the entire absence until Stop successfully saves an end timestamp. A failed Start has not confirmed a running timer; a Stop rejected because the account session expired leaves the saved timer running. If a network response is lost, reload and inspect the saved state before retrying.
