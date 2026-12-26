/**
 * @file VAT controls for one purchase line and the shared invoice dates.
 * The preview decides if any line needs dates. The editor keeps the dates
 * and manual period choice even when the controls disappear.
 */

"use client";

import { inputVatApplies, isReverse } from "@/lib/accounting";
import { vatStatusOptions } from "@/lib/billing";
import type { ExpenseReviewResult } from "@/lib/expense-review";
import type { Expense, Finance, Item } from "@/lib/ledger";
import { formatVatPeriod } from "@/lib/vat-period";
import { Money } from "../finance-controls";
import { useLanguage } from "../language-provider";
import { PurchaseVat } from "../purchase-vat";
import { VatPeriodField } from "../vat-period-field";

/**
 * Changing category resets the picker's temporary group. The line still
 * holds its foreign rate if the user switches away and back.
 */
export function ItemVat({
  item,
  edit,
}: {
  item: Item;
  edit: (changes: Partial<Item>) => void;
}) {
  const { t } = useLanguage();
  return (
    <>
      {item.category === "homeRent" ? (
        <p>{t("No VAT charged")}</p>
      ) : (
        <PurchaseVat
          key={item.category}
          item={item}
          set={(vat) => edit({ vat })}
        />
      )}
      {item.vat === "foreign" && (
        <Money
          label={t("Foreign VAT") + " %"}
          currency="EUR"
          percent
          value={item.foreignRate}
          set={(foreignRate) => edit({ foreignRate })}
        />
      )}
    </>
  );
}

/**
 * Use the opening date for the original period option. Derive the available
 * periods from the draft, including month choices needed for valuations.
 */
export function ExpenseVat({
  data,
  expense,
  initial,
  review,
  created,
  sameDates,
  linkDates,
  changePeriod,
  patch,
}: {
  data: Finance;
  expense: Expense;
  initial: Expense;
  review: ExpenseReviewResult;
  created: boolean;
  sameDates: boolean;
  linkDates: (linked: boolean) => void;
  changePeriod: (date: string) => void;
  patch: (update: Partial<Expense>) => void;
}) {
  const { t, dateLocale, number } = useLanguage();
  const {
    attention,
    stillConfirmed,
    frequency,
    suggestedDay,
    suggested,
    confirmed,
  } = review;
  const split = expense.items.length > 1;
  return (
    <details
      className="tax-dates"
      open={
        attention ||
        !expense.invoiceChecked ||
        !expense.received ||
        !expense.serviceDate ||
        !expense.vatDate
      }
    >
      <summary>
        {t("Tax details")} · {t(stillConfirmed ? "Confirmed" : "Needs review")}
        {expense.vatDate &&
          " · " + formatVatPeriod(expense.vatDate, frequency, dateLocale)}
      </summary>
      <div className="finance-stack">
        <label className="inline-check">
          <input
            type="checkbox"
            checked={sameDates}
            onChange={(ev) => linkDates(ev.target.checked)}
          />
          {t(
            "Use the expense date for supply, invoice receipt and VAT reporting",
          )}
        </label>
        <div className="finance-grid">
          {(
            [
              ["serviceDate", "Supply date"],
              ["received", "Invoice received"],
            ] as const
          ).map(([field, label]) => (
            <label key={field}>
              {t(label)}
              <input
                type="date"
                disabled={sameDates}
                value={expense[field] ?? ""}
                onChange={(ev) => patch({ [field]: ev.target.value || null })}
              />
            </label>
          ))}
        </div>
        <VatPeriodField
          settings={data}
          value={expense.vatDate}
          original={initial.vatDate}
          reference={expense.date || initial.date}
          suggestion={suggestedDay}
          source="purchase"
          showMonth={
            expense.items.some((i) => isReverse(i.vat)) ||
            expense.currency !== "EUR"
          }
          disabled={sameDates}
          onChange={changePeriod}
        />
        {suggested && created && (
          <small>
            {t(
              "Suggested dates are editable. Verify them against your documents.",
            )}
          </small>
        )}
        <label className="inline-check">
          <input
            type="checkbox"
            className="invoice-verified"
            checked={expense.invoiceChecked}
            onChange={(ev) => patch({ invoiceChecked: ev.target.checked })}
          />
          {t("I checked the invoice, VAT entitlement and reporting period.")}
        </label>
        <small>
          {t("Your VAT status at purchase")} ·{" "}
          {t(vatStatusOptions.find((v) => v.value === expense.status)!.label)}
          {expense.items.map(
            (item, k) =>
              inputVatApplies(item, expense.status) && (
                <span key={item.id}>
                  {" · "}
                  {split && t("Item") + " " + (k + 1) + " "}
                  {t("Input VAT entitlement")} {number(item.input / 100)}%
                </span>
              ),
          )}
        </small>
        {confirmed && (
          <small>
            {t(
              "Changes to tax details or payments require a new confirmation. Notes and extra documents keep the current confirmation.",
            )}
          </small>
        )}
      </div>
    </details>
  );
}
