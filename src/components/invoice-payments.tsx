/**
 * @file Reconcile an invoice from its detail view. Use the same finance dialogs and
 * ledger rules as Bank to avoid a second payment workflow.
 */

import { useState } from "react";
import { invoiceCredits, type Finance } from "@/lib/ledger";
import type { DraftInvoice } from "@/lib/invoices";
import type { ReviewContext } from "@/lib/invoice-issue";
import { workspaceRequest } from "@/lib/vault/client";
import { useFinanceDialogs } from "./finance-dialogs";
import { useLanguage } from "./language-provider";
import { WorkspaceLink } from "./navigation";

/**
 * Offer eligible credits using their available balances. Reload the invoice and its
 * review context after a drawer save.
 */
export function InvoicePayments({
  invoice,
  data,
  onChanged,
}: {
  invoice: DraftInvoice;
  data: Finance;
  onChanged: (view: { invoice: DraftInvoice; context: ReviewContext }) => void;
}) {
  const { t, formatDay, formatRate } = useLanguage();
  const [chosen, select] = useState("");
  const { openBank, dialog, feedback } = useFinanceDialogs(data, async () => {
    const response = await workspaceRequest(
      "/api/invoices?id=" + encodeURIComponent(invoice.id),
    );
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    select("");
    onChanged(result);
  });
  const credits = invoiceCredits(data, invoice.id);
  const review = (id: string) =>
    openBank(id, { mode: "invoice", invoiceId: invoice.id });
  const label = ({ row, available }: (typeof credits)[number]) =>
    [
      formatDay(row.date),
      row.counterparty || row.description,
      row.reference,
      formatRate(available, row.currencyCode),
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <>
      {credits
        .filter((c) => c.suggested)
        .map((c) => (
          <div className="finance-item" key={c.row.id}>
            <p>{label(c)}</p>
            <button
              className="button primary small"
              onClick={() => review(c.row.id)}
            >
              {t("Review matching credit")}
            </button>
          </div>
        ))}
      {!!invoice.outstanding &&
        (!credits.length ? (
          <WorkspaceLink href="/bank">{t("Match invoice")}</WorkspaceLink>
        ) : (
          <details className="finance-item">
            <summary>{t("Match invoice")}</summary>
            <label>
              {t("Choose a bank credit")}
              <select value={chosen} onChange={(e) => select(e.target.value)}>
                <option value="">{t("Select…")}</option>
                {credits.map((c) => (
                  <option key={c.row.id} value={c.row.id}>
                    {label(c)}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="button secondary small"
              disabled={!chosen}
              onClick={() => review(chosen)}
            >
              {t("Match invoice")}
            </button>
          </details>
        ))}
      {dialog}
      {feedback}
    </>
  );
}
