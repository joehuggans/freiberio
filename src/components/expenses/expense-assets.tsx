/**
 * @file Configure depreciation for an individual asset. The draft supplies
 * its method and useful life. src/lib/accounting.ts owns eligibility and
 * the schedule used for the financial preview.
 */

"use client";

import { assetOptions, supported } from "@/lib/accounting";
import type { Asset, Expense, Item } from "@/lib/ledger";
import { useLanguage } from "../language-provider";

/**
 * An asset can require review even when its category normally qualifies.
 * Show the available methods without replacing a manual choice on render.
 */
export function ExpenseAsset({
  item,
  expense,
  asset,
  update,
}: {
  item: Item;
  expense: Expense;
  asset: Asset;
  update: (changes: Partial<Asset>) => void;
}) {
  const { t } = useLanguage();
  const options = assetOptions(item, expense);
  if (!options) return null;

  return (
    <>
      <strong>{t("Depreciation")}</strong>
      <div className="finance-grid">
        <label>
          {t("Asset name")}
          <input
            className="asset-name"
            value={asset.name}
            onChange={(ev) => update({ name: ev.target.value })}
          />
        </label>
        <label>
          {t("Acquisition date")}
          <input
            type="date"
            required
            value={asset.date}
            onChange={(ev) => update({ date: ev.target.value })}
          />
        </label>
        <label>
          {t("Depreciation")}
          <select
            value={asset.method}
            onChange={(ev) =>
              update({
                method: ev.target.value as Asset["method"],
              })
            }
          >
            <option value="review">{t("Needs review")}</option>
            {supported(expense.date) && expense.currency === "EUR" && (
              <>
                {options.gwg && asset.standalone && (
                  <option value="gwg">{t("Low-value asset (GWG)")}</option>
                )}
                {options.it && (
                  <option value="it">{t("One-year IT depreciation")}</option>
                )}
                <option value="linear">
                  {t("Straight-line depreciation")}
                </option>
              </>
            )}
          </select>
        </label>
        {asset.method === "linear" && (
          <label>
            {t("Useful life in years")}
            <input
              type="number"
              min={1}
              max={100}
              value={asset.years}
              onChange={(ev) =>
                update({
                  years: Number(ev.target.value),
                })
              }
            />
          </label>
        )}
      </div>
      {asset.method === "linear" && asset.years !== options.life && (
        <label>
          {t("Reason or source for the useful life")}
          <input
            maxLength={250}
            value={asset.basis ?? ""}
            onChange={(ev) => update({ basis: ev.target.value })}
          />
        </label>
      )}
      {asset.method === "gwg" && options.register && (
        <small>{t("Keep this low-value asset in the asset register.")}</small>
      )}
      {options.gwg && (
        <label className="inline-check">
          <input
            type="checkbox"
            checked={asset.standalone}
            onChange={(ev) =>
              update({
                standalone: ev.target.checked,
                method: "review",
              })
            }
          />
          {t("Can be used independently")}
        </label>
      )}
      <small>
        {t("Check asset eligibility and useful life before confirming.")}
      </small>
    </>
  );
}
