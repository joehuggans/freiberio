/**
 * @file Display the expense preview, its outstanding checks and the drawer
 * footer. Both views use the same result from src/lib/expense-review.ts.
 */

"use client";

import { useMemo } from "react";
import { supported } from "@/lib/accounting";
import type { BankTransaction } from "@/lib/bank";
import type { ExpenseReviewResult } from "@/lib/expense-review";
import {
  bankBalances,
  type Expense,
  type Ledger,
  type expenseAllocations,
} from "@/lib/ledger";
import {
  PostingEstimate,
  reviewMessage,
  type Actions,
} from "../finance-controls";
import { useLanguage } from "../language-provider";
import { PreviewActions } from "../preview-actions";

/** Show first-year deductions and postings from the same rounded line amounts. */
function ExpenseBreakdown({
  expense,
  review,
}: {
  expense: Expense;
  review: ExpenseReviewResult;
}) {
  const { t, formatRate } = useLanguage();
  const { totals, breakdown, preview, frequency } = review;
  const split = expense.items.length > 1;
  const money = (amount: number) => formatRate(amount, expense.currency);

  return (
    <details className="tax-impact">
      <summary>{t("Tax impact")}</summary>
      {(split ? [totals, ...breakdown] : [totals]).map((v, k) => {
        return (
          <div key={k} className="finance-item">
            <strong>
              {k === 0 ? t("Total expense") : t("Item") + " " + k}
            </strong>
            {(
              [
                ["Professional amount", v.business],
                ["Private amount", v.private],
                ["Deductible input VAT", v.input],
                ["Income tax expense", v.income],
                ["Non-deductible amount", v.disallowed],
              ] as const
            ).map(([label, amount]) => (
              <div className="finance-total" key={label}>
                <span>{t(label)}</span>
                <strong>{money(amount)}</strong>
              </div>
            ))}
            {!!v.depreciation && (
              <div className="finance-total">
                <span>{t("Estimated depreciation")}</span>
                <strong>{money(v.depreciation)}</strong>
              </div>
            )}
          </div>
        );
      })}
      <small>{t("Estimates before payment timing and review.")}</small>
      <PostingEstimate entries={preview.entries} frequency={frequency} />
    </details>
  );
}

/**
 * Map each preview blocker to the field that can resolve it. Keep these selectors
 * in sync with the conditional controls and the reason keys in the accounting
 * rules.
 */
function checkTarget(
  reason: ExpenseReviewResult["preview"]["reasons"][number],
  expense: Expense,
) {
  switch (reason) {
    case "Check whether this fee was charged for just this conversion.":
      return ".year-end-check input";
    case "Confirm that you kept the fee statement or add evidence.":
      return ".fee-statement-choice, input[type=file]";
    case "Missing evidence":
      return "input[type=file]";
    case "Check the supplier and item total.":
      return !expense.supplier.trim()
        ? ".purchase-supplier"
        : ".item-amounts input";
    case "Choose a VAT treatment for each item.":
      return (
        '[data-vat="pending"] .purchase-vat-reason' +
        ', [data-vat="pending"]:not(:has(.purchase-vat-reason)) .purchase-vat-choice'
      );
    case "Check the reason for no VAT. Freiberio can’t complete tax review for imports or other special cases.":
      return '[data-vat="import"] .purchase-vat-reason';
    case "Check the foreign VAT on the invoice. Freiberio can’t include purchases with foreign VAT in the tax preview.":
      return '[data-vat="foreign"] .purchase-vat-choice';
    case "Check the reverse charge treatment. Freiberio can’t include domestic reverse charge purchases in the tax preview.":
      return '[data-vat="domestic"] .purchase-vat-reason';
    case "Enter the rent period and due date to determine the EÜR year.":
      return ".rent-period-fields input[data-missing=true]";
    case "Enter the business-use percentage of your rent.":
      return ".rent-share-missing input";
    case "Check your VAT status.":
      return ".purchase-status";
    case "Check partial input VAT entitlement.":
      return '.vat-limit[data-partial="true"] input';
    case "Check the income tax deduction limit in advanced settings. Restricted deductions require separate reporting.":
      return '.income-limit[data-limited="true"] input';
    case "Enter the share you use for work. If the purchase is entirely private, classify it as personal in Bank.":
      return ".missing-business-share input";
    case "Check the expense category. Freiberio can’t include this category in the tax preview.":
      return '[data-review-category="true"] .category-trigger';
    case "Check the document, supply date, receipt date and VAT period.":
      return ".tax-dates input[type=date]:not(:disabled), .tax-dates .invoice-verified";
    case "Check the VAT reporting period.":
      return ".tax-dates select:not(:disabled), .tax-dates .invoice-verified";
    case "Enter the foreign VAT rate to save this purchase.":
      return '[data-vat="foreign"] .item-amounts label:nth-child(4) input';
    case "Payment exceeds the remaining balance.":
      return ".allocation-error";
    case "Review the asset, business use and depreciation.":
      return ".asset-name";
    default:
      return ".tax-impact summary";
  }
}

/** Open a check at its field in this form, even when several drawers are mounted. */
export function ExpenseReview({
  expense,
  review,
  previousConfirmation,
  openChecks,
  jump,
}: {
  expense: Expense;
  review: ExpenseReviewResult;
  previousConfirmation: boolean;
  openChecks: boolean;
  jump: (selector: string) => void;
}) {
  const { t } = useLanguage();
  const { preview, confirmed } = review;

  return (
    <>
      <ExpenseBreakdown expense={expense} review={review} />
      {previousConfirmation && !confirmed && (
        <p className="posting-warning">
          {t("Calculation rules changed. Review and confirm again.")}
        </p>
      )}
      {!!preview.reasons.length && (
        <details className="expense-checks" open={openChecks}>
          <summary>{t("Review before confirming")}</summary>
          {preview.reasons.map((reason) => (
            <button
              type="button"
              className="expense-link posting-warning"
              key={reason}
              onClick={() => jump(checkTarget(reason, expense))}
            >
              {t(reviewMessage(reason))}
            </button>
          ))}
        </details>
      )}
    </>
  );
}

/**
 * Keep the submit buttons linked to the editor by form ID. Only a complete
 * allocation can advance a batch. A blocked draft can still jump to a check.
 */
export function ExpenseFooter({
  actions,
  formId,
  ledger,
  expenseId,
  saved,
  preferred,
  allocations,
  review,
  blocked,
  unchanged,
  jump,
}: {
  actions: Actions;
  formId: string;
  ledger: Ledger;
  expenseId: string;
  saved?: Expense;
  preferred?: BankTransaction;
  allocations: ReturnType<typeof expenseAllocations>;
  review: ExpenseReviewResult;
  blocked: boolean;
  unchanged: boolean;
  jump: (selector: string) => void;
}) {
  const { t, formatCurrency } = useLanguage();
  const { preview, stillConfirmed, needsReview } = review;
  const used = useMemo(
    () => (preferred ? (bankBalances(ledger).get(preferred.id) ?? 0) : 0),
    [preferred, ledger],
  );
  const partial = preferred && used > 0 && used < -preferred.amountMinor;
  const advancesBatch =
    !!actions.skip && !!preferred && allocations.balance(preferred) === 0;
  const previewExplanation = preview.entries.length
    ? advancesBatch
      ? t("Includes eligible payments and VAT in the tax preview.")
      : undefined
    : preview.rentYears.length &&
        preview.rentYears.every((year) => !supported(year + "-01-01"))
      ? t(
          "Confirmation records the rent allocation. This payment falls outside the available EÜR preview.",
        )
      : t("There are no amounts to include yet.");

  return (
    <>
      {allocations.invalid ? (
        <button
          type="button"
          className="expense-link review-jump"
          onClick={() => jump(".allocation-error")}
        >
          {t("Check allocations")}
        </button>
      ) : (
        !!preview.reasons.length && (
          <button
            type="button"
            className="expense-link review-jump"
            onClick={() => jump(".expense-checks button")}
          >
            {preview.reasons.length === 1
              ? t("1 check remaining")
              : t("{count} checks remaining", {
                  count: preview.reasons.length,
                })}
          </button>
        )
      )}
      <PreviewActions
        actions={actions}
        form={formId}
        disabled={blocked}
        eligible={!preview.reasons.length}
        confirmed={stillConfirmed}
        unchanged={unchanged}
        advancesBatch={advancesBatch}
        cancel={
          partial && actions.skip ? undefined : t(partial ? "Close" : "Cancel")
        }
        explanation={
          !blocked && !stillConfirmed && !preview.reasons.length
            ? previewExplanation
            : undefined
        }
        warning={
          needsReview && saved && !blocked
            ? t(
                "Saving without confirmation removes the previous {amount} expense and its tax entries from the preview.",
                {
                  amount: formatCurrency(saved.total, saved.currency),
                },
              )
            : undefined
        }
        reopen={{
          id: expenseId,
          kind: "expense",
          revision: ledger.revision,
          effect: t(
            "This removes the expense and its tax entries from the preview until you confirm it again.",
          ),
        }}
      />
    </>
  );
}
