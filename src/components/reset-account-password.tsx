/**
 * @file Redeem a password reset link in the browser. Account recovery and vault
 * recovery are separate operations. See docs/authentication.md.
 */

"use client";

import {useEffect, useRef, useState} from "react";
import Link from "next/link";
import {authClient} from "@/lib/auth-client";
import {validAccountPassword} from "@/lib/password-policy";
import {useLanguage} from "./language-provider";
import {LanguageSwitcher} from "./language-switcher";
import {ThemeToggle} from "./theme-toggle";
import {NewAccountPasswordFields} from "./account-password-fields";

/**
 * Read the fragment once and remove it from browser history. The server verifies the
 * token when the user submits a new account password.
 */
export function ResetAccountPassword() {
  const {t, errorText} = useLanguage();
  const token = useRef("");
  const initialized = useRef(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    token.current = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    window.history.replaceState(window.history.state, "", "/reset-password");
    if (!/^[A-Za-z0-9_-]{20,256}$/.test(token.current)) {
      token.current = "";
      setError("This password reset link is invalid or expired. Request a new one.");
    } else setReady(true);
  }, []);
  return <main className="encryption-gate account-access">
    <header><strong>Freiberio</strong><LanguageSwitcher /><ThemeToggle /></header>
    <section className="profile-card">
      <h1>{t("Reset account password")}</h1>
      <p>{t("Resetting your account password signs out all devices. It does not change your encryption key or data unlock passphrase.")}</p>
      {done ? <p role="status">{t("Account password reset. Sign in with your new password, then unlock your workspace.")}</p> : ready &&
        <form className="account-password-form" onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget;
          const values = new FormData(form);
          setBusy(true); setError("");
          try {
            const newPassword = String(values.get("newPassword"));
            if (!validAccountPassword(newPassword)) throw new Error("Use an account password of 15–128 characters.");
            if (newPassword !== values.get("confirmPassword")) throw new Error("Account passwords do not match.");
            const result = await authClient.resetPassword({token: token.current, newPassword});
            if (result.error) throw new Error(result.error.status === 429
              ? "Too many attempts. Please wait a minute and try again." : "This password reset link is invalid or expired. Request a new one.");
            form.reset(); token.current = ""; setDone(true);
          } catch (e) {setError(e instanceof Error ? e.message : "Could not connect. Please try again.");}
          finally {setBusy(false);}
        }}>
          <NewAccountPasswordFields disabled={busy} />
          <button className="button primary" disabled={busy}>{t(busy ? "Working…" : "Reset account password")}</button>
        </form>}
      {error && <p role="alert" className="error-message">{errorText(error)}</p>}
      <Link href="/signin" className="text-button">{t("Back to sign-in")}</Link>
    </section>
  </main>;
}
