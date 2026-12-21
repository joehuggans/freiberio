"use client";
import { useLanguage } from "@/components/language-provider";
import {
  isZeroVat,
  vatRateOptions,
  vatReasons,
  vatReasonOptions,
} from "@/lib/vat";
import type { EditorLine } from "@/lib/invoices";
import { SelectField } from "./select-field";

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
      line.vatReasonText !== reason?.label &&
      !(
        line.vatReason === "OUTSIDE_GERMANY" &&
        line.vatReasonText === "Services taxable outside Germany"
      ));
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
