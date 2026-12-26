/**
 * @file Local export and replacement workflow for the complete workspace, including
 * attachments. Plaintext exports leave the vault's protection. See docs/backups.md.
 */

"use client";

import {
  encryptedBackup,
  readBundle,
  downloadFile,
  workspaceRequest,
} from "@/lib/vault/client";

import { useEffect, useRef, useState } from "react";
import { importRecoveryKey } from "@/lib/vault/crypto";
import { bundle, bundleLimit, type Objects } from "@/lib/vault/receipts";
import { Download, Upload, HardDriveDownload } from "lucide-react";
import { TermHelp } from "./term-help";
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

const downloadId = "download-encrypted-backup";
const changed = "freiberio-backup-started";
const day = 86_400_000;

/**
 * Share download start times between views and tabs for this owner. The browser
 * cannot confirm that a file reached disk or remains readable.
 */
function useBackupHistory(owner: string) {
  const { t, dateLocale } = useLanguage();
  const key = `freiberio-backup-download:${owner}`;
  const [history, setHistory] = useState<{
    key: string;
    last: number | null;
    now: number;
    unavailable: boolean;
  }>();
  useEffect(() => {
    let timer: number;
    let writeFailed = false;
    function read() {
      const now = Date.now();
      let last = null;
      let unavailable = writeFailed;
      try {
        const value = localStorage.getItem(key);
        if (value && Number.isFinite(Date.parse(value)))
          last = Date.parse(value);
      } catch {
        unavailable = true;
      }
      setHistory({ key, last, now, unavailable });
      const midnight = new Date(now).setHours(24, 0, 0, 0);
      const nextDay =
        last === null
          ? midnight
          : last + (Math.floor((now - last) / day) + 1) * day;
      window.clearTimeout(timer);
      timer = window.setTimeout(read, Math.min(nextDay, midnight) - now + 10);
    }
    function sync(event: Event) {
      if (event instanceof StorageEvent && event.key && event.key !== key)
        return;
      if (event instanceof CustomEvent && event.detail.key !== key) return;
      writeFailed = event instanceof CustomEvent && event.detail.failed;
      read();
    }
    read();
    window.addEventListener("storage", sync);
    window.addEventListener(changed, sync);
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("storage", sync);
      window.removeEventListener(changed, sync);
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, [key]);
  const current = history?.key === key ? history : null;
  const last = current?.last;
  const days =
    current && last != null
      ? Math.max(0, Math.floor((current.now - last) / day))
      : null;
  const status = !current
    ? ""
    : current.unavailable
      ? t("This browser cannot show the last download date.")
      : last == null
        ? t("No backup download recorded in this browser.")
        : t("Last download started") +
          " · " +
          new Date(last).toLocaleString(dateLocale);
  return {
    today:
      current &&
      last != null &&
      new Date(last).toDateString() === new Date(current.now).toDateString(),
    days,
    status,
    available: !!current && !current.unavailable,
    record() {
      let failed = false;
      try {
        localStorage.setItem(key, new Date().toISOString());
      } catch {
        failed = true;
      }
      window.dispatchEvent(
        new CustomEvent(changed, { detail: { key, failed } }),
      );
    },
  };
}

function focusDownload() {
  const button = document.getElementById(downloadId);
  button?.focus({ preventScroll: true });
  button?.scrollIntoView({ block: "center" });
}

/**
 * Mark a backup due after 30 days or when this browser has no prior download.
 * Unavailable storage leaves the history unknown.
 */
export function BackupReminder({ owner }: { owner: string }) {
  const { t } = useLanguage();
  const { today, days, status, available } = useBackupHistory(owner);
  const due = available && (days === null || days >= 30);
  const age =
    !available || days === null
      ? ""
      : due
        ? t("Last download {days} days ago", { days })
        : today
          ? t("Today")
          : days === 0
            ? t("Yesterday")
            : days === 1
              ? t("1 day ago")
              : t("{days} days ago", { days });
  const label = [t(due ? "Back up your workspace" : "Backups"), age]
    .filter(Boolean)
    .join(" · ");
  return (
    <WorkspaceLink
      href={"/backups#" + downloadId}
      onNavigate={() => {
        if (location.pathname === "/backups")
          requestAnimationFrame(focusDownload);
      }}
      className={"backup-reminder" + (due ? " due" : "")}
      aria-label={[label, status].filter(Boolean).join(". ")}
      title={status}
    >
      <HardDriveDownload size={17} aria-hidden />
      <span>{label}</span>
      <span>{t(due ? "Back up" : "Backups")}</span>
    </WorkspaceLink>
  );
}

/**
 * Keep file selection, download revision and user confirmations separate. A selected
 * backup alone never authorises replacing the live workspace.
 */
export function WorkspaceBackups({ owner }: { owner: string }) {
  const { t, errorText, dateLocale } = useLanguage();
  const navigation = useNavigationGuard();
  const { status, record } = useBackupHistory(owner);
  useEffect(() => {
    if (location.hash === "#" + downloadId) {
      const frame = requestAnimationFrame(focusDownload);
      return () => cancelAnimationFrame(frame);
    }
  }, []);
  const [acknowledged, setAcknowledged] = useState(false);
  const [savedCurrent, setSavedCurrent] = useState(false);
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [revision, setRevision] = useState("");
  const [backupKey, setBackupKey] = useState("");
  const files = useRef<Objects>({});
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

  /**
   * Bundle the encrypted envelope and its objects. Remember which revision the user
   * was offered before allowing a restore.
   */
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
        JSON.stringify(bundle(result.envelope, result.objects)),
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

  /**
   * Create a plaintext bundle in memory and trigger a browser download. The
   * /api/backups argument goes to the local workspace dispatcher.
   */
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
      const text = JSON.stringify(bundle(result.backup, result.objects, true));
      // Recheck the snapshot against the standalone backup limit. Receipt
      // bytes are separate objects in the larger downloadable bundle.
      const snapshot = readWorkspaceBackup(JSON.stringify(result.backup));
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

  /**
   * Discard any previous selection and parse the chosen bundle locally. Keep
   * attachment bytes available for restore only after validation.
   */
  async function selectFile(file?: File) {
    if (operation.current) return;
    files.current = {};
    setBackup(null);
    setReplaceConfirmed(false);
    setError("");
    setNotice("");
    if (!file) return;
    operation.current = true;
    setBusy("read");
    try {
      if (file.size > bundleLimit)
        throw new Error("The backup or attachment is missing or damaged.");
      const result = await readBundle(
        await file.text(),
        backupKey.trim() ? await importRecoveryKey(backupKey) : undefined,
      );
      files.current = result.objects;
      setBackup(result.backup);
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

  /**
   * Replace the workspace against the downloaded revision. A conflict invalidates the
   * prior confirmation. Success signals other tabs and reloads Home.
   */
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
        body: JSON.stringify({ backup, revision, objects: files.current }),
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
            "Encrypted backups need the recovery key used when they were created. Keep the key separately. Unencrypted backups can recover data after losing every key.",
          )}
        </p>
        <button
          type="button"
          className="button primary"
          disabled={!!busy}
          id={downloadId}
          onClick={() => void downloadEncrypted()}
        >
          <Download size={17} aria-hidden="true" />
          {t("Download encrypted backup")}
        </button>
        <p className="field-note">{status}</p>
        <p className="field-note">
          {t(
            "After 30 days we remind you to back up again. Check that the download was saved and keep more than one copy.",
          )}
        </p>
        <details>
          <summary>{t("What’s included")}</summary>
          <p>
            {t(
              "Includes your saved clients, projects, time entries, business profile, invoices, bank transactions, expenses and supporting documents, including archived records. Unsaved changes and account credentials are not included.",
            )}
          </p>
        </details>
      </section>
      <details className="profile-card backup-section">
        <summary>{t("Download unencrypted backup")}</summary>
        <div className="backup-warning">
          <strong>{t("This backup is not encrypted.")}</strong>
          <p>
            {t(
              "Anyone with this file can read your personal, client, bank and billing details and all supporting documents. Keep it somewhere private. Do not attach it to a public issue or share it with others.",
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
      </details>
      <details className="profile-card backup-section">
        <summary>{t("Restore a backup")}</summary>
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
                <dt>{t("Invoices")}</dt>
                <dd>{counts.invoices}</dd>
              </div>
              <div>
                <dt>{t("Bank transactions")}<TermHelp term="transaction" /></dt>
                <dd>{counts.transactions}</dd>
                <dt>{t("Expenses")}<TermHelp term="expense" /></dt>
                <dd>{backup?.ledger?.expenses.length ?? 0}</dd>
                <dt>{t("Supporting documents")}<TermHelp term="receipt" /></dt>
                <dd>{backup?.ledger?.documents.length ?? 0}</dd>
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
      </details>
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
