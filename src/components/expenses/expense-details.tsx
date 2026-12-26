/**
 * @file Bill details, notes and advanced purchase settings. The editor
 * owns manual overrides and confirms destructive currency resets.
 */

"use client";

import { inputVatApplies, isReverse } from "@/lib/accounting";
import { vatStatusOptions, type CurrencyCode } from "@/lib/billing";
import type { ExpenseReviewResult } from "@/lib/expense-review";
import type { Draft, Expense, Item } from "@/lib/ledger";
import {
  AdvancedPurchase,
  ItemDeductions,
  PurchaseSettings,
} from "../expense-settings";
import { Valuations } from "../finance-controls";
import { useLanguage } from "../language-provider";

type DetailsProps = {
  expense: Expense;
  patch: (update: Partial<Expense>) => void;
};

export function ExpenseDetails({ expense, patch }: DetailsProps) {
  const { t } = useLanguage();
  return (
    <div className="finance-grid purchase-main">
      <label>
        {t("Supplier")}
        <input
          className="purchase-supplier"
          required
          maxLength={250}
          value={expense.supplier}
          onChange={(ev) => patch({ supplier: ev.target.value })}
        />
      </label>
      <label>
        {t("Expense date")}
        <input
          type="date"
          required
          value={expense.date}
          onChange={(ev) => patch({ date: ev.target.value })}
        />
      </label>
    </div>
  );
}

export function ExpenseNotes({ expense, patch }: DetailsProps) {
  const { t } = useLanguage();
  return (
    <details className="expense-notes">
      <summary>
        {t("Notes")}
        {expense.notes &&
          " · " +
            expense.notes.slice(0, 55) +
            (expense.notes.length > 55 ? "…" : "")}
      </summary>
      <label>
        {t("Notes")}
        <textarea
          rows={2}
          maxLength={5000}
          value={expense.notes}
          onChange={(ev) => patch({ notes: ev.target.value })}
        />
      </label>
    </details>
  );
}

/**
 * Open advanced settings for exceptional cases. A hidden input percentage
 * stays on the draft but only counts as an adjustment when it applies.
 */
export function ExpenseSettings({
  draft,
  current,
  review,
  matchingCurrency,
  fee,
  feeValue,
  patch,
  edit,
  switchCurrency,
}: {
  draft: Draft;
  current: Expense["status"];
  review: ExpenseReviewResult;
  matchingCurrency: boolean;
  fee: boolean;
  feeValue?: number;
  patch: (update: Partial<Expense>) => void;
  edit: (item: Item, changes: Partial<Item>) => void;
  switchCurrency: (currency: CurrencyCode) => void;
}) {
  const { t } = useLanguage();
  const { expense } = draft;
  const { preview, needsDates } = review;
  const adjusted = expense.items.some(
    (item) =>
      item.deduction !== 10000 ||
      (inputVatApplies(item, expense.status) && item.input !== 10000),
  );
  const attention =
    adjusted ||
    expense.currency !== "EUR" ||
    expense.status !== current ||
    !["REGULAR", "SMALL_BUSINESS"].includes(expense.status) ||
    expense.items.some((item) => isReverse(item.vat));

  return (
    <AdvancedPurchase attention={attention}>
      <summary>
        {t("Advanced settings")} · {expense.currency} ·{" "}
        {t(vatStatusOptions.find((v) => v.value === expense.status)!.label)}
        {adjusted && <> · {t("Adjusted deductions")}</>}
      </summary>
      <PurchaseSettings
        expense={expense}
        current={current}
        matchingCurrency={matchingCurrency}
        fee={fee}
        changeStatus={(status) => patch({ status })}
        changeCurrency={switchCurrency}
      />
      {expense.items.map((item, index) => (
        <ItemDeductions
          key={item.id}
          expense={expense}
          item={item}
          index={index}
          amounts={preview.items[index]}
          edit={edit}
        />
      ))}
      {fee && (
        <small>
          {t("Reverse the bank conversion to change this fee or its payment.")}
        </small>
      )}
      {(feeValue === undefined || expense.valuations.length > 0) && (
        <Valuations
          assets={!!draft.assets.length}
          currency={expense.currency}
          amount={expense.total}
          date={needsDates ? (expense.vatDate ?? expense.date) : expense.date}
          values={expense.valuations}
          set={(valuations) => patch({ valuations })}
        />
      )}
    </AdvancedPurchase>
  );
}
