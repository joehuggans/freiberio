/**
 * @file Keep expense originals in the open editor until submission. The
 * vault stages the selected bytes separately from the bank command.
 */

"use client";

import { useState } from "react";
import { Paperclip } from "lucide-react";
import type { BankTransaction } from "@/lib/bank";
import { evidence, type Expense, type Receipt } from "@/lib/ledger";
import type { expenseReview } from "@/lib/expense-review";
import { inspect } from "@/lib/vault/receipts";
import { ReceiptFile } from "./receipt-file";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";

type Patch = (update: Partial<Expense>) => void;

/** Stay mounted with the draft during deletion prompts and other view changes. */
export function useExpenseFiles(e: Expense, stored: Receipt[], busy: boolean) {
  const [files, queue] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [dragging, setDragging] = useState(false);

  /**
   * Inspect originals locally and deduplicate by digest against stored and queued
   * files. Keep new bytes in the editor until the expense is saved.
   */
  async function choose(list: File[], patch: Patch) {
    if (checking || busy || !list.length) return;
    setChecking(true);
    setError("");
    try {
      const seen = new Set<string>();
      const docs = new Set(e.documents);
      const selected: File[] = [];
      for (const file of [...files, ...list]) {
        if (file.size > 10485760)
          throw new Error("Use a PDF, JPEG, PNG or XML file up to 10 MB.");
        const info = await inspect(
          file.name,
          new Uint8Array(await file.arrayBuffer()),
        );
        const existing = stored.find((doc) => doc.digest === info.digest);
        if (existing) docs.add(existing.id);
        else if (!seen.has(info.digest)) selected.push(file);
        seen.add(info.digest);
      }
      // Include the per-file authentication tag when estimating encrypted storage, as
      // the object quota applies to ciphertext bytes.
      if (
        docs.size + selected.length > 100 ||
        stored.length + selected.length > 1000 ||
        [...stored, ...selected].reduce((sum, f) => sum + f.size + 16, 0) >
          100 * 1024 * 1024
      )
        throw new Error(
          "Too many supporting documents or too little private file space.",
        );
      patch({ documents: [...docs] });
      queue(selected);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid request.");
    } finally {
      setChecking(false);
    }
  }

  return { files, queue, error, checking, dragging, setDragging, choose };
}

export function ExpenseEvidence({
  expense: e,
  stored,
  originals,
  statement,
  feeValue,
  review,
  formId,
  patch,
}: {
  expense: Expense;
  stored: Receipt[];
  originals: ReturnType<typeof useExpenseFiles>;
  statement?: BankTransaction;
  feeValue?: number;
  review: ReturnType<typeof expenseReview>;
  formId: string;
  patch: Patch;
}) {
  const { t, formatDay, formatRate } = useLanguage();
  const { files, queue, dragging, setDragging } = originals;
  const { statementChoice, optional } = review;
  const choose = (list: File[]) => originals.choose(list, patch);
  const uploadLabel = optional
    ? "Add invoice or receipt (optional)"
    : "Add invoice or receipt";

  return (
    <section className="finance-stack purchase-proof">
      {statement && (
        <div className="finance-info fee-statement">
          <strong>
            {t("Linked bank statement")} · {statement.account}
          </strong>
          <span>
            {formatDay(statement.date)} ·{" "}
            {statement.externalId || statement.description}
          </span>
          <small>
            {t(
              "Keep the original statement showing this fee. No separate upload is needed.",
            )}
          </small>
        </div>
      )}
      {statementChoice && (
        <div className="review-check">
          <label className="inline-check">
            <input
              type="checkbox"
              className="fee-statement-choice"
              checked={!!e.feeStatementKept}
              aria-describedby={formId + "-statement"}
              onChange={(ev) =>
                patch({
                  feeStatementKept: ev.target.checked ? true : undefined,
                })
              }
            />
            {t("I’ve kept a statement showing this fee")}
          </label>
          <small id={formId + "-statement"}>
            {t(
              "It must show the fee amount and currency. You can also upload evidence below.",
            )}
          </small>
        </div>
      )}
      {e.documents.map((id) => (
        <ReceiptFile
          key={id}
          file={stored.find((x) => x.id === id)!}
          remove={() =>
            patch({
              documents: e.documents.filter((ref) => ref !== id),
            })
          }
        />
      ))}
      {files.map((f, index) => (
        <ReceiptFile
          key={f.name + f.lastModified + index}
          file={f}
          remove={() => queue(files.filter((x) => x !== f))}
        />
      ))}
      <div className="proof-actions">
        <div className="upload-with-help">
          <label>
            <span
              className={
                "button secondary expense-upload" +
                (dragging ? " dragging" : "")
              }
              onDragOver={(ev) => {
                ev.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(ev) => {
                ev.preventDefault();
                setDragging(false);
                void choose(Array.from(ev.dataTransfer.files));
              }}
            >
              <Paperclip size={16} aria-hidden />
              {t(uploadLabel)}
              <input
                type="file"
                aria-label={t(uploadLabel)}
                multiple
                accept=".pdf,.jpg,.jpeg,.png,.xml"
                onChange={(ev) => {
                  void choose(Array.from(ev.target.files ?? []));
                  ev.target.value = "";
                }}
              />
            </span>
          </label>
          <TermHelp term="receipt" />
        </div>
        <details className="receipt-options">
          <summary>
            {t("Receipt options")}
            {e.external ? " · " + t(evidence(e, statement)) : ""}
            {e.reference && " · " + e.reference}
          </summary>
          <div className="finance-stack">
            <small>{t("PDF, JPEG, PNG or XML · 10 MB each.")}</small>
            <label>
              {t("Document reference")}
              <input
                maxLength={250}
                required={e.external}
                value={e.reference}
                onChange={(ev) => patch({ reference: ev.target.value })}
              />
            </label>
            <label className="inline-check">
              <input
                type="checkbox"
                checked={e.external}
                onChange={(ev) => patch({ external: ev.target.checked })}
              />
              {t("I keep the evidence elsewhere under this reference.")}
            </label>
          </div>
        </details>
      </div>
      {feeValue !== undefined && (
        <div className="finance-info">
          {t("Conversion fee in EUR")} · {formatRate(feeValue, "EUR")}
          <small>
            {t(
              "Freiberio subtracts the bank credit from the amount before fees. Check the original GBP fee and its VAT treatment on your conversion statement.",
            )}
          </small>
        </div>
      )}
    </section>
  );
}
