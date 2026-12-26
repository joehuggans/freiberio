/**
 * @file Advanced purchase choices shared by the expense editor. Align conditional
 * fields with inputVatApplies and impact in src/lib/accounting.ts.
 */

"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { inputVatApplies, type impact } from "@/lib/accounting";
import { vatStatusOptions, type CurrencyCode } from "@/lib/billing";
import type { Expense, Item } from "@/lib/ledger";
import { Money } from "./finance-controls";
import { useLanguage } from "./language-provider";

/**
 * Open saved exceptions and new checks without closing the panel mid-edit when a
 * percentage returns to its default.
 */
export function AdvancedPurchase({ attention, children }: { attention: boolean; children: ReactNode }) {
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (attention && panel.current) panel.current.open = true;
  }, [attention]);
  return <details ref={panel} className="finance-advanced">{children}</details>;
}

/**
 * Expose a currency override when requested or needed to explain existing valuations.
 * Keep the saved VAT status visible alongside current defaults.
 */
export function PurchaseSettings({
  expense, current, matchingCurrency, fee, changeStatus, changeCurrency,
}: {
  expense: Expense;
  current: Expense["status"];
  matchingCurrency: boolean;
  fee: boolean;
  changeStatus: (status: Expense["status"]) => void;
  changeCurrency: (currency: CurrencyCode) => void;
}) {
  const { t, currencyOptions } = useLanguage();
  const id = useId();
  const [changing, setChanging] = useState(false);
  const showPicker = changing || !matchingCurrency || expense.valuations.length > 0;
  return (
    <div className="purchase-settings">
      <div className="finance-grid">
        <label>
          {t("Your VAT status at purchase")}
          <select
            className="purchase-status"
            aria-describedby={id + "-status"}
            value={expense.status}
            onChange={(event) => changeStatus(event.target.value as Expense["status"])}
          >
            {vatStatusOptions.map(({ value, label }) => (
              <option value={value} key={value}>{t(label)}</option>
            ))}
          </select>
        </label>
        {!fee && showPicker && (
          <label>
            {t("Expense currency")}
            <select
              autoFocus={changing}
              aria-describedby={id + "-currency"}
              value={expense.currency}
              onChange={(event) => changeCurrency(event.target.value as CurrencyCode)}
            >
              {currencyOptions.map(({ value, label }) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <small id={id + "-status"}>
        {t("Use the VAT status your business had on the expense date. Changing it here only affects this expense.")}
        {expense.status !== current && (
          <> {t("Current VAT status in your business profile · {status}", {
            status: t(vatStatusOptions.find((v) => v.value === current)!.label),
          })}</>
        )}
      </small>
      {!fee && (showPicker ? (
        <small id={id + "-currency"}>
          {t("Use the currency on the invoice or receipt. Your bank may have converted the payment.")}
        </small>
      ) : (
        <div className="finance-total">
          <span>{t("Expense currency")} · {expense.currency}</span>
          <button type="button" className="expense-link" onClick={() => setChanging(true)}>
            {t("Invoice in another currency?")}
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * Edit deductible cost and input VAT entitlement independently. Only expose the VAT
 * percentage when it can affect the calculation.
 */
export function ItemDeductions({
  item, index, expense, amounts, edit,
}: {
  item: Item;
  index: number;
  expense: Expense;
  amounts: ReturnType<typeof impact>;
  edit: (item: Item, changes: Partial<Item>) => void;
}) {
  const { t, formatCurrency, number } = useLanguage();
  const id = useId();
  const vat = inputVatApplies(item, expense.status);
  const limited = item.deduction !== 10000;
  const limitedVat = vat && item.input !== 10000;
  const [editing, setEditing] = useState(false);
  const show = editing || limited || limitedVat;
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (editing) panel.current?.querySelector("input")?.focus();
  }, [editing]);
  const money = (amount: number) => formatCurrency(amount, expense.currency);
  return (
    <section ref={panel} className="item-deductions">
      <div className="finance-total">
        <strong>
          {expense.items.length > 1 && <>{t("Item")} {index + 1} · </>}
          {t("Business cost")} · {money(amounts.cost)}
        </strong>
        {!show && (
          <button type="button" className="expense-link" onClick={() => setEditing(true)}>
            {t("Adjust deductions")}
          </button>
        )}
      </div>
      {!show ? (
        <small>
          {t("Based on {share}% professional use.", { share: number(item.business / 100) })}{" "}
          {amounts.input > 0 && !amounts.reverse && (
            <>{t("Excludes {vat} in recoverable VAT.", { vat: money(amounts.input) })}{" "}</>
          )}
          {t("Only adjust deductions if a separate limit applies.")}
        </small>
      ) : (
        <>
          <div className="finance-grid">
            <div className="income-limit" data-limited={limited}>
              <Money
                label={t("Deductible share of business cost") + " %"}
                currency="EUR"
                percent
                describedBy={id + "-income"}
                value={item.deduction}
                set={(deduction) => edit(item, { deduction })}
              />
            </div>
            {vat && (
              <div className="vat-limit" data-partial={limitedVat && item.input > 0}>
                <Money
                  label={t("Input VAT entitlement") + " %"}
                  currency="EUR"
                  percent
                  describedBy={id + "-vat"}
                  value={item.input}
                  set={(input) => edit(item, { input })}
                />
              </div>
            )}
          </div>
          <small id={id + "-income"}>
            {t("For income tax, leave 100% unless a separate limit applies. Don’t enter your professional use twice.")}
          </small>
          {vat && (
            <small id={id + "-vat"}>
              {t("Input VAT entitlement is the share of VAT you can reclaim on the business portion.")}
            </small>
          )}
          <div className="finance-total" aria-live="polite">
            <span>{t("Estimated deduction")}</span>
            <strong>{money(amounts.cost)} × {number(item.deduction / 100)}% = {money(amounts.deductible)}</strong>
          </div>
        </>
      )}
    </section>
  );
}
