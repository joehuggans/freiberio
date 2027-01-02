# Test email locally and set up Amazon SES

Freiberio uses Nodemailer, a Node.js library, to send [account emails](authentication.md#email-delivery) over SMTP. These cover registration, address verification, sign-in and password resets.

**One connection can send several kinds of email.** With [Amazon SES Mail Manager](https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials-mail-manager.html), the SMTP endpoint is the address of the outgoing mail server. Nodemailer connects to it over TLS and signs in with a password that only the server needs. People using Freiberio keep their usual sign-in method.

The visible sender comes from `MAIL_FROM`. Use a verified address for external mail. [Confirmed invoice sends](#invoice-email) share the connection and have separate permissions and limits.

## Invoice email

- **DDEV.** [Prepare and review](invoicing-roadmap.md#sending-from-freiberio) a fictional message. The local configuration always uses Mailpit at `127.0.0.1:1025`. **Mailpit only** indicates local capture. Check the original filename, address and attachment there. The mail service holds a readable copy.
- **External SES.** Invoice mail stays off until `INVOICE_MAIL_OWNER` matches the verified Freiberio sign-in address allowed to send from this installation. Set it in private server configuration only. Configure the [SMTP connection](#3-test-ses-from-your-computer) and its authorised `MAIL_FROM` address, then restart the app. A business profile cannot override that sender. Test the relay's [acceptance response and message ID](https://docs.aws.amazon.com/ses/latest/dg/troubleshoot-smtp.html) before relying on it. No external service is required for the local test suite.
- **Limits.** Per workspace, 20 reservations in the last hour or 50 in 24 hours block a new one. Failed attempts count. The account email counters remain separate. `SMTP_ENABLED=false` disables both kinds of sending after restart. Status checks remain available.
- **Deployment.** Use HTTPS and exclude the [confirmed mail request](encryption.md#confirmed-invoice-email) from body logging, tracing and disk buffering. Allow up to 14,200,000 request bytes for one encoded PDF of at most 10 MiB plus text. Never store external credentials or SMTP responses in browser settings.

## Invoice delivery events

Optional for external sends. Leave both invoice event settings empty for SMTP acceptance alone. A partial or invalid pair disables external invoice sending. DDEV ignores both and rejects event requests. Replies go to the sending mailbox, so use a monitored `MAIL_FROM` when [asking for a reply](invoicing-roadmap.md#acknowledging-receipt).

1. Confirm the selected Region in **AWS Settings → View all projects → Overview → Additional Info → Region**. Check service availability, plan and spending limits before enabling resources. Use the same Region for sending, [the SES configuration set](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-send-email.html) and its [EventBridge destination](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-add-event-destination-eventbridge.html). Select only send, delivery delay, delivery and bounce events. Keep open and click tracking disabled on all destinations for this set.
2. Set `INVOICE_MAIL_CONFIGURATION_SET` to the set name, for example `invoice-mail`. Set `INVOICE_MAIL_EVENT_SECRET` to 32 new random bytes encoded as 64 lowercase hexadecimal characters. Store this separate secret in private server configuration and an [EventBridge API key connection](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-target-connection-auth.html) under header name `x-freiberio-events-key`. Restart the app. Never reuse SMTP credentials or the authentication secret.
3. Configure an [API destination](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-api-destinations.html) for HTTPS POST to `/api/invoice-mail/events` on the app origin. Restrict its invocation role to this target. Exclude the key and request body from logging and traces. Raw SES events can contain addresses, headers and diagnostics. Limit access and retention in AWS. Never forward a raw event to Freiberio.
4. On the default bus, restrict the [rule](https://docs.aws.amazon.com/ses/latest/dg/monitoring-eventbridge.html) to the sending project, the selected Region and the dedicated configuration set. Replace the sample project ID, Region and name before enabling it.

```json
{
  "account": ["123456789012"],
  "region": ["eu-north-1"],
  "source": ["aws.ses"],
  "detail-type": ["Email Sent", "Email Delivery Delayed", "Email Delivered", "Email Bounced"],
  "detail": {
    "mail": {
      "tags": {
        "ses:configuration-set": ["invoice-mail"],
        "attempt": [{ "exists": true }]
      }
    }
  }
}
```

Use the target's [input transformer](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-transform-target-input.html) with the following input paths.

```json
{
  "eventKey": "$.detail.mail.tags.attempt[0]",
  "messageId": "$.detail.mail.messageId",
  "type": "$.detail-type",
  "sentAt": "$.detail.mail.timestamp",
  "at": "$.time"
}
```

The input template must produce exactly these five fields.

```json
{
  "eventKey": "<eventKey>",
  "messageId": "<messageId>",
  "type": "<type>",
  "sentAt": "<sentAt>",
  "at": "<at>"
}
```

Test the projection with fictional events in the EventBridge sandbox before enabling the rule. Verify the relay passes the SES configuration and tag headers and returns the same provider ID as `detail.mail.messageId`. Check the [four outcomes](invoicing-roadmap.md#email-delivery-events) and monitor failed invocations. A successful response also covers duplicates and unmatched tags. A 403 indicates disabled or invalid authentication, a 400 indicates an invalid projection and a 503 allows retry. Missing reports cannot confirm delivery.

## 1. Try it now with Mailpit

From the project directory with DDEV running, use these commands.

```sh
ddev exec npm run smtp:check
ddev exec npm run smtp:check -- --send
ddev mailpit
```

The first command checks the connection. The second sends one plain-text **Freiberio SMTP test** to `smtp-test@example.test`. Open [the local Mailpit inbox](https://freiberio.ddev.site:8026) to read it. For German, add `--lang=de` after `--send`.

The check never reads the account database or creates a login link. DDEV always uses its own Mailpit at `127.0.0.1:1025` and ignores external SMTP settings. It needs no AWS account, credentials or changes to `BETTER_AUTH_URL`.

To see an actual account email, request a sign-in link on [the local sign-in page](https://freiberio.ddev.site/signin) using an existing verified account. The request returns a generic response even for ineligible addresses. Following the link signs out other sessions. Keep Mailpit private and delete messages containing account links after testing.

## 2. Optional external SMTP setup

DDEV users can skip this section. For an external relay, use separate development and production credentials. Restrict development delivery to approved test addresses. The following example uses Amazon SES Mail Manager.

1. Choose a Region in the [SES console](https://console.aws.amazon.com/ses/). Check your [sending status](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) and [quotas](https://docs.aws.amazon.com/ses/latest/dg/manage-sending-quotas.html) in that Region.
2. Verify your [sending identity](https://docs.aws.amazon.com/ses/latest/dg/creating-identities.html) and publish its DKIM records. If using a [custom MAIL FROM domain](https://docs.aws.amazon.com/ses/latest/dg/mail-from.html), put its MX and SPF records on the chosen subdomain. Check DMARC alignment and leave existing inbound mail routing intact.
3. Configure an authenticated [Mail Manager endpoint](https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials-mail-manager.html) with TLS and restrict both the envelope sender and visible From address. Keep downloaded credentials outside the repository. Review [processing charges](https://aws.amazon.com/ses/pricing/) before testing.

## 3. Test SES from your computer

Use a private, Git-ignored `.env.local`. For Mail Manager use the generated endpoint hostname without a scheme or port and the matching SMTP credentials. IAM-based SMTP credentials use a [regional endpoint](https://docs.aws.amazon.com/general/latest/gr/ses.html). Keep secrets out of Git, logs, shell arguments and `NEXT_PUBLIC_*` variables. Next.js expands dollar signs in environment files, so escape a literal dollar sign as `\$`.

```dotenv
MAIL_FROM="Freiberio <accounts@example.com>"
SMTP_HOST=""
SMTP_PORT="587"
SMTP_SECURE="false"
SMTP_USER=""
SMTP_PASSWORD=""
SMTP_TEST_TO="success@simulator.amazonses.com"
```

Run the connection check **on the host** with Node 24, without the `ddev exec` prefix. The application inside DDEV continues to use Mailpit.

```sh
npm run smtp:check
```

[Nodemailer](https://nodemailer.com/smtp) checks the SMTP connection, TLS and configured login without sending. [Mail Manager](https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials-mail-manager.html) accepts STARTTLS on ports 587 and 25. Use 587 with `SMTP_SECURE=false` to require the STARTTLS upgrade.

**Optional external tests.** After configuring feedback below, set `SMTP_TEST_TO` to one address at a time and run `npm run smtp:check -- --send` on the host. Each run submits one plain-text test message without an account link. Normal charges apply to the [SES mailbox simulator](https://docs.aws.amazon.com/ses/latest/dg/send-an-email-from-console.html). Simulated bounces and complaints do not affect sender reputation.

| Test recipient | What to verify |
| --- | --- |
| `success@simulator.amazonses.com` | Check SES delivery metrics or a delivery event. The simulator has no inbox. |
| `bounce@simulator.amazonses.com` | A hard bounce reaches the monitored notification destination. |
| `complaint@simulator.amazonses.com` | A complaint reaches the monitored notification destination. |
| The designated test inbox | Check the inbox and spam folder. Inspect the received headers for SPF, DKIM and DMARC passes. |

SMTP acceptance alone cannot confirm delivery. Remove `SMTP_TEST_TO` when finished.

If login fails, check the Region and credential type. If the connection fails, check outbound TCP access and the port/TLS combination. If only sending fails, check the permitted senders, sending permissions and SES events. Keep credentials and raw SMTP replies private.

## 4. Limit account email

The app reserves a slot in MySQL before contacting an external relay. Registration, verification, sign-in and password resets share the same rolling limits across workers. Throttled requests skip the send and retain the normal response. A timeout still counts because the relay may already have accepted the email.

| Server setting | Default | Scope |
| --- | ---: | --- |
| `SMTP_RECIPIENT_COOLDOWN_SECONDS` | 60 | Minimum seconds between attempts to one address |
| `SMTP_RECIPIENT_HOURLY_LIMIT` | 5 | One address in the last hour |
| `SMTP_HOURLY_LIMIT` | 20 | All addresses in the last hour |
| `SMTP_DAILY_LIMIT` | 50 | All addresses in the last 24 hours |

Use positive integers and a cooldown of at most 86,400 seconds. Invalid settings or a missing authentication secret prevent external account mail. The `AuthMailAttempt` table stores a keyed digest of the lowercased address and an attempt time. The next reservation check removes attempts at least 24 hours old. DDEV Mailpit and the operator's standalone SMTP check bypass these counters. Run `ddev exec npm run test:mail-limits` to test concurrency and expiry in a disposable local database.

**Emergency stop.** Set `SMTP_ENABLED=false` and restart every app process. This also disables the manual SMTP check. Existing passwords and passkeys continue to work. Anyone with the credentials can bypass the app. For suspected misuse, close the affected endpoint in Mail Manager immediately, investigate activity and replace the password before reopening it.

## 5. Monitor delivery and prepare for launch

- **Feedback.** Configure [account suppression](https://docs.aws.amazon.com/ses/latest/dg/sending-email-suppression-list.html) and route [bounce and complaint events](https://docs.aws.amazon.com/ses/latest/dg/monitor-sending-activity-using-notifications-sns.html) to a monitored destination. Keep recipient addresses private and verify delivery of notifications.
- **Alarms.** Configure [CloudWatch alerts](https://docs.aws.amazon.com/ses/latest/dg/reputationdashboard-cloudwatch-alarm.html) for unexpected send volume, bounces and complaints. Alerts do not stop sending.
- **Development.** Restrict permitted recipients in the development endpoint's [traffic policy](https://docs.aws.amazon.com/ses/latest/dg/eb-filters.html). Preserve TLS and default deny rules.
- **Production.** Keep production credentials on the server and omit `SMTP_TEST_TO`. Set `BETTER_AUTH_URL` to the app origin and restrict access through initial account setup.
- **Launch check.** Verify the proxy supplies a trusted client IP. Open the production endpoint only when ready, restart the app and use `NODE_ENV=production npm run smtp:check` with project tooling installed to verify its login without sending. Use a controlled account to verify that sign-in and reset links open on the app subdomain and work only once. Keep tokens out of logs.

SES setup alone does not complete Freiberio's [remaining release work](development.md#remaining-release-work).
