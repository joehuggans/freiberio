/**
 * @file Coordinate the shared transaction, expense and tax drawers. Preserve the
 * selected task and return focus while records are edited or advanced in a batch.
 */

"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Ellipsis, Undo2, X } from "lucide-react";
import {
  bankBalances,
  undoConflict,
  draftOf,
  type BankUndo,
  type BankSaveResult,
  type Draft,
  type Finance,
} from "@/lib/ledger";
import type { BankRequest } from "@/lib/vault/bank-commands";
import type { TaxSource } from "@/lib/accounting";
import type { Message } from "@/lib/i18n";
import type { BankWorkflow } from "@/lib/bank-workflow";
import { Classification } from "./bank-tax";
import { ExpenseEditor, type ExpenseSection } from "./expenses/expense-editor";
import { Dialog, DiscardChanges } from "./dialog";
import { useFinance } from "./finance-controls";
import { useLanguage } from "./language-provider";

type Target = {
  id: string;
  visit?: number;
  workflow: BankWorkflow;
  after?: number;
  continuing?: boolean;
};
type Batch = { ids: string[]; index: number; after?: number };

/**
 * Keep the queue independent of changes to the visible, filtered page. All navigation
 * between records stays local to the unlocked browser.
 */
export function useFinanceDialogs(
  data: Finance,
  refresh: () => Promise<void>,
  onClose?: (saved: boolean, result?: BankSaveResult) => void,
) {
  const { t, errorText, formatRate, formatCurrency } = useLanguage();

  const [draft, setDraft] = useState<{
    data: Finance;
    draft: Draft;
    section?: ExpenseSection;
  }>();
  const [bank, setBank] = useState<Target>();
  const [batch, setBatch] = useState<Batch>();
  const [last, remember] = useState<{
    undo: BankUndo;
    notice?: Message;
    index?: number;
  }>();
  const actions = useFinance(refresh, (saved) => {
    onClose?.(!!saved, saved);
    setDraft(undefined);
    if (!saved) {
      setBatch(undefined);
      setBank(undefined);
      return;
    }
    remember(
      saved.undo
        ? { undo: saved.undo, notice: saved.notice, index: batch?.index }
        : undefined,
    );
    if (batch) {
      if (saved.undone && last?.index !== undefined) {
        go(batch.ids, last.index, saved.revision);
      } else if (
        bank &&
        (saved.releasedBank === bank.id ||
          (saved.continueBank === bank.id &&
            data.rows.some((r) => r.id === bank.id && r.amountMinor < 0)))
      ) {
        setBank({
          id: bank.id,
          workflow: { mode: "choose" },
          continuing: true,
          after: saved.revision,
        });
      } else go(batch.ids, batch.index + 1, saved.revision);
      return;
    }
    setBank(
      saved.continueBank
        ? {
            id: saved.continueBank,
            workflow: { mode: "choose" },
            after: saved.revision,
            continuing: true,
          }
        : undefined,
    );
  });
  function go(ids: string[], index = 0, after?: number) {
    actions.clearError();
    setBatch({ ids, index, after });
    setBank(
      index < ids.length
        ? { id: ids[index], workflow: { mode: "batch" }, after }
        : undefined,
    );
  }
  // Keep the original trigger across successive drafts and batch steps.
  const origin = useRef<HTMLElement[]>([]);
  function rememberOrigin() {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || el.closest("dialog")) return;
    const selector = ".bank-row,.expense-row,.tax-review-row";
    const row = el.closest(selector);
    const siblings = row ? Array.from(document.querySelectorAll(selector)) : [];
    const index = row ? siblings.indexOf(row) : -1;
    const next = [
      ...siblings.slice(index + 1),
      ...siblings.slice(0, index).reverse(),
    ];
    origin.current = [
      el,
      ...next.flatMap((r) => {
        const control =
          r instanceof HTMLButtonElement
            ? r
            : r.querySelector<HTMLElement>(
                ".bank-party,.expense-primary .expense-link",
              );
        return control ? [control] : [];
      }),
    ];
  }

  /**
   * Open a row by ID and workflow so the drawer can resolve the current record after
   * a refresh.
   */
  function openBank(id: string, workflow: BankWorkflow = { mode: "choose" }) {
    rememberOrigin();
    actions.clearError();
    setBank({ id, workflow, visit: (bank?.visit ?? 0) + 1 });
  }

  /**
   * Route a tax review source to its underlying record so changes use the same
   * editors as Bank and Expenses.
   */
  function open(source: TaxSource) {
    rememberOrigin();
    actions.clearError();
    if (source.kind === "expense") {
      const e = data.ledger.expenses.find((e) => e.id === source.id);
      if (e) setDraft({ data, draft: draftOf(data.ledger, e) });
    } else {
      const personal = data.ledger.classifications.find(
        (c) => c.bankId === source.id && c.kind === "personal",
      );
      openBank(
        source.id,
        personal && !personal.confirmed
          ? { mode: "direct" }
          : { mode: "choose" },
      );
    }
  }
  const row =
    bank && data.ledger.revision >= (bank.after ?? 0)
      ? data.rows.find((r) => r.id === bank.id)
      : undefined;
  const stale =
    last &&
    (data.ledger.revision > last.undo.revision ||
      actions.error === undoConflict);
  const undo = () => {
    if (last) actions.guard(() => void actions.save(last.undo));
  };
  const feedback =
    last && data.ledger.revision >= last.undo.revision ? (
      <div className="finance-feedback" role="status">
        <span>
          {stale ? t(undoConflict) : t(last.notice ?? "Changes saved.")}
        </span>
        {!stale && (
          <button
            type="button"
            className="expense-link"
            disabled={actions.busy}
            onClick={undo}
          >
            {t("Undo")}
          </button>
        )}
        <button
          type="button"
          aria-label={t("Dismiss")}
          className="icon-button"
          onClick={() => remember(undefined)}
        >
          <X size={16} aria-hidden />
        </button>
        {!stale && !bank && actions.error && (
          <span role="alert">{errorText(actions.error)}</span>
        )}
      </div>
    ) : null;
  const skip = batch
    ? () => {
        actions.dismiss(() => go(batch.ids, batch.index + 1));
      }
    : undefined;
  const toolbar =
    batch && bank ? (
      <div className="bank-batch">
        <div className="batch-position">
          <strong role="status">
            {t("Transaction {current} of {total}", {
              current: batch.index + 1,
              total: batch.ids.length,
            })}
          </strong>
          {row && <span>{formatRate(row.amountMinor, row.currencyCode)}</span>}
        </div>
        <div className="finance-actions">
          <button
            type="button"
            className="bank-menu expense-link"
            aria-label={t("More actions")}
            title={t("More actions")}
            disabled={actions.busy}
            onClick={() => {
              actions.dismiss(() => openBank(bank.id));
            }}
          >
            <Ellipsis size={18} aria-hidden />
            <span>{t("More actions")}</span>
          </button>
          {last && !stale && (
            <button
              type="button"
              className="bank-menu expense-link"
              aria-label={t("Undo")}
              title={t(last.notice ?? "Undo")}
              disabled={actions.busy}
              onClick={undo}
            >
              <Undo2 size={17} aria-hidden />
              <span>{t("Undo")}</span>
            </button>
          )}
          <button
            type="button"
            className="button small secondary"
            disabled={actions.busy}
            onClick={skip}
          >
            {t("Skip for now")}
          </button>
          <button
            type="button"
            className="button small secondary"
            disabled={actions.busy}
            onClick={actions.close}
          >
            {t("Exit")}
          </button>
        </div>
        {stale && feedback}
      </div>
    ) : bank?.continuing ? (
      feedback
    ) : null;
  let dialog = draft ? (
    <ExpenseEditor
      data={draft.data}
      initial={draft.draft}
      actions={actions}
      section={draft.section}
    />
  ) : row && bank ? (
    <Classification
      key={[row.id, bank.workflow.mode, bank.after, bank.visit].join("-")}
      data={data}
      row={row}
      actions={{ ...actions, toolbar, skip }}
      workflow={bank.workflow}
      continuing={bank.continuing}
    />
  ) : null;
  if (batch && bank && !row && !actions.busy) {
    dialog = (
      <Dialog title={t("Save and next")} onClose={actions.close}>
        {toolbar}
        <p role="alert">
          {t("This transaction changed. Reopen it and try again.")}
        </p>
      </Dialog>
    );
  }
  if (
    batch &&
    batch.index === batch.ids.length &&
    data.ledger.revision >= (batch.after ?? 0)
  ) {
    const balances = bankBalances(data.ledger);
    const amounts = new Map(
      data.rows.map((r) => [r.id, Math.abs(r.amountMinor)]),
    );
    const unfinished = batch.ids.filter(
      (id) => (balances.get(id) ?? 0) < (amounts.get(id) ?? 0),
    );
    const partial = unfinished.filter((id) => balances.get(id)).length;
    dialog = (
      <Dialog title={t("Batch complete")} onClose={actions.close}>
        <div className="finance-stack">
          <div className="finance-total">
            <span>{t("Fully matched")}</span>
            <strong>{batch.ids.length - unfinished.length}</strong>
          </div>
          <div className="finance-total">
            <span>{t("Skipped")}</span>
            <strong>{unfinished.length - partial}</strong>
          </div>
          <div className="finance-total">
            <span>{t("Partially allocated")}</span>
            <strong>{partial}</strong>
          </div>
          <small>{t("Tax review is separate from matching.")}</small>
          {feedback}
          <div className="modal-footer batch-finish">
            <button className="button secondary" onClick={actions.close}>
              {t("Exit")}
            </button>
            {!!unfinished.length && (
              <button
                className="button primary"
                onClick={() => {
                  remember(undefined);
                  go(unfinished);
                }}
              >
                {t("Resume unfinished")}
              </button>
            )}
          </div>
        </div>
      </Dialog>
    );
  }
  const visible = !!dialog;
  useLayoutEffect(() => {
    if (visible || actions.busy || !origin.current.length) return;
    const [trigger, ...alternatives] = origin.current;
    origin.current = [];
    const usable = (el: HTMLElement) =>
      el.isConnected &&
      !!el.getClientRects().length &&
      !el.matches(":disabled");
    const fallback =
      alternatives.find(usable) ??
      document.querySelector<HTMLElement>(
        "main input[type=search],main button:not(:disabled)",
      );
    if (usable(trigger)) trigger.focus({ preventScroll: true });
    else fallback?.focus();
  }, [visible, actions.busy]);
  return {
    open,
    openBank,
    edit: (value: {
      data: Finance;
      draft: Draft;
      section?: ExpenseSection;
    }) => {
      rememberOrigin();
      actions.clearError();
      setDraft(value);
    },
    startBatch: (ids: string[]) => {
      rememberOrigin();
      remember(undefined);
      go(ids);
    },
    dialog: (dialog || actions.discard) && (
      <>
        {dialog}
        {actions.discard && (
          <DiscardChanges {...actions.discard}>
            {row && row.amountMinor > 0 && bank?.workflow.mode !== "direct" && (
              <p>
                {t(
                  "If you discard these changes, {amount} will remain available.",
                  {
                    amount: formatCurrency(
                      row.amountMinor -
                        (bankBalances(data.ledger).get(row.id) ?? 0),
                      row.currencyCode,
                    ),
                  },
                )}
              </p>
            )}
          </DiscardChanges>
        )}
      </>
    ),
    actions: {
      ...actions,
      save: (request: BankRequest, files?: File[]) => {
        rememberOrigin();
        return actions.save(request, files);
      },
    },
    feedback: dialog
      ? null
      : (feedback ??
        (actions.error ? (
          <p role="alert" className="error-message">
            {errorText(actions.error)}
          </p>
        ) : null)),
  };
}
