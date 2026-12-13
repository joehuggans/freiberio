"use client";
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
  // Show a previously saved percentage without allowing arbitrary new rates.
  const rateOptions = vatRateOptions.some((option) => option.value === line.vatRate)
    ? vatRateOptions
    : [...vatRateOptions, { value: line.vatRate, label: `${line.vatRate}% (saved rate)` }];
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
          VAT rate
          <SelectField
            aria-label={`Line ${number} VAT rate`}
            value={line.vatRate}
            options={rateOptions}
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
            Why is there no VAT on this item?
            <SelectField
              aria-label={`Line ${number} no-VAT reason`}
              required
              searchable
              disabled={disabled}
              placeholder="Select a reason"
              maxMenuHeight={600}
              options={vatReasonOptions(line.vatReason)}
              value={line.vatReason}
              onChange={(value) =>
                onChange({ vatReason: value, vatReasonText: "" })
              }
            />
          </label>
          {reason && showExplanation && (
            <>
              <label>
                Explanation / legal basis
                {explanationRequired ? "" : " (optional)"}
                <input
                  aria-label={`Line ${number} VAT explanation`}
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
