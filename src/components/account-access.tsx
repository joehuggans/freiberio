/**
 * @file Manage verified email, account passwords and passkeys from the signed-in
 * account page. These controls do not unlock encrypted records. See
 * docs/authentication.md.
 */

"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { accountPath } from "@/lib/auth-policy";
import { useLanguage } from "./language-provider";
import { LanguageSwitcher } from "./language-switcher";
import { ThemeToggle } from "./theme-toggle";
import { WorkspaceLink } from "./navigation";
import { AccountPasswordField, NewAccountPasswordFields } from "./account-password-fields";
import { validAccountPassword } from "@/lib/password-policy";

/**
 * Show available actions from the session's credential metadata. The server still
 * checks mailbox verification and session freshness on sensitive operations.
 */
export function AccountAccess({ email, verified, emailAvailable, hasPassword, passkeys, returnTo, linkError }: {
  email: string;
  verified: boolean;
  emailAvailable: boolean;
  hasPassword: boolean;
  passkeys: { id: string; name: string | null; createdAt: string }[];
  returnTo: string;
  linkError: boolean;
}) {
  const { t, errorText, dateLocale } = useLanguage();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(linkError ? "This sign-in link is invalid or expired. Request a new one." : "");
  const [notice, setNotice] = useState("");
  async function run(work: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); router.refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Something went wrong. Please try again."); }
    finally { setBusy(false); }
  }
  async function addPasskey() {
    await run(async () => {
      if (!window.isSecureContext || !window.PublicKeyCredential)
        throw new Error("Passkeys are unavailable in this browser. Use a compatible browser or an email link.");
      const result = await authClient.passkey.addPasskey();
      if (result.error) throw new Error(result.error.status === 401 || result.error.status === 403
        ? "Sign in again before changing your passkeys." : "Passkey creation was not completed. Please try again.");
      setNotice("Passkey added.");
    });
  }
  return <main className="encryption-gate account-access">
    <header><strong>Freiberio</strong><LanguageSwitcher /><ThemeToggle /></header>
    <section className="profile-card">
      <h1>{t("Account access")}</h1>
      <p>{email}</p>
      <p>{t("Your account password or passkey signs you in. Your data unlock passphrase or recovery-key file unlocks your business data separately.")}</p>
      {!verified && <>
        <h2>{t("Recovery email")}</h2>
        <p>{t("Verify your email so you can regain account access if you lose your passkeys.")}</p>
        <p className="field-note">{t("Email recovery cannot decrypt your workspace. Keep your encryption recovery key and independent backups safe.")}</p>
        <button className="button secondary" disabled={busy || !emailAvailable} onClick={() => void run(async () => {
          const result = await authClient.sendVerificationEmail({ email, callbackURL: accountPath(returnTo) });
          if (result.error) throw new Error("Could not send the account email. Please try again.");
          setNotice("Verification email requested. Follow its link, then return to this page.");
        })}>{t("Verify recovery email")}</button>
      </>}
      {!emailAvailable && <p className="field-note">{t("Email delivery is not configured. Recovery by email and passkey removal are unavailable.")}</p>}
      <h2>{t("Account password")}</h2>
      <p>{t(hasPassword ? "Changing your account password signs out your other devices." : "Set an account password to sign in with your email address.")}</p>
      {!verified && <p className="field-note">{t("Verify your email before setting an account password.")}</p>}
      <form className="account-password-form" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        void run(async () => {
          const newPassword = String(values.get("newPassword"));
          if (!validAccountPassword(newPassword)) throw new Error("Use an account password of 15–128 characters.");
          if (newPassword !== values.get("confirmPassword")) throw new Error("Account passwords do not match.");
          // Initial setup has no current password to prove. The dedicated endpoint
          // checks for an existing credential under a database lock.
          const result = hasPassword
            ? await authClient.changePassword({newPassword, currentPassword: String(values.get("currentPassword")), revokeOtherSessions: true})
            : await authClient.$fetch("/set-account-password", {method: "POST", body: {newPassword}});
          if (result.error) throw new Error(result.error.status === 401 || result.error.status === 403
            ? "Sign in again before changing your account password." : "Could not save your password. Check your current password or sign in again.");
          form.reset();
          setNotice("Account password saved. Your encrypted workspace is unchanged.");
        });
      }}>
        {hasPassword && <AccountPasswordField name="currentPassword" label={"Current account password"} current disabled={busy || !verified} />}
        <NewAccountPasswordFields disabled={busy || !verified} />
        <button className="button secondary" disabled={busy || !verified}>{t(busy ? "Working…" : hasPassword ? "Change password" : "Set account password")}</button>
      </form>
      <h2>{t("Passkeys")}</h2>
      {passkeys.length === 0 && <p>{t("Add a passkey to sign in without an account password.")}</p>}
      <ul className="passkey-list">{passkeys.map(p => <li key={p.id}>
        <div><strong>{p.name || t("Passkey")}</strong><small>{t("Added {date}", { date: new Date(p.createdAt).toLocaleDateString(dateLocale) })}</small></div>
        <button className="button secondary" disabled={busy || !verified || !emailAvailable} aria-label={t("Remove passkey {name}", { name: p.name || t("Passkey") })} onClick={() => {
          if (!window.confirm(t("Remove this passkey? You can still sign in using another passkey or your verified recovery email."))) return;
          void run(async () => {
            const result = await authClient.passkey.deletePasskey({ id: p.id });
            if (result.error) throw new Error("Could not remove the passkey. Sign in again and try again.");
            setNotice("Passkey removed.");
          });
        }}>{t("Remove")}</button>
      </li>)}</ul>
      <button className="button secondary" disabled={busy} onClick={() => void addPasskey()}>{t(busy ? "Working…" : "Add passkey")}</button>
      {error && <p role="alert" className="error-message">{errorText(error)}</p>}
      {notice && <p role="status">{errorText(notice)}</p>}
      <div className="encryption-actions">
        <WorkspaceLink className="button primary" href={returnTo}>{t("Go to your workspace")}</WorkspaceLink>
      </div>
    </section>
  </main>;
}
