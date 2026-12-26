/**
 * @file Edit a bill total and its individual purchase lines. Use the
 * parent's rounded preview throughout. Only an amount edit writes the
 * displayed gross or net basis back to the draft.
 */

"use client";

import {
  categoryChange,
  rentEuerYear,
  supported,
  type impact,
} from "@/lib/accounting";
import type { Category } from "@/lib/expense-categories";
import { addExpenseItem, removeExpenseItem } from "@/lib/expense-draft";
import type { ExpenseReviewResult } from "@/lib/expense-review";
import {
  feeCategory,
  type Asset,
  type Draft,
  type Expense,
  type Item,
} from "@/lib/ledger";
import { reportingRules } from "@/lib/tax-rules";
import { CategoryPicker } from "../category-picker";
import { Money } from "../finance-controls";
import { useLanguage } from "../language-provider";
import { ExpenseAsset } from "./expense-assets";
import { ItemVat } from "./expense-vat";

type EditLine = (changes: Partial<Item>) => void;
type Amounts = ReturnType<typeof impact>;

/** Each payment can have a different cash-basis year for the same rent period. */
function RentPeriodFields({
  item,
  payments,
  edit,
}: {
  item: Item;
  payments: Draft["payments"];
  edit: EditLine;
}) {
  const { t, formatDay } = useLanguage();
  return (
    <div className="rent-period-fields finance-stack">
      <div className="finance-grid">
        <label>
          {t("Rent period (month)")}
          <input
            type="month"
            value={item.rentPeriod ?? ""}
            data-missing={!item.rentPeriod}
            onChange={(ev) =>
              edit({
                rentPeriod: ev.target.value || undefined,
              })
            }
          />
        </label>
        <label>
          {t("Rent due date")}
          <input
            type="date"
            value={item.rentDueDate ?? ""}
            data-missing={!item.rentDueDate}
            onChange={(ev) =>
              edit({
                rentDueDate: ev.target.value || undefined,
              })
            }
          />
        </label>
      </div>
      <div aria-live="polite">
        {payments
          .filter((p) => p.date)
          .map((p) => {
            const year = rentEuerYear(item, p.date);
            return (
              <p className="field-note" key={p.id}>
                {year === null
                  ? t(
                      "Paid on {date}. Enter the rent month and contractual due date to check the year-end rule.",
                      { date: formatDay(p.date) },
                    )
                  : t("Paid on {date} · EÜR year {year}", {
                      date: formatDay(p.date),
                      year,
                    })}
                {year !== null &&
                  !supported(year + "-01-01") &&
                  " · " + t("Outside the available EÜR preview")}
              </p>
            );
          })}
      </div>
    </div>
  );
}

/** Read the same gross, net and VAT amounts as the review, including the private share. */
function ItemBreakdown({
  item,
  amounts,
  expense,
  inclusive,
  showVat,
  formId,
}: {
  item: Item;
  amounts: Amounts;
  expense: Expense;
  inclusive: boolean;
  showVat: boolean;
  formId: string;
}) {
  const { t, formatRate } = useLanguage();
  const money = (amount: number) => formatRate(amount, expense.currency);
  const split = expense.items.length > 1;
  if (item.category === "homeRent") {
    if (!item.business) return null;
    return (
      <small className="item-breakdown" aria-live="polite">
        {t("Professional amount")} {money(amounts.business)} ·{" "}
        {t("Private amount")} {money(amounts.private)}
      </small>
    );
  }

  return (
    <>
      <small className="item-breakdown" id={formId + "-business-" + item.id}>
        {item.business === 10000 || !amounts.gross
          ? t("Enter the share you use for work. Freiberio excludes the rest.")
          : t("Business {business} · Private {private}", {
              business: money(amounts.business),
              private: money(amounts.private),
            })}
      </small>

      {showVat && !!amounts.gross && (
        <small className="item-breakdown">
          {t("Net")} {money(amounts.net)} · {t("VAT")} {money(amounts.vat)}
          {(!inclusive || split) &&
            " · " + t("Gross") + " " + money(amounts.gross)}
          {amounts.reverse > 0 &&
            " · " + t("Reverse charge VAT") + " " + money(amounts.reverse)}
        </small>
      )}
    </>
  );
}

/**
 * The item ID is stable across removals. Keep its edited amount, picker
 * and asset associated with that ID even when the displayed number changes.
 */
function ExpenseItem({
  draft,
  expenses,
  item,
  index,
  amounts,
  formId,
  fee,
  showGross,
  setShowGross,
  edit,
  remove,
  updateAsset,
}: {
  draft: Draft;
  expenses: Expense[];
  item: Item;
  index: number;
  amounts: Amounts;
  formId: string;
  fee: boolean;
  showGross: boolean;
  setShowGross: (showGross: boolean) => void;
  edit: EditLine;
  remove: () => void;
  updateAsset: (asset: Asset, changes: Partial<Asset>) => void;
}) {
  const { t } = useLanguage();
  const { expense } = draft;
  const split = expense.items.length > 1;
  const homeRent = item.category === "homeRent";
  const showBasis =
    !homeRent && !(feeCategory(item.category) && item.vat === "exempt");
  const inclusive = homeRent || showGross;
  const asset = draft.assets.find((entry) => entry.itemId === item.id);

  return (
    <div
      className={split ? "finance-item purchase-item" : "purchase-item"}
      data-vat={item.vat}
      data-review-category={
        reportingRules.categories[item.category] === "review"
      }
    >
      {split && (
        <div className="finance-actions">
          <strong>
            {t("Item")} {index + 1}
          </strong>
          <button
            type="button"
            className="button small secondary"
            onClick={remove}
          >
            {t("Remove")}
          </button>
        </div>
      )}
      <label>
        {t("Expense category")}
        {fee ? (
          <strong>{t("Currency conversion fees")}</strong>
        ) : (
          <CategoryPicker
            expenses={expenses}
            supplier={expense.supplier}
            value={item.category}
            set={(category) =>
              edit(categoryChange(item, category as Category, expense.status))
            }
          />
        )}
      </label>
      <div className="finance-grid item-amounts">
        <Money
          key={expense.currency}
          positive
          label={
            t(homeRent ? "Full rent" : "Amount") + " · " + expense.currency
          }
          currency={expense.currency}
          disabled={fee}
          value={inclusive ? amounts.gross : amounts.net}
          set={(amount) => edit({ amount, inclusive })}
        />

        {showBasis && (
          <label>
            {t("Amount basis")}
            <select
              value={inclusive ? "gross" : "net"}
              onChange={(ev) => setShowGross(ev.target.value === "gross")}
            >
              <option value="gross">{t("Gross")}</option>
              <option value="net">{t("Net")}</option>
            </select>
          </label>
        )}

        <ItemVat item={item} edit={edit} />
        {homeRent ? (
          <div className={item.business ? undefined : "rent-share-missing"}>
            <Money
              label={t("Business use of rent") + " %"}
              currency="EUR"
              percent
              optional
              value={item.business || null}
              set={(business) => edit({ business: business ?? 0 })}
            />
          </div>
        ) : (
          <div className={item.business ? undefined : "missing-business-share"}>
            <Money
              label={t("Professional use") + " %"}
              currency="EUR"
              percent
              describedBy={formId + "-business-" + item.id}
              value={item.business}
              set={(business) => edit({ business })}
            />
          </div>
        )}
      </div>

      {homeRent && (
        <RentPeriodFields item={item} payments={draft.payments} edit={edit} />
      )}
      <ItemBreakdown
        item={item}
        amounts={amounts}
        expense={expense}
        inclusive={inclusive}
        showVat={showBasis && item.vat !== "pending"}
        formId={formId}
      />
      {asset && (
        <ExpenseAsset
          item={item}
          expense={expense}
          asset={asset}
          update={(changes) => updateAsset(asset, changes)}
        />
      )}
    </div>
  );
}

/** Only split bills have an independent total. Keep a single line tied to its gross. */
export function ExpenseItems({
  expenses,
  draft,
  preview,
  fee,
  formId,
  basis,
  setBasis,
  patch,
  edit,
  updateAsset,
}: {
  expenses: Expense[];
  draft: Draft;
  preview: ExpenseReviewResult["preview"];
  fee: boolean;
  formId: string;
  basis: Record<string, boolean>;
  setBasis: (value: Record<string, boolean>) => void;
  patch: (update: Partial<Expense>, assets?: Asset[]) => void;
  edit: (item: Item, changes: Partial<Item>) => void;
  updateAsset: (asset: Asset, changes: Partial<Asset>) => void;
}) {
  const { t, formatRate } = useLanguage();
  const { expense } = draft;
  const split = expense.items.length > 1;
  const money = (n: number) => formatRate(n, expense.currency);

  function remove(item: Item) {
    const { update, assets } = removeExpenseItem(draft, item);
    patch(update, assets);
  }

  return (
    <>
      {split && (
        <div className="finance-grid">
          <Money
            key={expense.currency}
            label={t("Total expense") + " · " + expense.currency}
            disabled={fee}
            currency={expense.currency}
            value={expense.total}
            set={(total) => patch({ total })}
          />
          <div className="split-running" aria-live="polite">
            <strong>
              {t("Gross")} {money(preview.total.gross)}
            </strong>
            {preview.total.gross !== expense.total && (
              <span className="posting-warning">
                {t("Difference")} {money(expense.total - preview.total.gross)}
              </span>
            )}
          </div>
        </div>
      )}
      <section className="finance-stack purchase-lines">
        {expense.items.map((item, index) => (
          <ExpenseItem
            key={item.id}
            draft={draft}
            expenses={expenses}
            item={item}
            index={index}
            amounts={preview.items[index]}
            formId={formId}
            fee={fee}
            showGross={basis[item.id] ?? item.inclusive}
            setShowGross={(showGross) =>
              setBasis({ ...basis, [item.id]: showGross })
            }
            edit={(changes) => edit(item, changes)}
            remove={() => remove(item)}
            updateAsset={updateAsset}
          />
        ))}
        {!fee && (
          <button
            type="button"
            className="expense-link add-line"
            onClick={() => patch(addExpenseItem(expense, preview.total.gross))}
          >
            {t("Add item")}
          </button>
        )}
      </section>
    </>
  );
}
