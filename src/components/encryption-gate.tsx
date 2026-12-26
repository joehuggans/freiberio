/**
 * @file Browser boundary between account access and readable business records.
 * Coordinates setup, unlock, recovery and local locking with vault/client.ts. See
 * docs/encryption.md.
 */

"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useLanguage } from "./language-provider";
import { LanguageSwitcher } from "./language-switcher";
import { ThemeToggle } from "./theme-toggle";
import { authClient } from "@/lib/auth-client";
import { useNavigationGuard, useUnsavedChanges } from "./navigation";
import {
  lockedBundle,
  unpack,
  bundleLimit,
  restoreObjects,
  type Objects,
} from "@/lib/vault/receipts";
import { type WorkspaceBackup } from "@/lib/workspace-backup";
import { decryptMessage, vaultStatusSchema, type VaultEnvelope } from "@/lib/vault/format";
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

/**
 * Mount the workspace only for the unlocked owner. Clear navigation blockers when
 * locking so an unsaved form cannot keep sensitive content on screen.
 */
export function EncryptionGate({
  owner,
  children,
}: {
  owner: string;
  children: ReactNode;
}) {
  const navigation = useNavigationGuard();
  const unlocked = useSyncExternalStore(
    onVaultChange,
    () => isUnlocked(owner),
    () => false,
  );
  useEffect(() => {
    if (!unlocked) return;
    let timer: ReturnType<typeof setTimeout>;
    // Automatic locks belong to this tab. Explicit lock/sign-out still broadcast.
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () => {
          navigation.clear();
          lockVault(false);
        },
        24 * 60 * 60_000,
      );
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
  if (unlocked) return <>{children}</>;
  return <LockedWorkspace key={owner} owner={owner} />;
}

const loading = { status: "loading" } as const;

type GateState =
  | typeof loading
  | { status: "error" }
  | { status: "setup"; workspaceId: string; initial: WorkspaceBackup }
  | { status: "unlock"; workspaceId: string; envelope: VaultEnvelope };

async function readStatus(signal?: AbortSignal) {
  return vaultStatusSchema.parse(await serverJson("/api/vault", { signal }));
}

/**
 * Scope the browser's wrapped recovery key to the account, workspace and key
 * generation. A replacement must not reuse an old wrapper.
 */
function deviceKey(owner: string, workspaceId: string, keyId: string) {
  return `freiberio-device-key:${owner}:${workspaceId}:${keyId}`;
}

/**
 * Own the secret-entry fields until unlock or recovery finishes. The owner key on
 * this component resets those fields on account changes.
 */
function LockedWorkspace({ owner }: { owner: string }) {
  const { t, errorText } = useLanguage();
  const navigation = useNavigationGuard();
  const [gate, setGate] = useState<GateState>(loading);
  const [recovering, setRecovering] = useState(false);
  const originals = useRef<Objects>({});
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
  const unlockInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useUnsavedChanges(
    busy,
    t("Encryption setup is in progress. Leave this page?"),
  );
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // Fast Refresh can restart this effect while preserving the previous state.
    setGate(loading);
    setError("");

    /**
     * Offer initial setup only on an explicit null envelope. A failed status read
     * must leave the vault locked.
     */
    async function check() {
      try {
        const { workspaceId, envelope } = await readStatus(signal);
        if (signal.aborted) return;
        if (envelope === null) {
          setGate({
            status: "setup",
            workspaceId,
            initial: createEmptyWorkspace(),
          });
          return;
        }
        try {
          setRemembered(
            !!localStorage.getItem(
              deviceKey(owner, workspaceId, envelope.keyId),
            ),
          );
        } catch {
          setRemembered(false);
        }
        setGate({ status: "unlock", workspaceId, envelope });
      } catch (e) {
        if (signal.aborted) return;
        setError(
          e instanceof Error && e.message === "Please sign in."
            ? "Please sign in."
            : "Could not load your workspace.",
        );
        setGate({ status: "error" });
      }
    }
    void check();
    return () => controller.abort();
  }, [owner, retry]);

  /**
   * Serialise operations with a ref so a second submission cannot start before React
   * paints the busy state.
   */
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
  function frame(content: ReactNode) {
    return (
      <main className="encryption-gate">
        <header>
          <strong>Freiberio</strong>
          <LanguageSwitcher />
          <ThemeToggle />
          <button
            type="button"
            className="text-button"
            disabled={busy || gate.status === "loading"}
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
        </header>
        {content}
      </main>
    );
  }
  if (gate.status === "loading")
    return frame(
      <p className="profile-card" role="status">{t("Loading workspace…")}</p>,
    );
  const accountLink = <a href="/account">{t("Account access")}</a>;
  if (gate.status === "error")
    return frame(
      <div className="profile-card">
        <p role="alert" className="error-message">
          {error ? errorText(error) : t("Could not load your workspace.")}
        </p>
        <button
          type="button"
          className="button primary"
          disabled={busy}
          onClick={() => {
            setGate(loading);
            setRetry((n) => n + 1);
          }}
        >
          {t("Retry")}
        </button>
        {accountLink}
      </div>,
    );
  const { workspaceId } = gate;
  const envelope = gate.status === "unlock" ? gate.envelope : null;
  async function readExisting() {
    const latest = await readStatus();
    if (latest.workspaceId !== workspaceId || !latest.envelope)
      throw new Error("Invalid encrypted workspace.");
    return latest.envelope;
  }

  /**
   * If requested, persist only the locally wrapped key. Reject mismatched passphrases
   * or unavailable storage before relying on this device for unlock.
   */
  async function rememberKey(value: string, keyId: string) {
    if (!remember) return;
    if (passphrase !== confirmPassphrase)
      throw new Error("The data unlock passphrases do not match.");
    const storageKey = deviceKey(owner, workspaceId, keyId);
    const wrapped = await wrapRecoveryKey(value, passphrase, storageKey);
    try {
      localStorage.setItem(storageKey, wrapped);
    } catch {
      throw new Error(
        "This browser cannot remember the key. Disable remembering and keep your recovery key safe.",
      );
    }
  }
  function clearFields() {
    setSecret("");
    setVerify("");
    setPassphrase("");
    setConfirmPassphrase("");
    originals.current = {};
    setRecoveryBackup(null);
    setAck(false);
    setError("");
  }
  function enter(
    key: CryptoKey,
    saved: VaultEnvelope,
    backup: WorkspaceBackup,
  ) {
    clearFields();
    openVault(owner, key, saved, backup);
    navigation.clear();
  }

  /**
   * Read the current envelope before choosing a remembered or supplied key. Enter the
   * workspace only after authenticated decryption and validation.
   */
  async function unlock(submittedPassphrase = passphrase) {
    if (!envelope) return;
    await run(async () => {
      // Another device may have replaced the key while this prompt was
      // open. Look up the local wrapper using the latest envelope's key ID.
      const saved = await readExisting();
      const storageKey = deviceKey(owner, workspaceId, saved.keyId);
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
  const recovery = gate.status === "unlock" && recovering;
  const initial =
    gate.status === "setup" ? gate.initial : recovery ? recoveryBackup : null;
  const settingUp = gate.status === "setup" || recovery;
  const setupBlockers = encryptionSetupBlockers({
    snapshotReady: !!initial,
    recoveryKey: secret,
    verifiedKey: verify,
    remember,
    passphrase,
    confirmPassphrase,
    acknowledged: ack,
  });

  /**
   * Stage attachments and verify a local encryption round trip. Setup creates
   * revision one. Recovery must replace the expected revision. Read back the saved
   * envelope before entering.
   */
  async function enable() {
    if (!initial || setupBlockers.length) return;
    await run(async () => {
      const key = await importRecoveryKey(secret);
      const snapshot = structuredClone(initial);
      const metadata = {
        workspaceId,
        keyId: crypto.randomUUID(),
        revision: recovery ? envelope!.revision + 1 : 1,
      };
      const commit = await restoreObjects(
        snapshot,
        originals.current,
        key,
        metadata,
      );
      const saved = await encryptWorkspace(key, snapshot, metadata);
      // Verify authenticated decryption and the entire snapshot before saving.
      const checked = await decryptWorkspace(key, saved);
      if (JSON.stringify(checked) !== JSON.stringify(snapshot))
        throw new Error("Could not verify the encrypted workspace.");
      await rememberKey(secret, saved.keyId);
      // A failed response can leave the outcome of the write uncertain.
      // Check again before allowing another setup or replacement attempt.
      try {
        if (recovery)
          await serverJson("/api/vault", {
            method: "PUT",
            body: JSON.stringify({
              expectedRevision: envelope!.revision,
              recovery: true,
              commit,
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
        setGate(loading);
        const latest = await readExisting();
        const verified = await decryptWorkspace(key, latest);
        enter(key, latest, verified);
      } catch (e) {
        clearFields();
        setRecovering(false);
        setImporting(false);
        setGate({ status: "error" });
        throw e;
      }
    });
  }
  async function readKey(file?: File) {
    if (!file) return;
    if (file.size > 1024)
      throw new Error("Could not read the recovery key file.");
    return (await file.text()).trim();
  }
  const credentialError = !settingUp && error === decryptMessage;
  const inlineError = credentialError && (
    <p id="unlock-error" role="alert" className="error-message">{errorText(error)}</p>
  );
  return frame(
    <form
      className={settingUp ? "profile-card" : "profile-card unlock-card"}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        if (settingUp) {
          if (!setupBlockers.length) void enable();
        } else {
          // Read the input itself: password managers may fill without a React change event.
          const fields = new FormData(event.currentTarget);
          void unlock(
            String(fields.get("data-unlock-passphrase") ?? passphrase),
          );
        }
      }}
    >
      <h1>
        {t(
          recovery
            ? "Recover from an unencrypted backup"
            : settingUp
              ? "Set up workspace encryption"
              : "Unlock your workspace",
        )}
      </h1>
      {settingUp && (
        <p>{t("Keep your recovery key somewhere safe. You’ll need it on a new device or if you forget your data unlock passphrase.")}</p>
      )}
      {settingUp ? (
        <>
          {recovery && (
            <div className="backup-warning">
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
                  void run(async () =>
                    downloadFile(
                      JSON.stringify(await lockedBundle(envelope!)),
                      `freiberio-encrypted-before-recovery-${Date.now()}.json`,
                    ),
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
                      originals.current = {};
                      setRecoveryBackup(null);
                      if (file.size > bundleLimit)
                        throw new Error(
                          "The backup or attachment is missing or damaged.",
                        );
                      const result = await unpack(await file.text());
                      originals.current = result.objects;
                      setRecoveryBackup(result.backup);
                      setAck(false);
                    })
                  }
                />
              </label>
              {recoveryBackup && (
                <p>
                  {t(
                    "Recovery file: {clients} clients, {projects} projects, {entries} time entries, {invoices} invoices, {transactions} bank transactions, {expenses} expenses and {files} supporting documents.",
                    {
                      clients: recoveryBackup.clients.length,
                      projects: recoveryBackup.projects.length,
                      entries: recoveryBackup.entries.length,
                      invoices: recoveryBackup.invoices.length,
                      transactions: recoveryBackup.transactions?.length ?? 0,
                      expenses: recoveryBackup.ledger?.expenses.length ?? 0,
                      files: recoveryBackup.ledger?.documents.length ?? 0,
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
                  ref={unlockInput}
                  aria-invalid={credentialError || undefined}
                  aria-describedby={credentialError ? "data-unlock-help unlock-error" : "data-unlock-help"}
                  autoComplete="current-password"
                  required
                  value={passphrase}
                  disabled={busy}
                  onChange={(e) => setPassphrase(e.target.value)}
                />
              </label>
              {inlineError}
              <p id="data-unlock-help" className="field-note">
                {t(
                  "This passphrase is separate from your account password.",
                )}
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
                  ref={unlockInput}
                  aria-invalid={credentialError || undefined}
                  aria-describedby={credentialError ? "unlock-error" : undefined}
                  value={secret}
                  disabled={busy}
                  onChange={(e) => setSecret(e.target.value)}
                />
              </label>
              {inlineError}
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
      {(settingUp || !remembered || importing) && (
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
      {settingUp && (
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
      {settingUp && (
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
      {recovery && (
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() => {
            setRecovering(false);
            clearFields();
          }}
        >
          {t("Back to unlock")}
        </button>
      )}
      {envelope && !recovery && (
        <>
          {remembered && (
            <button
              type="button"
              className="unlock-link unlock-method"
              disabled={busy}
              onClick={() => {
                clearFields();
                setImporting(!importing);
                requestAnimationFrame(() => unlockInput.current?.focus());
              }}
            >
              {t(importing ? "Use data unlock passphrase" : "Use recovery key instead")}
            </button>
          )}
          <details className="unlock-help">
            <summary>{t("Trouble unlocking?")}</summary>
            <div className="unlock-help-items">
              <div>
                <button
                  type="button"
                  className="unlock-link"
                  disabled={busy}
                  onClick={() => {
                    clearFields();
                    setRecovering(true);
                  }}
                >
                  {t("Recover from a backup")}
                </button>
                <p>{t("If you’ve lost every key, you can recover from an unencrypted backup.")}</p>
              </div>
              {remembered && (
                <div>
                  <button
                    type="button"
                    className="unlock-link"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(t("Forget the saved key on this device? You’ll need your recovery key to unlock here again."))) return;
                      try {
                        localStorage.removeItem(deviceKey(owner, workspaceId, envelope.keyId));
                        clearFields();
                        setRemembered(false);
                        setImporting(false);
                        requestAnimationFrame(() => unlockInput.current?.focus());
                      } catch {
                        setError("Could not forget the key on this device.");
                      }
                    }}
                  >
                    {t("Forget key on this device")}
                  </button>
                  <p>{t("You’ll need your recovery key the next time you unlock on this device.")}</p>
                </div>
              )}
              <div>
                {accountLink}
                <p>{t("Manage how you sign in to your account.")}</p>
              </div>
              <p>{t("The workspace locks on reload, sign-out or after 24 hours without interaction. Running timers continue while locked.")}</p>
            </div>
          </details>
        </>
      )}
      {error && !credentialError && (
        <p role="alert" className="error-message">
          {errorText(error)}
        </p>
      )}
      {settingUp && accountLink}
    </form>
  );
}
