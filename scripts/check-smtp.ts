/**
 * @file Standalone relay check using the same settings as account mail. The optional
 * test delivery contains no authentication link. See docs/smtp.md.
 */

import { loadEnvConfig } from "@next/env";
import { z } from "zod";
import { translator, type Message } from "../src/lib/i18n";
import { createSmtpTransport, smtpConfig, smtpEnabled } from "../src/lib/smtp";

const args = process.argv.slice(2);
const t = translator(args.includes("--lang=de") ? "de" : "en");

function fail(message: Message) {
  console.error(t(message));
  process.exitCode = 1;
}

/**
 * Verify connectivity by default. Only --send attempts delivery, using the local sink
 * or the configured test recipient. Report failures without transport diagnostics.
 */
async function main() {
  if (args.some(arg => !["--send", "--lang=en", "--lang=de"].includes(arg)))
    return fail("Use npm run smtp:check with optional --send and --lang=en or --lang=de.");

  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  if (!smtpEnabled(process.env))
    return fail("SMTP is disabled. Check SMTP_ENABLED before testing.");
  const config = smtpConfig(process.env);
  if (!config)
    return fail("Check MAIL_FROM, SMTP_HOST, SMTP_PORT, SMTP_SECURE and the SMTP credentials. See docs/smtp.md.");

  const send = args.includes("--send");
  const to = config.local ? "smtp-test@example.test" : process.env.SMTP_TEST_TO?.trim();
  if (send && !z.email().safeParse(to).success)
    return fail("Set SMTP_TEST_TO to one test email address before sending.");

  const transport = createSmtpTransport(config);
  try {
    if (!send) {
      await transport.verify();
      console.log(t(config.local
        ? "Connected to local Mailpit. No email was sent."
        : "SMTP connection verified. No email was sent."));
      return;
    }

    await transport.sendMail({
      to,
      subject: t("Freiberio SMTP test"),
      text: t("This message tests email delivery for Freiberio. It contains no account link or workspace data."),
    });
    console.log(t(config.local
      ? "Mailpit captured the test email. Run ddev mailpit to open the inbox."
      : "The SMTP server accepted the test email. Check the recipient inbox or delivery events."));
  } catch (error) {
    // Never echo server replies, recipients, credentials or command arguments.
    if (error instanceof Error && "code" in error && error.code === "EAUTH")
      return fail("SMTP authentication failed. Check the SMTP username, password and region.");
    fail(send
      ? "Could not send the test email. Check the connection, verified sender and allowed recipients."
      : "SMTP connection failed. Check the host, port, TLS settings and network access.");
  } finally {
    transport.close();
  }
}

main().catch(() => fail("Could not check SMTP. Review the settings in docs/smtp.md."));
