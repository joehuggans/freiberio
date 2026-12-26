/**
 * @file Invoice line editor for the numeric VAT rate and reason. src/lib/vat.ts owns
 * the persisted values and calculations.
 */

"use client";

import { useLanguage } from "@/components/language-provider";
import {
  isDefaultVatReasonText,
  isZeroVat,
  vatRateOptions,
  vatReasons,
  vatReasonOptions,
} from "@/lib/vat";
import type { EditorLine } from "@/lib/invoices";
import { SelectField } from "./select-field";

/**
 * Retain older rates and reasons when reopening a draft. New choices use the current
 * options and only zero-rate lines need a reason.
 */
export function InvoiceVatFields({
  line,
  number,
  disabled,
  onChange,
}: {
  line: EditorLine;
  number: number;
  disabled: boolean;
  onChange: (patch: Partial<EditorLine>) => void;
}) {
  const { t, number: numberValue } = useLanguage();
  // Show a previously saved percentage without allowing arbitrary new rates.
  const rateOptions = vatRateOptions.some(
    (option) => option.value === line.vatRate,
  )
    ? vatRateOptions
    : [
        ...vatRateOptions,
        {
          value: line.vatRate,
          label: t("{rate}% (saved rate)", {
            rate: numberValue(Number(line.vatRate)),
          }),
        },
      ];
  const zero = isZeroVat(line.vatRate);
  const reason = vatReasons.find((reason) => reason.value === line.vatReason);
  const explanationRequired =
    reason?.value === "OTHER" ||
    reason?.value === "EXEMPT" ||
    reason?.value === "ZERO_RATED";
  const showExplanation =
    explanationRequired ||
    (line.vatReasonText.trim() !== "" &&
      !isDefaultVatReasonText(reason, line.vatReasonText));
  return (
    <div className="invoice-line-vat">
      <div className="invoice-vat-rate">
        <label>
          {t("VAT rate")}
          <SelectField
            aria-label={t("Line {number} VAT rate", { number })}
            value={line.vatRate}
            options={rateOptions.map((option) => ({
              ...option,
              label: option.value === "" ? t("Not set yet") : option.label,
            }))}
            disabled={disabled}
            onChange={(value) =>
              onChange({
                vatRate: value,
                vatReason: "",
                vatReasonText: "",
              })
            }
          />
        </label>
      </div>
      {zero && (
        <div className="invoice-vat-reason">
          <label>
            {t("Why is there no VAT on this item?")}
            <SelectField
              aria-label={t("Line {number} no-VAT reason", { number })}
              required
              searchable
              disabled={disabled}
              placeholder={t("Select a reason")}
              maxMenuHeight={600}
              options={vatReasonOptions(line.vatReason).map((option) => ({
                ...option,
                label: t(option.label),
                description: t(option.description),
              }))}
              value={line.vatReason}
              onChange={(value) =>
                onChange({ vatReason: value, vatReasonText: "" })
              }
            />
          </label>
          {reason && showExplanation && (
            <>
              <label>
                {t("Explanation / legal basis")}
                {explanationRequired ? "" : t(" (optional)")}
                <input
                  aria-label={t("Line {number} VAT explanation", { number })}
                  required={explanationRequired}
                  disabled={disabled}
                  maxLength={500}
                  value={line.vatReasonText}
                  onChange={(e) => onChange({ vatReasonText: e.target.value })}
                />
              </label>
            </>
          )}
        </div>
      )}
    </div>
  );
}
