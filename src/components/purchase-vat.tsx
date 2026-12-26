/**
 * @file Choose a VAT treatment for one purchase line. The selected group controls
 * which reasons apply. See expenses/expense-vat.tsx and src/lib/accounting.ts.
 */

"use client";

import { useState } from "react";
import { feeCategory, purchaseVat, type Item } from "@/lib/ledger";
import { vatReasons } from "@/lib/vat";
import { isReverse } from "@/lib/accounting";
import { useLanguage } from "./language-provider";

const zero = ["exempt", "small", "private", "import"] as const;
const reverse = ["eu", "outside", "domestic"] as const;
const choices = {
  pending: "Choose VAT",
  standard: "19%",
  reduced: "7%",
  zero: "0%",
  foreign: "Foreign VAT",
  reverse: "Reverse charge",
} as const;

type Group = keyof typeof choices;

/**
 * Mark zero-rate and reverse-charge groups pending until the user supplies a specific
 * treatment. The exempt fee shortcut already identifies a reason.
 */
export function PurchaseVat({
  item,
  set,
}: {
  item: Item;
  set: (vat: Item["vat"]) => void;
}) {
  const { t } = useLanguage();
  const [group, select] = useState<Group>(() =>
    isReverse(item.vat)
      ? "reverse"
      : zero.some((k) => k === item.vat)
        ? "zero"
        : (item.vat as Group),
  );
  const fee = feeCategory(item.category);
  const noVat = fee && item.vat === "exempt";
  const reasons = !noVat && group === "zero" ? zero : group === "reverse" ? reverse : null;
  return (
    <>
      <label>
        {t("VAT treatment")}
        <select
          className="purchase-vat-choice"
          value={noVat ? "exempt" : group}
          onChange={(ev) => {
            if (fee && ev.target.value === "exempt") {
              select("zero");
              set("exempt");
              return;
            }
            const value = ev.target.value as Group;
            select(value);
            set(value === "zero" || value === "reverse" ? "pending" : value);
          }}
        >
          {fee && <option value="exempt">{t("No VAT charged")}</option>}
          {Object.entries(choices).map(([k, label]) => (
            <option key={k} value={k}>
              {t(fee && k === "zero" ? "Other reason for no VAT" : label)}
            </option>
          ))}
        </select>
      </label>
      {reasons && (
        <label>
          {t(
            group === "zero" ? "Reason for no VAT" : "Reverse charge treatment",
          )}
          <select
            className="purchase-vat-reason"
            value={item.vat}
            onChange={(ev) => set(ev.target.value as Item["vat"])}
          >
            <option value="pending">{t("Choose a treatment")}</option>
            {reasons.filter((k) => !fee || k !== "exempt").map((k) => (
              <option key={k} value={k}>
                {t(purchaseVat[k])}
              </option>
            ))}
          </select>
        </label>
      )}
      {(reasons || group === "foreign") && (
        <small className="vat-guidance">
          {t(
            item.vat === "import"
              ? item.category === "membership"
                ? "Check whether the receipt shows membership dues, a donation or payment for a service. A foreign association alone doesn’t make this an import."
                : "A supplier outside the EU alone doesn’t make this an import. For services, check whether reverse charge applies."
              : item.vat === "small"
                ? vatReasons.find((r) => r.value === "SMALL_BUSINESS")!.help
                : group === "zero"
                  ? "Use the supplier’s reason. A bill without VAT may still require reverse charge."
                  : group === "reverse"
                    ? "You account for German VAT. Select where the supplier is established."
                    : "Foreign VAT cannot be claimed as German input VAT here.",
          )}
        </small>
      )}
    </>
  );
}
