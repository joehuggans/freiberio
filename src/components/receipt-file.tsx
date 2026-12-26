/**
 * @file Local attachment controls for an uploaded receipt or a newly selected file.
 * See src/lib/vault/receipts.ts and docs/encryption.md.
 */

"use client";

import { useEffect, useState } from "react";
import type { Receipt } from "@/lib/ledger";
import { downloadReceipt, readReceipt } from "@/lib/vault/client";
import { useLanguage } from "./language-provider";

/**
 * Load the original on demand. Restrict inline previews to images and revoke
 * temporary URLs when the preview is no longer needed.
 */
export function ReceiptFile({
  file,
  remove,
  invoice = false,
}: {
  invoice?: boolean;
  file: Receipt | File;
  remove?: () => void;
}) {
  const { t, dateLocale } = useLanguage();
  const stored = "objectId" in file;
  const name = stored ? file.filename : file.name;
  const type = stored ? file.type : name.split(".").at(-1)?.toLowerCase();
  const [show, setShow] = useState(false);
  const [error, setError] = useState(false);
  const [content, setContent] = useState("");
  const size = new Intl.NumberFormat(dateLocale, {
    style: "unit",
    unit: "kilobyte",
    maximumFractionDigits: 2,
  }).format(file.size / 1000);
  // No embedded PDF viewer or XML markup. Only images receive a local blob
  // URL. Release it when the preview closes or the workspace locks.
  useEffect(() => {
    if (!show || type === "pdf") return;
    let active = true;
    let url = "";
    async function preview() {
      const bytes = stored
        ? await readReceipt(file)
        : new Uint8Array(await file.arrayBuffer());
      if (!active) return;
      if (type === "xml") {
        setContent(new TextDecoder().decode(bytes.subarray(0, 32000)));
      } else {
        url = URL.createObjectURL(
          new Blob([bytes], {
            type: type === "png" ? "image/png" : "image/jpeg",
          }),
        );
        setContent(url);
      }
    }
    void preview().catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, show, stored, type]);
  return (
    <details className="receipt-file">
      <summary>
        {name} · {t(stored ? (invoice ? "Invoice uploaded" : "Receipt uploaded") : "Ready to upload on save")}
      </summary>
      <div className="finance-info">
        <span>
          {size}
          {stored && " · " + t("This download is unencrypted.")}
        </span>
        {stored && remove && (
          <small>
            {t("Unlinking keeps the encrypted original in your backups.")}
          </small>
        )}
        <div className="finance-actions">
          {type !== "pdf" && (
            <button
              className="button small secondary"
              type="button"
              aria-expanded={show}
              onClick={() => {
                setShow(!show);
                setError(false);
                setContent("");
              }}
            >
              {t(show ? "Hide preview" : "Local preview")}
            </button>
          )}
          {stored && (
            <button
              className="button small secondary"
              type="button"
              onClick={() => downloadReceipt(file).catch(() => setError(true))}
            >
              {t("Download")}
            </button>
          )}
          {remove && (
            <button
              className="button small secondary"
              type="button"
              onClick={remove}
            >
              {t(stored ? "Unlink" : "Remove")}
            </button>
          )}
        </div>
        {error && (
          <span role="alert">
            {t("The backup or attachment is missing or damaged.")}
          </span>
        )}
        {show &&
          content &&
          (type === "xml" ? (
            <pre className="receipt-preview">
              {content}
              {file.size > 32000 ? "…" : ""}
            </pre>
          ) : (
            <img
              className="receipt-preview"
              src={content}
              alt={name}
              onError={() => setError(true)}
            />
          ))}
      </div>
    </details>
  );
}
