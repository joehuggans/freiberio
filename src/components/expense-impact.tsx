/**
 * @file Render expense totals and unresolved checks. Route each check back
 * to the relevant control in the same form without initiating a save.
 */

"use client";

import type { Draft } from "@/lib/ledger";
import { PostingEstimate, reviewMessage } from "./finance-controls";
import { useLanguage } from "./language-provider";
import type { expenseReview } from "@/lib/expense-review";

export function ExpenseImpact({
  draft,
  review,
  previousConfirmation,
  openChecks,
  jump,
}: {
  draft: Draft;
  review: ReturnType<typeof expenseReview>;
  previousConfirmation: boolean;
  openChecks: boolean;
  jump: (selector: string) => void;
}) {
  const { t, formatRate } = useLanguage();
  const { totals, breakdown, preview, frequency, confirmed } = review;
  const e = draft.expense;
  const split = e.items.length > 1;
  const m = (n: number) => formatRate(n, e.currency);

  /**
   * Map each preview blocker to the field that can resolve it. Keep these selectors
   * in sync with the conditional controls and the reason keys in the accounting
   * rules.
   */
  function check(reason: (typeof preview.reasons)[number]) {
    switch (reason) {
      case "Check whether this fee was charged for just this conversion.":
        return ".year-end-check input";
      case "Confirm that you kept the fee statement or add evidence.":
        return ".fee-statement-choice, input[type=file]";
      case "Missing evidence":
        return "input[type=file]";
      case "Check the supplier and item total.":
        return !e.supplier.trim()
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

  return (
    <>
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
                  <strong>{m(amount)}</strong>
                </div>
              ))}
              {!!v.depreciation && (
                <div className="finance-total">
                  <span>{t("Estimated depreciation")}</span>
                  <strong>{m(v.depreciation)}</strong>
                </div>
              )}
            </div>
          );
        })}
        <small>{t("Estimates before payment timing and review.")}</small>
        <PostingEstimate entries={preview.entries} frequency={frequency} />
      </details>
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
              onClick={() => jump(check(reason))}
            >
              {t(reviewMessage(reason))}
            </button>
          ))}
        </details>
      )}
    </>
  );
}
