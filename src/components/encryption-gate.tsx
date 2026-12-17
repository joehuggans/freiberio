"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLanguage } from "./language-provider";
import { LanguageSwitcher } from "./language-switcher";
import { ThemeToggle } from "./theme-toggle";
import { authClient } from "@/lib/auth-client";
import { useNavigationGuard, useUnsavedChanges } from "./navigation";
import {
  MAX_BACKUP_BYTES,
  readWorkspaceBackup,
  type WorkspaceBackup,
} from "@/lib/workspace-backup";
import { envelopeSchema, type VaultEnvelope } from "@/lib/vault/format";
import {
  generateRecoveryKey,
  importRecoveryKey,
  encryptWorkspace,
  decryptWorkspace,
  wrapRecoveryKey,
  unwrapRecoveryKey,
} from "@/lib/vault/crypto";
import {
  isUnlocked,
  onVaultChange,
  lockVault,
  openVault,
  serverJson,
  downloadFile,
} from "@/lib/vault/client";

import {
  encryptionSetupBlockers,
  createEmptyWorkspace,
} from "@/lib/vault/setup";

export function EncryptionGate({
  owner,
  children,
}: {
  owner: string;
  children: ReactNode;
}) {
  const { t, errorText } = useLanguage();
  const navigation = useNavigationGuard();
  const unlocked = useSyncExternalStore(
    onVaultChange,
    () => isUnlocked(owner),
    () => false,
  );
  const [ready, setReady] = useState(false);
  const [workspaceId, setWorkspaceId] = useState("");
  const [envelope, setEnvelope] = useState<VaultEnvelope | null>(null);
  const [setup, setSetup] = useState<WorkspaceBackup | null>(null);
  const [recovery, setRecovery] = useState(false);
  const [recoveryBackup, setRecoveryBackup] = useState<WorkspaceBackup | null>(
    null,
  );
  const [secret, setSecret] = useState("");
  const [verify, setVerify] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [remember, setRemember] = useState(true);
  const [remembered, setRemembered] = useState(false);
  const [importing, setImporting] = useState(false);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const deviceKey = (keyId: string) =>
    `freiberio-device-key:${owner}:${workspaceId}:${keyId}`;
  useUnsavedChanges(
    busy,
    t("Encryption setup is in progress. Leave this page?"),
  );
  useEffect(() => {
    let active = true;
    function clear() {
      if (isUnlocked(owner)) return;
      setSecret("");
      setVerify("");
      setPassphrase("");
      setConfirmPassphrase("");
      setReady(false);
      setRetry((n) => n + 1);
    }
    const unsubscribe = onVaultChange(clear);
    if (isUnlocked(owner)) {
      setReady(true);
      return unsubscribe;
    }
    (async () => {
      try {
        const result = await serverJson("/api/vault");
        if (!active) return;
        const saved = result.envelope
          ? envelopeSchema.parse(result.envelope)
          : null;
        setWorkspaceId(result.workspaceId);
        setEnvelope(saved);
        if (saved) {
          try {
            setRemembered(
              !!localStorage.getItem(
                `freiberio-device-key:${owner}:${result.workspaceId}:${saved.keyId}`,
              ),
            );
          } catch {
            setRemembered(false);
          }
          setSetup(null);
        } else {
          setSetup(createEmptyWorkspace());
        }
        if (active) setReady(true);
      } catch (e) {
        if (active) {
          setError(
            e instanceof Error
              ? e.message
              : "Something went wrong. Please try again.",
          );
          setReady(true);
        }
      }
    })();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [owner, retry]);
  useEffect(() => {
    if (!unlocked) return;
    let timer: ReturnType<typeof setTimeout>;
    // Automatic locks belong to this tab. Explicit lock/sign-out still broadcast.
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        navigation.clear();
        lockVault(false);
      }, 24 * 60 * 60_000);
    };
    const hide = () => {
      navigation.clear();
      lockVault(false);
    };
    const remote = (event: StorageEvent) => {
      if (event.key === "freiberio-lock") {
        navigation.clear();
        lockVault(false);
      }
    };
    reset();
    window.addEventListener("pointerdown", reset);
    window.addEventListener("keydown", reset);
    window.addEventListener("pagehide", hide);
    window.addEventListener("storage", remote);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("keydown", reset);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("storage", remote);
    };
  }, [unlocked, navigation]);
  async function run(work: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Something went wrong. Please try again.",
      );
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }
  async function rememberKey(value: string, keyId: string) {
    if (!remember) return;
    if (passphrase !== confirmPassphrase)
      throw new Error("The data unlock passphrases do not match.");
    const storageKey = deviceKey(keyId);
    const wrapped = await wrapRecoveryKey(value, passphrase, storageKey);
    try {
      localStorage.setItem(storageKey, wrapped);
    } catch {
      throw new Error(
        "This browser cannot remember the key. Disable remembering and keep your recovery key safe.",
      );
    }
  }
  function enter(
    key: CryptoKey,
    saved: VaultEnvelope,
    backup: WorkspaceBackup,
  ) {
    openVault(owner, key, saved, backup);
    setSecret("");
    setVerify("");
    setPassphrase("");
    setConfirmPassphrase("");
    setSetup(null);
    setRecoveryBackup(null);
    setRecovery(false);
    setImporting(false);
    setAck(false);
    navigation.clear();
  }
  async function unlock(submittedPassphrase = passphrase) {
    if (!envelope) return;
    await run(async () => {
      const latest = await serverJson("/api/vault");
      const saved = envelopeSchema.parse(latest.envelope);
      const storageKey = deviceKey(saved.keyId);
      const value =
        remembered && !importing
          ? await unwrapRecoveryKey(
              localStorage.getItem(storageKey) ?? "",
              submittedPassphrase,
              storageKey,
            )
          : secret.trim();
      const key = await importRecoveryKey(value);
      const backup = await decryptWorkspace(key, saved);
      if (!remembered || importing) await rememberKey(value, saved.keyId);
      enter(key, saved, backup);
    });
  }
  const initial = recovery ? recoveryBackup : setup;
  const settingUp = !envelope || recovery;
  const setupBlockers = encryptionSetupBlockers({
    snapshotReady: !!initial,
    recoveryKey: secret,
    verifiedKey: verify,
    remember,
    passphrase,
    confirmPassphrase,
    acknowledged: ack,
  });
  async function enable() {
    if (!initial || setupBlockers.length) return;
    await run(async () => {
      const key = await importRecoveryKey(secret);
      const saved = await encryptWorkspace(key, initial, {
        workspaceId,
        keyId: crypto.randomUUID(),
        revision: recovery ? envelope!.revision + 1 : 1,
      });
      // Verify authenticated decryption and the entire snapshot before saving.
      const checked = await decryptWorkspace(key, saved);
      if (JSON.stringify(checked) !== JSON.stringify(initial))
        throw new Error("Could not verify the encrypted workspace.");
      await rememberKey(secret, saved.keyId);
      if (recovery)
        await serverJson("/api/vault", {
          method: "PUT",
          body: JSON.stringify({
            expectedRevision: envelope!.revision,
            recovery: true,
            envelope: saved,
          }),
        });
      else
        await serverJson("/api/vault/setup", {
          method: "POST",
          body: JSON.stringify({
            envelope: saved,
          }),
        });
      const latest = envelopeSchema.parse(
        (await serverJson("/api/vault")).envelope,
      );
      const verified = await decryptWorkspace(key, latest);
      enter(key, latest, verified);
    });
  }
  async function readKey(file?: File) {
    if (!file) return;
    if (file.size > 1024)
      throw new Error("Could not read the recovery key file.");
    return (await file.text()).trim();
  }
  if (unlocked) return <>{children}</>;
  return (
    <main className="encryption-gate">
      <header>
        <strong>Freiberio</strong>
        <LanguageSwitcher />
        <ThemeToggle />
      </header>
      <form
        className="profile-card"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready || busy) return;
          if (settingUp) {
            if (!setupBlockers.length) void enable();
          } else {
            // Read the input itself: password managers may fill without a React change event.
            const fields = new FormData(event.currentTarget);
            void unlock(String(fields.get("data-unlock-passphrase") ?? passphrase));
          }
        }}
      >
        <h1>
          {t(
            settingUp ? "Set up workspace encryption" : "Unlock your workspace",
          )}
        </h1>
        <p>
          {t(
            settingUp
              ? "Keep your recovery key somewhere safe. You’ll need it on a new device or if you forget your data unlock passphrase."
              : "Your workspace is encrypted. Unlock it on this device with your data unlock passphrase or recovery key.",
          )}
        </p>
        {!ready ? (
          <p role="status">{t("Loading…")}</p>
        ) : settingUp ? (
          <>
            {recovery && (
              <div className="backup-warning">
                <strong>{t("Recover from an unencrypted backup")}</strong>
                <p>
                  {t(
                    "This replaces your encrypted workspace with only the records in your backup and a new key. Data missing from the backup cannot be recovered without the old key.",
                  )}
                </p>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() =>
                    downloadFile(
                      JSON.stringify(envelope),
                      `freiberio-encrypted-before-recovery-${Date.now()}.json`,
                    )
                  }
                >
                  {t("Download existing encrypted data")}
                </button>
                <label>
                  {t("Choose a Freiberio backup file")}
                  <input
                    type="file"
                    accept=".json,application/json"
                    disabled={busy}
                    onChange={(e) =>
                      void run(async () => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        if (file.size > MAX_BACKUP_BYTES)
                          throw new Error(
                            "This backup exceeds the 64 MB size limit.",
                          );
                        setRecoveryBackup(
                          readWorkspaceBackup(await file.text()),
                        );
                        setAck(false);
                      })
                    }
                  />
                </label>
                {recoveryBackup && (
                  <p>
                    {t(
                      "Recovery file: {clients} clients, {projects} projects, {entries} time entries, {invoices} invoices.",
                      {
                        clients: recoveryBackup.clients.length,
                        projects: recoveryBackup.projects.length,
                        entries: recoveryBackup.entries.length,
                        invoices: recoveryBackup.invoices.length,
                      },
                    )}
                  </p>
                )}
              </div>
            )}
            {!secret ? (
              <button
                type="button"
                className="button primary"
                disabled={busy || !initial}
                onClick={() => {
                  setSecret(generateRecoveryKey());
                  setVerify("");
                }}
              >
                {t("Generate recovery key")}
              </button>
            ) : (
              <>
                <label>
                  {t("Your new recovery key")}
                  <textarea
                    value={secret}
                    readOnly
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() =>
                    downloadFile(
                      secret + "\n",
                      `freiberio-recovery-key-${Date.now()}.txt`,
                      "text/plain",
                    )
                  }
                >
                  {t("Download recovery key")}
                </button>
                <label>
                  {t("Verify your saved recovery key")}
                  <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={verify}
                    disabled={busy}
                    onChange={(e) => setVerify(e.target.value)}
                  />
                </label>
                <label>
                  {t("Or select the saved key file")}
                  <input
                    type="file"
                    accept=".txt,text/plain"
                    disabled={busy}
                    onChange={(e) =>
                      void run(async () =>
                        setVerify((await readKey(e.target.files?.[0])) ?? ""),
                      )
                    }
                  />
                </label>
                <p className="field-note">
                  {t(
                    "Keep the recovery key separately from encrypted backups. Anyone with both can read your data.",
                  )}
                </p>
              </>
            )}
          </>
        ) : (
          <>
            {remembered && !importing ? (
              <>
                <label>
                  {t("Data unlock passphrase")}
                  <input
                    type="password"
                    id="data-unlock-passphrase"
                    name="data-unlock-passphrase"
                    aria-describedby="data-unlock-help"
                    autoComplete="current-password"
                    required
                    value={passphrase}
                    disabled={busy}
                    onChange={(e) => setPassphrase(e.target.value)}
                  />
                </label>
                <p id="data-unlock-help" className="field-note">
                  {t("Unlocks your encrypted data on this device. This passphrase never reaches Freiberio.")}
                </p>
              </>
            ) : (
              <>
                <label>
                  {t("Recovery key")}
                  <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={secret}
                    disabled={busy}
                    onChange={(e) => setSecret(e.target.value)}
                  />
                </label>
                <label>
                  {t("Import recovery key file")}
                  <input
                    type="file"
                    accept=".txt,text/plain"
                    disabled={busy}
                    onChange={(e) =>
                      void run(async () =>
                        setSecret((await readKey(e.target.files?.[0])) ?? ""),
                      )
                    }
                  />
                </label>
              </>
            )}
          </>
        )}
        {ready && (settingUp || !remembered || importing) && (
          <>
            <label className="backup-check">
              <input
                type="checkbox"
                checked={remember}
                disabled={busy}
                onChange={(e) => setRemember(e.target.checked)}
              />
              <span>{t("Remember an encrypted key on this device")}</span>
            </label>
            {remember && (
              <>
                <label>
                  {t("Data unlock passphrase (at least 16 characters)")}
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={passphrase}
                    disabled={busy}
                    onChange={(e) => setPassphrase(e.target.value)}
                  />
                </label>
                <label>
                  {t("Confirm data unlock passphrase")}
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassphrase}
                    disabled={busy}
                    onChange={(e) => setConfirmPassphrase(e.target.value)}
                  />
                </label>
                <p className="field-note">
                  {t(
                    "Use a long, unique passphrase. It never reaches Freiberio. If forgotten, import your recovery key again.",
                  )}
                </p>
              </>
            )}
          </>
        )}
        {ready && settingUp && (
          <label className="backup-check">
            <input
              type="checkbox"
              checked={ack}
              disabled={busy}
              onChange={(e) => setAck(e.target.checked)}
            />
            <span>
              {t(
                recovery
                  ? "I understand that recovery replaces the current data with this backup."
                  : "I saved my recovery key safely and understand that Freiberio cannot recover it.",
              )}
            </span>
          </label>
        )}
        {ready && settingUp && (
          <div
            id="encryption-setup-help"
            className="encryption-setup-help"
            role="status"
            aria-live="polite"
          >
            {setupBlockers.length ? (
              <>
                <strong>
                  {t("To enable encryption, complete these steps:")}
                </strong>
                <ul>
                  {setupBlockers.map((message) => (
                    <li key={message}>{t(message)}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p>
                {t(
                  "All setup checks are complete. You can enable encryption now.",
                )}
              </p>
            )}
          </div>
        )}
        {ready && (
          <button
            type="submit"
            className="button primary"
            aria-describedby={settingUp ? "encryption-setup-help" : undefined}
            disabled={busy || (settingUp && setupBlockers.length > 0)}
          >
            {t(
              busy
                ? "Working…"
                : settingUp
                  ? recovery
                    ? "Recover and replace workspace"
                    : "Enable encryption"
                  : "Unlock workspace",
            )}
          </button>
        )}
        {ready && recovery && (
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => {
              setRecovery(false);
              setRecoveryBackup(null);
              setSecret("");
              setVerify("");
              setPassphrase("");
              setConfirmPassphrase("");
              setAck(false);
              setError("");
            }}
          >
            {t("Back to unlock")}
          </button>
        )}
        {ready && envelope && !recovery && (
          <div className="encryption-actions">
            {remembered && (
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => {
                  setImporting(!importing);
                  setPassphrase("");
                  setConfirmPassphrase("");
                }}
              >
                {t(importing ? "Use data unlock passphrase" : "Use recovery key")}
              </button>
            )}
            {remembered && (
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => {
                  try {
                    localStorage.removeItem(deviceKey(envelope.keyId));
                    setRemembered(false);
                    setPassphrase("");
                  } catch {
                    setError("Could not forget the key on this device.");
                  }
                }}
              >
                {t("Forget key on this device")}
              </button>
            )}
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => {
                setRecovery(true);
                setSecret("");
                setVerify("");
                setPassphrase("");
                setConfirmPassphrase("");
                setAck(false);
              }}
            >
              {t("Lost every key? Recover from a backup")}
            </button>
          </div>
        )}
        <p className="field-note">
          {t(
            "The workspace locks on reload, sign-out or after 24 hours without interaction. Running timers continue while locked.",
          )}
        </p>
        {error && (
          <p role="alert" className="error-message">
            {errorText(error)}
          </p>
        )}
        <div className="encryption-actions">
          <a className="button secondary" href="/account">{t("Account access")}</a>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => {
              setError("");
              setRetry((n) => n + 1);
            }}
          >
            {t("Retry")}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await authClient.signOut();
                if (result.error)
                  throw new Error("Could not sign out. Please try again.");
                lockVault();
                navigation.clear();
                location.assign("/signin");
              })
            }
          >
            {t("Sign out")}
          </button>
        </div>
      </form>
    </main>
  );
}
