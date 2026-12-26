/**
 * @file Server-only delivery for account links. Keep the token, recipient and SMTP
 * diagnostics out of logs. See docs/smtp.md for configuration and limits.
 */

import "server-only";
import { db } from "./db";
import { reserveAuthEmail, validMailLimits } from "./auth-mail-limits";
import { translator, type Locale } from "./i18n";
import { createSmtpTransport, smtpConfig } from "./smtp";

/**
 * Check local configuration, including quotas for remote delivery. This does not test
 * relay connectivity.
 */
export function authMailConfigured() {
  const config = smtpConfig(process.env);
  return !!config && (config.local || validMailLimits(process.env));
}

/**
 * Send a localised plain-text account link and close the transport. A normal return
 * includes throttled requests, so callers cannot infer delivery.
 * @throws On missing configuration or delivery failure.
 */
export async function sendAuthEmail(
  to: string,
  url: string,
  locale: Locale,
  purpose: "signin" | "verify" | "reset",
) {
  const config = smtpConfig(process.env);
  if (!config) throw new Error("Email delivery is not configured.");
  // Use the ordinary response for throttled requests, without an SMTP call.
  if (!config.local && !await reserveAuthEmail(db, to, process.env)) return;
  const transport = createSmtpTransport(config);
  const t = translator(locale);
  const subject = t(purpose === "signin" ? "Your Freiberio sign-in link" : purpose === "reset"
    ? "Reset your Freiberio account password" : "Verify your Freiberio recovery email");
  const message = t(purpose === "signin"
    ? "Use this link within 10 minutes to access your account. It works once."
    : purpose === "reset" ? "Use this link within 10 minutes to choose a new account password. It works once and signs out all devices."
    : "Use this link within 10 minutes to verify your recovery email address.");
  try {
    await transport.sendMail({
      to,
      subject,
      text: `${subject}\n\n${message}\n\n${url}\n\n${t("This link does not decrypt your workspace. Your encryption recovery key stays with you.")}\n\n${t("If you did not request this email, you can ignore it.")}`,
    });
  } catch {
    // Transport errors can contain recipient addresses or SMTP credentials.
    throw new Error("Could not send the account email. Please try again.");
  } finally {
    transport.close();
  }
}
