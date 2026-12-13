"use client";

import {
  encryptedBackup,
  readEncryptedBackup,
  downloadFile,
  workspaceRequest,
} from "@/lib/vault/client";

import { useEffect, useRef, useState } from "react";
import { importRecoveryKey } from "@/lib/vault/crypto";
import { MAX_VAULT_BYTES } from "@/lib/vault/format";
import { Download, Upload } from "lucide-react";
import { useLanguage } from "./language-provider";
import {
  WorkspaceLink,
  useNavigationGuard,
  useUnsavedChanges,
} from "./navigation";
import {
  backupCounts,
  readWorkspaceBackup,
  type WorkspaceBackup,
} from "@/lib/workspace-backup";

function useBackupHistory(owner: string) {
  const key = `freiberio-backup-download:${owner}`;
  const [last, setLast] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    function read() {
      try {
        const value = localStorage.getItem(key);
        setLast(value && Number.isFinite(Date.parse(value)) ? value : null);
      } catch {
        setLast(null);
      }
      setReady(true);
    }
    read();
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, [key]);
  return {
    last,
    ready,
    record() {
      const date = new Date().toISOString();
      setLast(date);
      try {
        localStorage.setItem(key, date);
      } catch {
        /* History is optional. */
      }
    },
  };
}

export function BackupReminder({ owner }: { owner: string }) {
  const { t } = useLanguage();
  const { last, ready } = useBackupHistory(owner);
  if (!ready || (last && Date.now() - Date.parse(last) < 30 * 86400_000))
    return null;
  return (
    <aside className="backup-reminder">
      <p>
        {t(
          "Keep a copy of your workspace. Download a backup regularly and store it somewhere safe.",
        )}
      </p>
      <WorkspaceLink href="/backups" className="button secondary">
        {t("Backups")}
      </WorkspaceLink>
    </aside>
  );
}

export function WorkspaceBackups({ owner }: { owner: string }) {
  const { t, errorText, dateLocale } = useLanguage();
  const navigation = useNavigationGuard();
  const { last, record } = useBackupHistory(owner);
  const [acknowledged, setAcknowledged] = useState(false);
  const [savedCurrent, setSavedCurrent] = useState(false);
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [revision, setRevision] = useState("");
  const [backupKey, setBackupKey] = useState("");
  const [backup, setBackup] = useState<WorkspaceBackup | null>(null);
  const [busy, setBusy] = useState<"download" | "restore" | "read" | null>(
    null,
  );
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const operation = useRef(false);
  useUnsavedChanges(
    busy === "restore",
    t("A restore is in progress. Leave this page?"),
  );

  async function downloadEncrypted() {
    if (operation.current) return;
    operation.current = true;
    setBusy("download");
    setError("");
    setNotice("");
    setRevision("");
    setSavedCurrent(false);
    setReplaceConfirmed(false);
    try {
      const result = await encryptedBackup();
      downloadFile(
        JSON.stringify(result.envelope),
        `freiberio-encrypted-backup-${Date.now()}.json`,
      );
      setRevision(result.revision);
      record();
      setNotice(
        "Download started. Check that the file was saved before closing this page.",
      );
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not download your backup. Please try again.",
      );
    } finally {
      operation.current = false;
      setBusy(null);
    }
  }

  async function download() {
    if (operation.current || !acknowledged) return;
    operation.current = true;
    setBusy("download");
    setError("");
    setNotice("");
    setRevision("");
    setSavedCurrent(false);
    setReplaceConfirmed(false);
    try {
      const response = await workspaceRequest("/api/backups", {
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const text = JSON.stringify(result.backup, null, 2);
      // Check the exact file we are about to offer, including its byte size.
      const snapshot = readWorkspaceBackup(text);
      const url = URL.createObjectURL(
        new Blob([text], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `freiberio-backup-${snapshot.exportedAt.replace(/[:.]/g, "-")}.json`;
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      setRevision(result.revision);
      record();
      setNotice(
        "Download started. Check that the file was saved before closing this page.",
      );
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not download your backup. Please try again.",
      );
    } finally {
      operation.current = false;
      setBusy(null);
    }
  }

  async function selectFile(file?: File) {
    if (operation.current) return;
    setBackup(null);
    setReplaceConfirmed(false);
    setError("");
    setNotice("");
    if (!file) return;
    operation.current = true;
    setBusy("read");
    try {
      if (file.size > MAX_VAULT_BYTES)
        throw new Error("This backup exceeds the 64 MB size limit.");
      const text = await file.text();
      const value = JSON.parse(text);
      setBackup(
        value.format === "freiberio-encrypted-workspace"
          ? await readEncryptedBackup(
              value,
              backupKey.trim() ? await importRecoveryKey(backupKey) : undefined,
            )
          : readWorkspaceBackup(text),
      );
      setBackupKey("");
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not read the backup file.",
      );
    } finally {
      operation.current = false;
      setBusy(null);
    }
  }

  async function restore() {
    if (
      operation.current ||
      !backup ||
      !revision ||
      !savedCurrent ||
      !replaceConfirmed
    )
      return;
    operation.current = true;
    setBusy("restore");
    setError("");
    setNotice("");
    let failure =
      "Could not confirm the restore. Reload the workspace to check before trying again.";
    try {
      const response = await workspaceRequest("/api/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backup, revision }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          setRevision("");
          setSavedCurrent(false);
        }
        if (typeof result.error === "string") failure = result.error;
        throw new Error(failure);
      }
      try {
        localStorage.setItem("freiberio-refresh", String(Date.now()));
      } catch {}
      navigation.clear();
      window.location.assign("/");
    } catch {
      setReplaceConfirmed(false);
      setError(failure);
    } finally {
      operation.current = false;
      setBusy(null);
    }
  }

  const counts = backup && backupCounts(backup);
  return (
    <div className="workspace-backups">
      <section className="profile-card">
        <h2>{t("Download a backup")}</h2>
        <p>
          {t(
            "Includes your saved clients, projects, time entries, business profile and invoice drafts, including archived records. Unsaved changes and account credentials are not included.",
          )}
        </p>
        <p>
          {t(
            "Encrypted backups need the recovery key used when they were created. Keep the key separately. Unencrypted backups can recover data after losing every key.",
          )}
        </p>
        <button
          type="button"
          className="button primary"
          disabled={!!busy}
          onClick={() => void downloadEncrypted()}
        >
          <Download size={17} aria-hidden="true" />
          {t("Download encrypted backup")}
        </button>
        <div className="backup-warning">
          <strong>{t("This backup is not encrypted.")}</strong>
          <p>
            {t(
              "Anyone with this file can read your personal, client, bank and billing details. Keep it somewhere private. Do not attach it to a public issue or share it with others.",
            )}
          </p>
        </div>
        <label className="backup-check">
          <input
            type="checkbox"
            checked={acknowledged}
            disabled={!!busy}
            onChange={(e) => setAcknowledged(e.target.checked)}
          />
          <span>
            {t(
              "I understand that anyone with this file can read its contents.",
            )}
          </span>
        </label>
        <button
          type="button"
          className="button primary"
          disabled={!acknowledged || !!busy}
          onClick={() => void download()}
        >
          <Download size={17} aria-hidden="true" />
          {t(
            busy === "download"
              ? "Preparing backup…"
              : "Download unencrypted backup",
          )}
        </button>
        <p className="field-note">
          {last
            ? t("Last download started in this browser: {date}", {
                date: new Date(last).toLocaleString(dateLocale),
              })
            : t("No backup has been downloaded in this browser yet.")}
        </p>
        <p className="field-note">
          {t(
            "We remind you on Home after 30 days. A download record does not confirm that the file was saved. Keep more than one copy and check your backups.",
          )}
        </p>
      </section>
      <section className="profile-card">
        <h2>{t("Restore a backup")}</h2>
        <p>
          {t(
            "Restoring replaces all saved business data in this workspace. Only records in the selected backup will be recovered. Your sign-in details stay the same.",
          )}
        </p>
        <p>
          {t(
            "Files are decrypted and validated in this browser. Restored data is encrypted with your current workspace key before upload.",
          )}
        </p>
        <label>
          {t("Backup recovery key (only if different from this workspace)")}
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={backupKey}
            disabled={!!busy}
            onChange={(e) => setBackupKey(e.target.value)}
          />
        </label>
        <label>
          <span>{t("Choose a Freiberio backup file")}</span>
          <input
            type="file"
            accept=".json,application/json"
            disabled={!!busy}
            onChange={(e) => void selectFile(e.target.files?.[0])}
          />
        </label>
        {backup && counts && (
          <div className="backup-preview">
            <h3>{t("Backup preview")}</h3>
            <p>
              {t("Exported on {date}", {
                date: new Date(backup.exportedAt).toLocaleString(dateLocale),
              })}
            </p>
            <dl>
              <div>
                <dt>{t("Clients")}</dt>
                <dd>{counts.clients}</dd>
              </div>
              <div>
                <dt>{t("Projects")}</dt>
                <dd>{counts.projects}</dd>
              </div>
              <div>
                <dt>{t("Time entries")}</dt>
                <dd>{counts.entries}</dd>
              </div>
              <div>
                <dt>{t("Invoice drafts")}</dt>
                <dd>{counts.invoices}</dd>
              </div>
              <div>
                <dt>{t("Business profile")}</dt>
                <dd>
                  {t(backup.businessProfile ? "Included" : "Not included")}
                </dd>
              </div>
            </dl>
            {backup.entries.some((entry) => entry.endedAt === null) && (
              <p className="backup-warning">
                {t(
                  "This backup contains a running timer. It will continue from its saved start time. Review it after restoring.",
                )}
              </p>
            )}
          </div>
        )}
        <p className="field-note">
          {t(
            "First download a fresh backup above and check that it was saved. This gives you a copy of the workspace you are about to replace.",
          )}
        </p>
        <label className="backup-check">
          <input
            type="checkbox"
            checked={savedCurrent}
            disabled={!revision || !!busy}
            onChange={(e) => setSavedCurrent(e.target.checked)}
          />
          <span>
            {t("I have saved the fresh backup of my current workspace.")}
          </span>
        </label>
        <label className="backup-check">
          <input
            type="checkbox"
            checked={replaceConfirmed}
            disabled={!backup || !!busy}
            onChange={(e) => setReplaceConfirmed(e.target.checked)}
          />
          <span>
            {t("Replace all current business data with the selected backup.")}
          </span>
        </label>
        <button
          type="button"
          className="button danger"
          disabled={
            !backup || !revision || !savedCurrent || !replaceConfirmed || !!busy
          }
          onClick={() => void restore()}
        >
          <Upload size={17} aria-hidden="true" />
          {t(
            busy === "restore"
              ? "Restoring backup…"
              : "Restore and replace workspace",
          )}
        </button>
      </section>
      {notice && (
        <p role="status" className="backup-notice">
          {errorText(notice)}
        </p>
      )}
      {error && (
        <p role="alert" className="error-message">
          {errorText(error)}
        </p>
      )}
    </div>
  );
}
