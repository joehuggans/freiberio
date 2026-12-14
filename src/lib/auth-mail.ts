import "server-only";
import nodemailer from "nodemailer";
import { translator, type Locale } from "./i18n";

function localMail() {
  return process.env.IS_DDEV_PROJECT === "true" &&
    new URL(process.env.BETTER_AUTH_URL ?? "http://localhost").hostname.endsWith(".ddev.site");
}

export function authMailConfigured() {
  return localMail() || !!(process.env.SMTP_HOST && process.env.MAIL_FROM);
}

export async function sendAuthEmail(
  to: string,
  url: string,
  locale: Locale,
  purpose: "signin" | "verify" | "reset",
) {
  if (!authMailConfigured()) throw new Error("Email delivery is not configured.");
  const local = localMail();
  const secure = !local && process.env.SMTP_SECURE === "true";
  const transport = nodemailer.createTransport({
    host: local ? "127.0.0.1" : process.env.SMTP_HOST,
    port: local ? 1025 : Number(process.env.SMTP_PORT || (secure ? 465 : 587)),
    secure,
    requireTLS: !local && !secure,
    ...(local ? {} : process.env.SMTP_USER ? {
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const t = translator(locale);
  const subject = t(purpose === "signin" ? "Your Freiberio sign-in link" : purpose === "reset"
    ? "Reset your Freiberio account password" : "Verify your Freiberio recovery email");
  const message = t(purpose === "signin"
    ? "Use this link within 10 minutes to access your account. It works once."
    : purpose === "reset" ? "Use this link within 10 minutes to choose a new account password. It works once and signs out all devices."
    : "Use this link within 10 minutes to verify your recovery email address.");
  try {
    await transport.sendMail({
      from: local ? "Freiberio <noreply@freiberio.ddev.site>" : process.env.MAIL_FROM,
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
