# Account sign-in and local decryption

An account password, a passkey or a verified-email link authenticates the Freiberio account. The separate encryption recovery key decrypts business data in the browser. Neither the encryption key nor a data unlock passphrase is sent to account-authentication endpoints. Account sign-in does not unlock the vault automatically, regardless of the authentication method.

## Everyday sign-in

Enter your verified email address and account password, or choose **Sign in with a passkey / Mit Passkey anmelden**. Your device or password manager selects the account and asks for its PIN, fingerprint, face recognition or security key. Freiberio requires a discoverable credential and user verification. Passkey private keys stay with the authenticator; the database holds public credentials and account metadata.

After sign-in, the existing encryption gate asks for this device's data unlock passphrase or the encryption recovery key/file. A data unlock passphrase works only where its wrapped key is already stored. On another device, import the encryption recovery key and optionally remember it under a new data unlock passphrase. Passkey synchronization by a password manager does not synchronize Freiberio's wrapped encryption keys.

Passkeys are bound to the hostname in `BETTER_AUTH_URL`. The expected WebAuthn origin is configured explicitly from that URL. A passkey registered on `freiberio.ddev.site` cannot be used on the production domain. Browser and authenticator support are required.

## Account passwords

Verified accounts support both password and passkey sign-in. Better Auth hashes passwords with its default salted scrypt implementation. Passwords must contain 15–128 characters; spaces and password-manager paste/autofill are supported. These passwords reach the authentication server over HTTPS and have no role in workspace encryption.

Open **Account access / Kontozugang** to set an initial password or change an existing one. Initial setup requires an authoritative session created within the last ten minutes and a verified account email. Concurrent setup requests are serialized and an existing password cannot be overwritten through this endpoint. Changes also require the current password and a fresh sign-in. Successful setup/change revokes other sessions. Sign in again through the usual workspace sign-out flow if your session is too old.

**Forgot your account password?** sends a ten-minute, single-use reset link only to a verified account address. Unknown and unverified addresses receive the same generic response; unverified accounts receive no usable reset token. This does not guarantee identical network timings. Reset identifiers are hashed in the verification table. The link carries its token in a fragment, which is read into browser memory and removed from the address bar; the token is submitted in the reset POST body. It is not put in HTTP request URLs or referrers. Reloading after it is cleared requires reopening the original email link. A successful reset atomically consumes the token, changes/creates the password and revokes all sessions. Other pending password reset tokens are also removed. It does not sign you in automatically. Expired and reused links fail.

Password sign-in works without SMTP. Email signup, sign-in links and password-reset emails require configured delivery. Password reset never bypasses mailbox verification, creates an account, changes passkeys, decrypts data or replaces an encryption key.

### Sole-owner terminal reset without SMTP

For a one-account installation, run this **yourself** in an interactive terminal from the application directory, as the application OS user, with its normal `.env` and Node 24:

```sh
npm run account:reset-password
# German prompts:
npm run account:reset-password -- --lang=de
```

The command refuses zero/multiple accounts, an unverified email, duplicate credential records, piped input and password arguments. It prompts twice without echoing the password, rechecks the sole verified account under database locks, creates/updates its password hash, and revokes all sessions and pending authentication links/challenges. Passkeys and workspace ciphertext remain unchanged. The command can be used again for recovery, but requires trusted server terminal access; it has no HTTP endpoint. Never put passwords in shell history, chat, logs, Git, environment variables or deployment secrets. Agents must not run this to choose or enter a real owner's password.

Keep the encryption recovery key independently: a terminal account reset cannot recover encrypted business data if that key and all remembered device keys are lost.

## New accounts

Registration is for Freiberufler in Germany using EÜR. The confirmation is a self-declaration of intended use. The application does not assess professional status or store a tax classification on the account.

When registration is open, follow these steps.

1. Enter a name and email and confirm the Freiberufler and EÜR requirement. The server requires an explicit confirmation for a named registration request. A recovery request without a name can only sign in an existing verified account. Requesting the link creates only a pending verification record, not a user account or signed-in session.
2. Follow the valid, single-use email link. Only then does Better Auth create the account with `emailVerified: true` and establish a session.
3. Set an account password and/or add a passkey from Account access. There is no passkey-name prompt.
4. Choose **Go to your workspace / Zu deinem Arbeitsbereich** and complete mandatory encryption setup before entering business data.

An invalid, expired or reused link must not create an account. Passkey registration requires an authenticated session. Registration still closes after the first account unless `ALLOW_SIGNUP=true`; the database hook enforces this again when an email link is redeemed, including competing first-account registrations. Do not add a direct unverified-account signup path.

Account creation requires a link issued under the current confirmation policy. Better Auth hashes the entire token, including its version. Anyone with a pending registration link from before this change must confirm the intended use and request a new link. The version check runs only on account creation. Valid recovery links for existing accounts continue to work until used or expired.

**Neue Konten.** Bei der Registrierung bestätigst du selbst, dass du in Deutschland freiberuflich tätig bist und deinen Gewinn per EÜR ermittelst. Erst wenn du dem Link in der E-Mail folgst, wird das Konto angelegt. Stammt dein Registrierungslink aus der Zeit vor Einführung dieser Bestätigung, fordere nach der Bestätigung einen neuen Link an. Gültige Anmeldelinks für bestehende Konten funktionieren weiterhin.

## Account recovery and passkey management

**Lost your passkey? Email me a sign-in link** sends a ten-minute, single-use link only to an existing verified account address. Unknown addresses, unverified existing accounts and closed-registration requests receive the same generic response. A short response-time floor reduces trivial timing differences; it is not a guarantee of constant-time network delivery. Tokens are hashed in the verification table and consumed atomically by Better Auth. Successful email sign-in revokes other account sessions and opens Account access, where a replacement passkey can be registered.

Email recovery grants account access and the ability to replace data, not decryption of existing data. Anyone controlling that mailbox can recover the account, so protect it appropriately. If every encryption key is also lost, use the separate explicit plaintext-backup replacement flow; see [backups](backups.md). No staff key recovery or escrow exists.

Adding or removing passkeys requires a sign-in within the last ten minutes. If a session is older, go to the workspace, sign out there (also available on the locked screen), and sign in again before changing passkeys. The account page has no test-sign-in, sign-in-again or sign-out buttons. Removal also requires a verified email and configured delivery, so removing the final passkey leaves an independent way back in. Removing a passkey does not by itself revoke existing sessions; email recovery revokes other sessions.

Multiple passkeys remain supported so a separate authenticator can serve as a backup; see [MDN's guidance on multiple passkeys](https://developer.mozilla.org/en-US/docs/Web/Security/Authentication/Passkeys#creating_multiple_passkeys). Adding a passkey requires no name. Existing labels are preserved and creation dates are shown; labels are readable account metadata.

**Go to your workspace** remains available even when no passkey is registered, so recovery users are not trapped on account settings. It navigates to the existing encryption gate; it does not unlock data or bypass mandatory encryption setup.

## Email delivery

See [SMTP testing and Amazon SES setup](smtp.md) for a local test without account links, the restricted SES development connection and server settings.

DDEV always uses its local Mailpit SMTP listener (`127.0.0.1:1025`), without sending external email. Open `https://freiberio.ddev.site:8026` or run `ddev mailpit` to read locally captured messages. Captured login links are sensitive; do not copy them into logs, issues or screenshots. Tests search and delete only their own fictional messages.

Outside DDEV, configure `MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, and, if required, `SMTP_USER`/`SMTP_PASSWORD`. Implicit TLS uses `SMTP_SECURE=true` (normally port 465); otherwise STARTTLS is required (normally port 587). Without delivery configuration, email signup/recovery and passkey removal are unavailable; existing account passwords and passkeys still work. No production SMTP credentials or deployment scripts are supplied here.

Email subjects, instructions, errors and all account controls support English and German. The request's language cookie takes precedence over `Accept-Language`. Never log account-email tokens, SMTP credentials or raw transport errors.

Next.js development request logging excludes `/api/auth/` so it does not print email authentication URLs. This setting does not configure production access logs. Before deployment, configure reverse proxies and monitoring to omit authentication query strings and review redirect/referrer handling; the broader log review remains release work.

Better Auth limits requests per IP in process memory. Verify which proxy supplies the trusted client IP and use shared request limits before running multiple production instances. Separately, [account mail limits](smtp.md#4-limit-account-email) use MySQL across workers. All external account emails share the same recipient and application limits. Set `SMTP_ENABLED=false` and restart to disable email delivery while preserving password and passkey sign-in.

## Implementation and verification

- `src/lib/auth.ts`: Better Auth passkey/magic-link plugins, origin/RP binding, required user verification, registration policy, fresh-session checks, rate limits, verified-email password access and reset policy.
- `src/lib/account-password.ts`: fresh-session, verified-account initial password setup with concurrent-write protection.
- `scripts/reset-owner-password.ts`: private terminal reset for a sole verified owner.
- `src/lib/auth-mail.ts` and `src/lib/smtp.ts`: local Mailpit or configured SMTP delivery with safe errors and bilingual text. The standalone `npm run smtp:check` uses the same transport.
- `src/lib/auth-policy.ts`: recovery eligibility, language selection and safe account return paths.
- `src/components/sign-in.tsx`, `src/components/account-access.tsx`, `/account`: sign-in and account management. The account page is available while the vault is locked and contains no business data.
- `Passkey` is an additive table; encryption payloads are untouched. Credential IDs are stored up to 768 base64url characters with a unique index and exact case-sensitive verification in application code. Unsupported longer IDs fail explicitly; no truncation occurs. Passkey counters use MySQL unsigned 32-bit integers.

See [testing](testing.md#checks-without-a-database) for registration policy and bilingual form checks without a database. The commands below run on the host with the existing local DDEV site. The browser suite requires Brave or another installed Chromium executable.

```sh
npm run test:passkeys
# Python 3 + DDEV: creates/removes a disposable database with fictional data only.
npm run test:owner-password
```

`PASSKEY_TEST_BROWSER` can select another installed Chromium executable. Playwright Core does not install a browser. The suite uses a disposable browser profile, virtual authenticators, guarded fictional accounts and locally captured email, and cleans up its fixtures. It does not enroll credentials for the real owner. Browser and database integration tests are local checks, not an independent security audit or an isolated CI environment.

HTTP fixtures bootstrap short-lived sessions with `tests/fixtures/auth-session.ts`, restricted to local DDEV and explicitly fictional user IDs/email addresses. This is test-only code, not an application endpoint. The browser suite then exercises real passkey and email sign-in, and tests password setup/sign-in/change/reset, unverified-password rejection, session revocation, expired/replayed reset links, and unchanged ciphertext/passkeys. Direct email/password signup stays blocked. `PASSKEY_TEST_SCREENSHOTS` can select a directory for English/German public sign-in screenshots; it never captures real account or business data.

Allow at least one minute without authentication test traffic before repeating a failed browser run: local runs share an IP and use the application's actual rate limits. The suite waits once when its initial recovery request is throttled; it does not disable rate limiting.

The implementation follows [Better Auth passkeys](https://better-auth.com/docs/plugins/passkey), [magic links](https://better-auth.com/docs/plugins/magic-link) and [WebAuthn](https://www.w3.org/TR/webauthn-3/). Future changes must preserve the separation between authentication credentials and workspace decryption keys.

## Session duration and running timers

Account sessions last 14 days and become eligible for renewal after one day. The separate browser workspace lock now allows 24 hours without interaction; reload, sign-out and manual locking still discard the in-memory key. Closing/reloading or leaving one tab idle does not lock another active tab; explicit manual lock and sign-out still propagate across tabs. Passkey management retains its ten-minute fresh-sign-in requirement.

Starting a timer saves its start timestamp in the encrypted workspace. Account expiry, workspace locking and closing the browser do not stop it. After signing in and unlocking again, elapsed time includes the entire absence until Stop successfully saves an end timestamp. A failed Start has not confirmed a running timer; a Stop rejected because the account session expired leaves the saved timer running. If a network response is lost, reload and inspect the saved state before retrying.

The owner-command integration test uses a separate randomly named local database. It covers English/German hidden prompts, hash verification, sole/verified-account restrictions, confirmation, refusal of piped input, session/link revocation and unchanged workspace/passkey canaries. It never resets an account in the application database.
