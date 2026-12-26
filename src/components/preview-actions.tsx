/**
 * @file Shared footer for saving a financial record with or without a tax decision.
 * Keep keyboard submission separate from explicit confirmation.
 */

"use client";

import { useState, type KeyboardEvent } from "react";
import { Dialog } from "./dialog";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";
import type { Actions } from "./finance-controls";

/**
 * The first submitter always saves without granting a new tax confirmation.
 * Ctrl/⌘+Enter has the same meaning even when focus is on the confirm button.
 */
export function saveWithoutConfirming(event: KeyboardEvent<HTMLDialogElement>) {
  if (
    (event.target as Element).closest("dialog") !== event.currentTarget ||
    event.key !== "Enter" ||
    !(event.ctrlKey || event.metaKey) ||
    event.nativeEvent.isComposing
  )
    return;
  event.preventDefault();
  const review =
    event.currentTarget.querySelector<HTMLButtonElement>(".save-review");
  if (review && !review.disabled) review.form?.requestSubmit(review);
}

/**
 * Present available actions for the current review state. Preserve a save path for
 * records that still need tax checks.
 */
export function PreviewActions({
  actions,
  form,
  disabled,
  eligible,
  confirmed,
  unchanged,
  confirmLabel,
  advancesBatch = false,
  explanation,
  warning,
  cancel,
  reopen,
}: {
  actions: Actions;
  form: string;
  disabled: boolean;
  eligible: boolean;
  confirmed: boolean;
  unchanged: boolean;
  confirmLabel?: string;
  advancesBatch?: boolean;
  explanation?: string;
  warning?: string;
  cancel?: string;
  reopen: {
    id: string;
    kind: "expense" | "bank" | "sale";
    revision: number;
    effect: string;
  };
}) {
  const { t } = useLanguage();
  const [ask, setAsk] = useState(false);
  if (confirmed && unchanged && !disabled)
    return (
      <>
        <strong className="preview-status">{t("Confirmed")}</strong>
        <button
          className="expense-link reopen-review"
          type="button"
          onClick={() => setAsk(true)}
        >
          {t("Reopen for review")}
        </button>
        <button
          className="button primary"
          type="button"
          onClick={actions.close}
        >
          {t("Done")}
        </button>
        {ask && (
          <Dialog title={t("Reopen for review?")} onClose={() => setAsk(false)}>
            <p>{reopen.effect}</p>
            <div className="modal-footer">
              <button
                type="button"
                className="button secondary"
                data-initial-focus
                onClick={() => setAsk(false)}
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                className="button danger"
                onClick={() => {
                  setAsk(false);
                  void actions.save({
                    action: "reopen",
                    id: reopen.id,
                    kind: reopen.kind,
                    revision: reopen.revision,
                  });
                }}
              >
                {t("Reopen for review")}
              </button>
            </div>
          </Dialog>
        )}
      </>
    );
  const canConfirm = eligible && !confirmed;
  const showGuide = canConfirm && !disabled && !advancesBatch && !confirmLabel;
  return (
    <>
      {(warning || explanation) && (
        <small
          className={"preview-note" + (warning ? " posting-warning" : "")}
          role="status"
        >
          {warning || explanation}
        </small>
      )}
      {showGuide && (
        <small className="preview-note review-guide">
          <span>
            <strong>{t("Save for later")}</strong> —{" "}
            <span id={form + "-later"}>
              {t("Save the classification and review it later under Taxes → Tax review.")}
            </span>
          </span>
          <span>
            <strong>{t("Complete tax review")}</strong><TermHelp term="review" /> —{" "}
            <span id={form + "-complete"}>
              {t("Save the classification and include eligible amounts in your tax calculations.")}
            </span>
          </span>
        </small>
      )}
      {cancel && (
        <button
          className="button secondary"
          type="button"
          onClick={actions.close}
        >
          {cancel}
        </button>
      )}
      <button
        form={form}
        type="submit"
        disabled={disabled}
        value={confirmed ? "keep" : "review"}
        className={
          "button save-review " + (canConfirm ? "secondary" : "primary")
        }
        title={t("Ctrl+Enter or ⌘+Enter")}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        aria-describedby={showGuide ? form + "-later" : undefined}
      >
        {t(
          advancesBatch
            ? "Save and next"
            : confirmed
              ? "Save changes"
              : canConfirm
                ? "Save for later"
                : "Save for review",
        )}
      </button>
      {canConfirm && (
        <button
          type="submit"
          form={form}
          disabled={disabled}
          className="button primary"
          value="confirm"
          aria-describedby={showGuide ? form + "-complete" : undefined}
        >
          {confirmLabel ?? t("Complete tax review")}
        </button>
      )}
    </>
  );
}
