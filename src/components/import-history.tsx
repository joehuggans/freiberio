/**
 * @file Inspect saved batches and request undo through vault/bank-imports.ts. This
 * history survives a reload, unlike the last-command Undo token.
 */

"use client";

import { useState } from "react";
import type { Finance } from "@/lib/ledger";
import { previewUndo } from "@/lib/import-history";
import { ImportSummary } from "./import-summary";
import { Dialog } from "./dialog";
import { useLanguage } from "./language-provider";
import type { BankActions } from "./bank";

/**
 * Preview the remaining rows of the selected batch and any links that block removal.
 * Retain the selection revision so a refresh cannot silently widen the undo.
 */
export default function ImportHistory({
  actions,
  data,
}: {
  actions: BankActions;
  data: Finance;
}) {
  const { t, dateLocale, formatDay, formatRate, errorText } = useLanguage();
  const [selection, select] = useState<{ id: string; revision: number }>();
  const [page, setPage] = useState(0);
  const batches = data.ledger.imports ?? [];
  const accounts = new Map(data.accounts?.map((a) => [a.id, a.name]));
  const current = batches.find((b) => b.id === selection?.id);
  const preview = current && previewUndo(current, data.rows, data.ledger);
  const stale = selection && selection.revision !== data.ledger.revision;
  const count = preview ? preview.rows.length : batches.length;
  const size = preview ? 25 : 10;
  const offset = page * size;
  const back = () => {
    select(undefined);
    setPage(0);
  };
  return (
    <Dialog
      wide
      title={t(current ? "Undo this import" : "Import history")}
      onClose={actions.close}
    >
      <div
        className="import-body bank-form finance-stack"
        key={page + ":" + selection?.id}
      >
        {!batches.length && <p>{t("New CSV imports will appear here.")}</p>}
        {(current
          ? [current]
          : batches
              .slice()
              .reverse()
              .slice(offset, offset + size)
        ).map((batch) => (
          <section className="finance-stack" key={batch.id}>
            <div className="import-item">
              <div>
                <strong>{batch.filename}</strong>
                <p>{new Date(batch.at).toLocaleString(dateLocale)}</p>
              </div>
              {batch.undoneAt ? (
                <span>{t("Import undone")}</span>
              ) : (
                !current && (
                  <button
                    className="button small secondary"
                    onClick={() => {
                      setPage(0);
                      select({ id: batch.id, revision: data.ledger.revision });
                    }}
                  >
                    {t("Undo this import")}
                  </button>
                )
              )}
            </div>
            <ImportSummary
              summary={batch}
              account={
                accounts.get(batch.accountId) +
                " · " +
                batch.accountId.slice(0, 8)
              }
              added={batch.rowIds.length}
              skipped={batch.skipped}
              disputed={batch.disputed}
              excluded={batch.excluded}
            />
          </section>
        ))}
        {preview && current && (
          <>
            <p>
              {t(
                "Only the entries listed below will be removed. Duplicates and other imports stay unchanged.",
              )}
            </p>
            {current.rowIds.length > preview.rows.length && (
              <p>
                {t("Already removed · {count}", {
                  count: current.rowIds.length - preview.rows.length,
                })}
              </p>
            )}
            {preview.blocked && (
              <p className="error-message" role="alert">
                {t("Remove links and classifications first.")}
              </p>
            )}
            <div className="bank-preview">
              {preview.rows.slice(offset, offset + size).map((r) => (
                <div key={r.id}>
                  <time>{formatDay(r.date)}</time>
                  <span>
                    {r.description}
                    {r.externalId && <small>{r.externalId}</small>}
                    {preview.matches.has(r.id) && (
                      <strong className="error-message">
                        {t("Matched payment")}
                      </strong>
                    )}
                    {preview.classified.has(r.id) && (
                      <strong className="error-message">
                        {t("Classified transaction")}
                      </strong>
                    )}
                  </span>
                  <strong>{formatRate(r.amountMinor, r.currencyCode)}</strong>
                </div>
              ))}
            </div>
          </>
        )}
        {count > size && (
          <div className="pagination">
            <button
              className="button small secondary"
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              {t("Previous")}
            </button>
            {page + 1} / {Math.ceil(count / size)}
            <button
              className="button small secondary"
              disabled={offset + size >= count}
              onClick={() => setPage(page + 1)}
            >
              {t("Next")}
            </button>
          </div>
        )}
      </div>
      {actions.error && <p role="alert">{errorText(actions.error)}</p>}
      {stale && (
        <p role="alert">
          {t("This transaction changed. Reopen it and try again.")}
        </p>
      )}
      {selection && (
        <footer className="modal-footer">
          <button
            className="button secondary"
            disabled={actions.busy}
            onClick={back}
          >
            {t("Cancel")}
          </button>
          <button
            className="button danger"
            disabled={
              actions.busy ||
              stale ||
              !preview ||
              preview.blocked ||
              !!current?.undoneAt
            }
            onClick={() =>
              void actions.save({ action: "undoImport", ...selection })
            }
          >
            {t("Confirm undo")}
          </button>
        </footer>
      )}
    </Dialog>
  );
}
