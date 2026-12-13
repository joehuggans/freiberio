"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { accountPath } from "@/lib/auth-policy";
import { lockVault } from "@/lib/vault/client";
import { useLanguage } from "./language-provider";
import { LanguageSwitcher } from "./language-switcher";
import { ThemeToggle } from "./theme-toggle";
import { WorkspaceLink } from "./navigation";

export function AccountAccess({ email, verified, emailAvailable, passkeys, returnTo, linkError }: {
  email: string;
  verified: boolean;
  emailAvailable: boolean;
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
  async function signOut(again = false) {
    await run(async () => {
      const result = await authClient.signOut();
      if (result.error) throw new Error("Could not sign out. Please try again.");
      lockVault();
      location.assign(again ? "/signin?next=%2Faccount" : "/signin");
    });
  }
  async function addPasskey(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    // Read the submitted value directly, including text entered while the
    // server-rendered page was still becoming interactive.
    const name = String(new FormData(form).get("passkeyName") ?? "").trim();
    await run(async () => {
      if (!window.isSecureContext || !window.PublicKeyCredential)
        throw new Error("Passkeys are unavailable in this browser. Use a compatible browser or an email link.");
      const result = await authClient.passkey.addPasskey({ name: name || undefined });
      if (result.error) throw new Error(result.error.status === 401 || result.error.status === 403
        ? "Sign in again before changing your passkeys." : "Passkey creation was not completed. Please try again.");
      form.reset();
      setNotice("Passkey added. Test sign-in before relying on it.");
    });
  }
  return <main className="encryption-gate account-access">
    <header><strong>Freiberio</strong><LanguageSwitcher /><ThemeToggle /></header>
    <section className="profile-card">
      <h1>{t("Account access")}</h1>
      <p>{email}</p>
      <p>{t("Passkeys sign you in. Your local passphrase or recovery-key file unlocks your business data separately.")}</p>
      <h2>{t("Recovery email")}</h2>
      <p>{t(verified ? "Your recovery email is verified." : "Verify your email so you can regain account access if you lose your passkeys.")}</p>
      <p className="field-note">{t("Email recovery cannot decrypt your workspace. Keep your encryption recovery key and independent backups safe.")}</p>
      {!verified && <button className="button secondary" disabled={busy || !emailAvailable} onClick={() => void run(async () => {
        const result = await authClient.sendVerificationEmail({ email, callbackURL: accountPath(returnTo) });
        if (result.error) throw new Error("Could not send the account email. Please try again.");
        setNotice("Verification email requested. Follow its link, then return to this page.");
      })}>{t("Verify recovery email")}</button>}
      {!emailAvailable && <p className="field-note">{t("Email delivery is not configured. Recovery by email and passkey removal are unavailable.")}</p>}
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
      <form onSubmit={event => void addPasskey(event)}>
        <label>{t("Passkey name (optional)")}<input name="passkeyName" maxLength={80} disabled={busy} autoComplete="off" /></label>
        <button className="button primary" disabled={busy}>{t(busy ? "Working…" : "Add passkey")}</button>
      </form>
      {passkeys.length > 0 && <button className="button secondary" disabled={busy} onClick={() => void run(async () => {
        const result = await authClient.signIn.passkey();
        if (result.error) throw new Error("Passkey sign-in was not completed. Try again or use an email link.");
        setNotice("Passkey sign-in verified.");
      })}>{t("Test passkey sign-in")}</button>}
      {error && <p role="alert" className="error-message">{errorText(error)}</p>}
      {notice && <p role="status">{errorText(notice)}</p>}
      <div className="encryption-actions">
        {passkeys.length > 0 && <WorkspaceLink className="button primary" href={returnTo}>{t("Continue to workspace")}</WorkspaceLink>}
        <button className="button secondary" disabled={busy} onClick={() => void signOut(true)}>{t("Sign in again")}</button>
        <button className="button secondary" disabled={busy} onClick={() => void signOut()}>{t("Sign out")}</button>
      </div>
    </section>
  </main>;
}
