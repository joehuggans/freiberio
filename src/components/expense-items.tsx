/**
 * @file Edit the bill total, purchase lines and corresponding assets. The
 * parent keeps amount display choices while expense-draft.ts applies edits.
 */

"use client";

import {
  categoryChange,
  rentEuerYear,
  type expensePreview,
  impact,
  assetOptions,
  supported,
} from "@/lib/accounting";
import {
  feeCategory,
  newItem,
  type Expense,
  type Item,
  type Draft,
  type Asset,
} from "@/lib/ledger";
import { type Category } from "@/lib/expense-categories";
import { PurchaseVat } from "./purchase-vat";
import { reportingRules } from "@/lib/tax-rules";
import { CategoryPicker } from "./category-picker";
import { Money } from "./finance-controls";
import { useLanguage } from "./language-provider";

export function ExpenseItems({
  expenses,
  draft: d,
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
  preview: ReturnType<typeof expensePreview>;
  fee: boolean;
  formId: string;
  basis: Record<string, boolean>;
  setBasis: (value: Record<string, boolean>) => void;
  patch: (update: Partial<Expense>, assets?: Asset[]) => void;
  edit: (item: Item, changes: Partial<Item>) => void;
  updateAsset: (asset: Asset, changes: Partial<Asset>) => void;
}) {
  const { t, formatDay, formatRate } = useLanguage();
  const e = d.expense;
  const split = e.items.length > 1;
  const m = (n: number) => formatRate(n, e.currency);

  return (
    <>
      {split && (
        <div className="finance-grid">
          <Money
            key={e.currency}
            label={t("Total expense") + " · " + e.currency}
            disabled={fee}
            currency={e.currency}
            value={e.total}
            set={(total) => patch({ total })}
          />
          <div className="split-running" aria-live="polite">
            <strong>
              {t("Gross")} {m(preview.total.gross)}
            </strong>
            {preview.total.gross !== e.total && (
              <span className="posting-warning">
                {t("Difference")} {m(e.total - preview.total.gross)}
              </span>
            )}
          </div>
        </div>
      )}
      <section className="finance-stack purchase-lines">
        {e.items.map((item, k) => {
          const v = preview.items[k];
          const homeRent = item.category === "homeRent";
          const noVatFee = feeCategory(item.category) && item.vat === "exempt";
          const inclusive = homeRent || (basis[item.id] ?? item.inclusive);
          const a = d.assets.find((x) => x.itemId === item.id);
          const options = assetOptions(item, e);
          return (
            <div
              className={split ? "finance-item purchase-item" : "purchase-item"}
              data-vat={item.vat}
              data-review-category={
                reportingRules.categories[item.category] === "review"
              }
              key={item.id}
            >
              {split && (
                <div className="finance-actions">
                  <strong>
                    {t("Item")} {k + 1}
                  </strong>
                  {e.items.length > 1 && (
                    <button
                      type="button"
                      className="button small secondary"
                      onClick={() =>
                        patch(
                          {
                            items: e.items.filter((i) => i !== item),
                            ...(e.items.length === 2
                              ? {
                                  total: impact(
                                    e.items.find((i) => i !== item)!,
                                    e.status,
                                  ).gross,
                                }
                              : {}),
                          },
                          d.assets.filter((x) => x !== a),
                        )
                      }
                    >
                      {t("Remove")}
                    </button>
                  )}
                </div>
              )}
              <label>
                {t("Expense category")}
                {fee ? (
                  <strong>{t("Currency conversion fees")}</strong>
                ) : (
                  <CategoryPicker
                    expenses={expenses}
                    supplier={e.supplier}
                    value={item.category}
                    set={(category) =>
                      edit(
                        item,
                        categoryChange(item, category as Category, e.status),
                      )
                    }
                  />
                )}
              </label>
              <div className="finance-grid item-amounts">
                <Money
                  key={e.currency}
                  positive
                  label={
                    t(homeRent ? "Full rent" : "Amount") + " · " + e.currency
                  }
                  currency={e.currency}
                  disabled={fee}
                  value={inclusive ? v.gross : v.net}
                  set={(amount) => edit(item, { amount, inclusive })}
                />
                {homeRent ? (
                  <p>{t("No VAT charged")}</p>
                ) : (
                  <>
                    {!noVatFee && (
                      <label>
                        {t("Amount basis")}
                        <select
                          value={inclusive ? "gross" : "net"}
                          onChange={(ev) =>
                            setBasis({
                              ...basis,
                              [item.id]: ev.target.value === "gross",
                            })
                          }
                        >
                          <option value="gross">{t("Gross")}</option>
                          <option value="net">{t("Net")}</option>
                        </select>
                      </label>
                    )}
                    <PurchaseVat
                      key={item.category}
                      item={item}
                      set={(vat) => edit(item, { vat })}
                    />
                  </>
                )}
                {item.vat === "foreign" && (
                  <Money
                    label={t("Foreign VAT") + " %"}
                    currency="EUR"
                    percent
                    value={item.foreignRate}
                    set={(foreignRate) => edit(item, { foreignRate })}
                  />
                )}
                {homeRent ? (
                  <div
                    className={item.business ? undefined : "rent-share-missing"}
                  >
                    <Money
                      label={t("Business use of rent") + " %"}
                      currency="EUR"
                      percent
                      optional
                      value={item.business || null}
                      set={(business) =>
                        edit(item, { business: business ?? 0 })
                      }
                    />
                  </div>
                ) : (
                  <div
                    className={
                      item.business ? undefined : "missing-business-share"
                    }
                  >
                    <Money
                      label={t("Professional use") + " %"}
                      currency="EUR"
                      percent
                      describedBy={formId + "-business-" + item.id}
                      value={item.business}
                      set={(business) => edit(item, { business })}
                    />
                  </div>
                )}
              </div>
              {!homeRent && (
                <small
                  className="item-breakdown"
                  id={formId + "-business-" + item.id}
                >
                  {item.business === 10000 || !v.gross
                    ? t(
                        "Enter the share you use for work. Freiberio excludes the rest.",
                      )
                    : t("Business {business} · Private {private}", {
                        business: m(v.business),
                        private: m(v.private),
                      })}
                </small>
              )}
              {homeRent && (
                <div className="rent-period-fields finance-stack">
                  <div className="finance-grid">
                    <label>
                      {t("Rent period (month)")}
                      <input
                        type="month"
                        value={item.rentPeriod ?? ""}
                        data-missing={!item.rentPeriod}
                        onChange={(ev) =>
                          edit(item, {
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
                          edit(item, {
                            rentDueDate: ev.target.value || undefined,
                          })
                        }
                      />
                    </label>
                  </div>
                  <div aria-live="polite">
                    {d.payments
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
              )}
              {homeRent && item.business > 0 && (
                <small className="item-breakdown" aria-live="polite">
                  {t("Professional amount")} {m(v.business)} ·{" "}
                  {t("Private amount")} {m(v.private)}
                </small>
              )}
              {!homeRent &&
                !noVatFee &&
                !!v.gross &&
                item.vat !== "pending" && (
                  <small className="item-breakdown">
                    {t("Net")} {m(v.net)} · {t("VAT")} {m(v.vat)}
                    {(!inclusive || split) &&
                      " · " + t("Gross") + " " + m(v.gross)}
                    {v.reverse > 0 &&
                      " · " + t("Reverse charge VAT") + " " + m(v.reverse)}
                  </small>
                )}
              {a && options && (
                <>
                  <strong>{t("Depreciation")}</strong>
                  <div className="finance-grid">
                    <label>
                      {t("Asset name")}
                      <input
                        className="asset-name"
                        value={a.name}
                        onChange={(ev) =>
                          updateAsset(a, { name: ev.target.value })
                        }
                      />
                    </label>
                    <label>
                      {t("Acquisition date")}
                      <input
                        type="date"
                        required
                        value={a.date}
                        onChange={(ev) =>
                          updateAsset(a, { date: ev.target.value })
                        }
                      />
                    </label>
                    <label>
                      {t("Depreciation")}
                      <select
                        value={a.method}
                        onChange={(ev) =>
                          updateAsset(a, {
                            method: ev.target.value as Asset["method"],
                          })
                        }
                      >
                        <option value="review">{t("Needs review")}</option>
                        {supported(e.date) && e.currency === "EUR" && (
                          <>
                            {options.gwg && a.standalone && (
                              <option value="gwg">
                                {t("Low-value asset (GWG)")}
                              </option>
                            )}
                            {options.it && (
                              <option value="it">
                                {t("One-year IT depreciation")}
                              </option>
                            )}
                            <option value="linear">
                              {t("Straight-line depreciation")}
                            </option>
                          </>
                        )}
                      </select>
                    </label>
                    {a.method === "linear" && (
                      <label>
                        {t("Useful life in years")}
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={a.years}
                          onChange={(ev) =>
                            updateAsset(a, {
                              years: Number(ev.target.value),
                            })
                          }
                        />
                      </label>
                    )}
                  </div>
                  {a.method === "linear" && a.years !== options.life && (
                    <label>
                      {t("Reason or source for the useful life")}
                      <input
                        maxLength={250}
                        value={a.basis ?? ""}
                        onChange={(ev) =>
                          updateAsset(a, { basis: ev.target.value })
                        }
                      />
                    </label>
                  )}
                  {a.method === "gwg" && options.register && (
                    <small>
                      {t("Keep this low-value asset in the asset register.")}
                    </small>
                  )}
                  {options.gwg && (
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={a.standalone}
                        onChange={(ev) =>
                          updateAsset(a, {
                            standalone: ev.target.checked,
                            method: "review",
                          })
                        }
                      />
                      {t("Can be used independently")}
                    </label>
                  )}
                  <small>
                    {t(
                      "Check asset eligibility and useful life before confirming.",
                    )}
                  </small>
                </>
              )}
            </div>
          );
        })}
        {!fee && (
          <button
            type="button"
            className="expense-link add-line"
            onClick={() =>
              patch({
                items: [
                  ...e.items,
                  newItem(Math.max(0, e.total - preview.total.gross)),
                ],
              })
            }
          >
            {t("Add item")}
          </button>
        )}
      </section>
    </>
  );
}
