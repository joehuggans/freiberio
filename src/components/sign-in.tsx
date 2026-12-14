"use client";
import { useLanguage } from "@/components/language-provider";
import { useState } from "react";
import {
  Clock3,
  Layers3,
  ReceiptText,
  Download,
  Github,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { Brand } from "./brand";
import { ThemeToggle } from "./theme-toggle";
import { LanguageSwitcher } from "./language-switcher";
import { accountPath } from "@/lib/auth-policy";
import { AccountPasswordField } from "./account-password-fields";

export function SignIn({
  firstUser, allowSignup, returnTo, emailAvailable, linkError,
}: {
  firstUser: boolean;
  allowSignup: boolean;
  returnTo: string;
  emailAvailable: boolean;
  linkError: boolean;
}) {
  const { t, errorText } = useLanguage();
  const [mode, setMode] = useState<"password" | "email" | "signup" | "reset">(firstUser ? "signup" : "password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(linkError ? "This sign-in link is invalid or expired. Request a new one." : "");
  const [notice, setNotice] = useState("");
  const signup = mode === "signup";
  function choose(next: typeof mode) {
    setMode(next);
    setError("");
    setNotice("");
  }
  async function signInWithPasskey() {
    setBusy(true);
    setError("");
    try {
      if (!window.isSecureContext || !window.PublicKeyCredential)
        throw new Error("Passkeys are unavailable in this browser. Use a compatible browser or an email link.");
      const result = await authClient.signIn.passkey();
      if (result.error)
        throw new Error("Passkey sign-in was not completed. Try again or use an email link.");
      window.location.assign(returnTo);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to sign in. Please try again.");
    } finally { setBusy(false); }
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email")).trim().toLowerCase();
    try {
      if (mode === "password") {
        const result = await authClient.signIn.email({email, password: String(form.get("password")), callbackURL: returnTo});
        if (result.error) throw new Error(result.error.status === 429
          ? "Too many attempts. Please wait a minute and try again." : "Could not sign in. Check your email and password, and make sure your email is verified.");
        window.location.assign(returnTo);
        return;
      }
      if (mode === "reset") {
        const result = await authClient.requestPasswordReset({email});
        if (result.error) throw new Error("Could not request a password reset. Please try again later.");
        setNotice("If this address belongs to a verified account, a password reset link will arrive shortly.");
        return;
      }
      const result = await authClient.signIn.magicLink({
        email,
        ...(signup ? { name: String(form.get("name")).trim() } : {}),
        callbackURL: accountPath(returnTo),
        newUserCallbackURL: accountPath(returnTo),
        errorCallbackURL: `/signin?next=${encodeURIComponent(returnTo)}&error=link`,
      });
      if (result.error) throw new Error("Could not request a sign-in link. Please try again later.");
      setNotice("If this address is eligible, a sign-in link will arrive shortly. Check your inbox and spam folder.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect. Please try again.");
    } finally { setBusy(false); }
  }
  return (
    <div className="auth-page">
      <section className="auth-story">
        <header className="auth-header">
          <Brand />
          <div className="auth-header-actions">
            <a
              className="open-source-link"
              href="https://github.com/joehuggans/freiberio"
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("Open source on GitHub (opens in a new tab)")}
            >
              <Github size={18} aria-hidden="true" />
              <span>{t("Open source")}</span>
            </a>
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </header>
        <div className="auth-intro">
          <span className="eyebrow">{t("FOR FREELANCERS IN GERMANY")}</span>
          <h1>
            {t("Free time tracking")}
            <br />
            <span className="auth-highlight">{t("and invoicing.")}</span>
          </h1>
          <p>
            {t(
              "Track your work, manage clients and turn billable hours into invoices, with support for multiple currencies.",
            )}
          </p>
          <div className="auth-features">
            <span>
              <Clock3 size={19} /> {t("Timers, manual entries and reports")}
            </span>
            <span>
              <Layers3 size={19} /> {t("Client and project hourly rates")}
            </span>
            <span>
              <ReceiptText size={19} /> {t("Invoices with flexible VAT")}
            </span>
            <span>
              <Download size={19} /> {t("PDF invoice exports")}
            </span>
          </div>
        </div>
        <div className="auth-foot">freiberio.de</div>
      </section>
      <main className="auth-form-panel">
        <div className="auth-form-wrap">
          <span className="eyebrow">{t("YOUR WORKSPACE")}</span>
          <h2>{signup ? t("Make yourself at home.") : t("Welcome back.")}</h2>
          <p>{t("Sign in to your account, then unlock your encrypted workspace on this device.")}</p>
          <form onSubmit={submit}>
            {signup && <label>{t("Your name")}<input name="name" autoComplete="name" required maxLength={120} /></label>}
            <label>{t("Email address")}<input name="email" type="email" autoComplete={mode === "password" ? "username" : "email"} required maxLength={254} placeholder="you@example.com" /></label>
            {mode === "password" ? <AccountPasswordField name="password" label={"Account password"} current disabled={busy} /> :
              <p className="field-note">{t(signup
                ? "Verify your email, then add a password or passkey and set up workspace encryption."
                : mode === "reset" ? "Reset your account password using your verified email. Your encryption key and data unlock passphrase stay the same."
                : "Email recovery works only for a verified account email. It restores account access, not your encryption key.")}</p>}
            <button className="button primary auth-submit" disabled={busy || (mode !== "password" && !emailAvailable)}>
              {t(busy ? "Please wait…" : mode === "password" ? "Sign in with email and password" : mode === "reset" ? "Send password reset link" : "Send sign-in link")}
            </button>
          </form>
          {mode === "password" && <>
            <button className="text-button auth-switch" disabled={busy || !emailAvailable} onClick={() => choose("reset")}>{t("Forgot your account password?")}</button>
            <div className="auth-passkey-options">
              <button className="button secondary auth-submit" disabled={busy} onClick={() => void signInWithPasskey()}>
                {t(busy ? "Please wait…" : "Sign in with a passkey")}
              </button>
              <p className="field-note">{t("Use your device’s fingerprint, face recognition, PIN or security key. Your encryption recovery key is separate.")}</p>
              <button className="text-button auth-switch" disabled={busy || !emailAvailable} onClick={() => choose("email")}>
                {t("Lost your passkey? Email me a sign-in link")}
              </button>
            </div>
          </>}
          {error && <div className="error-message" role="alert">{errorText(error)}</div>}
          {notice && <p role="status">{errorText(notice)}</p>}
          {!emailAvailable && <p className="field-note">{t("Email links are currently unavailable. Sign in with your password or a registered passkey.")}</p>}
          {mode !== "password" && <button className="text-button auth-switch" disabled={busy} onClick={() => choose("password")}>{t("Back to sign-in")}</button>}
          {allowSignup && !firstUser && !signup && <button className="text-button auth-switch" disabled={busy} onClick={() => choose("signup")}>{t("New here? Create an account")}</button>}
          {firstUser && (
            <p className="auth-note">
              {t(
                "This will be your private workspace. Registration closes once your account is created.",
              )}
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
