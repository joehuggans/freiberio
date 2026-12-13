"use client";
import { countryOptions } from "@/lib/billing";
import { SelectField } from "./select-field";

export type AddressValues = {
  addressLine1?: string;
  addressLine2?: string;
  postalCode?: string;
  city?: string;
  countryCode?: string;
};

export function AddressFields({
  values,
  disabled = false,
  showCountry = true,
  onChange,
}: {
  values: AddressValues;
  disabled?: boolean;
  showCountry?: boolean;
  onChange?: (key: keyof AddressValues, value: string) => void;
}) {
  const field = (
    key: keyof AddressValues,
    label: string,
    maxLength: number,
    autoComplete: string,
  ) => (
    <label key={key}>
      {label}
      <input
        name={key}
        maxLength={maxLength}
        autoComplete={autoComplete}
        disabled={disabled}
        {...(onChange
          ? {
              value: values[key] || "",
              onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                onChange(key, e.target.value),
            }
          : { defaultValue: values[key] || "" })}
      />
    </label>
  );
  return (
    <>
      {field("addressLine1", "Street address", 200, "address-line1")}
      {field("addressLine2", "Address line 2 (optional)", 200, "address-line2")}
      <div className="form-two billing-address-row">
        {field("postalCode", "Postal code", 20, "postal-code")}
        {field("city", "City", 100, "address-level2")}
      </div>
      {showCountry && (
        <label>
          Country
          <SelectField
            name="countryCode"
            aria-label="Country"
            searchable
            disabled={disabled}
            placeholder="Select a country"
            options={countryOptions}
            {...(onChange
              ? {
                  value: values.countryCode || "DE",
                  onChange: (value: string) => onChange("countryCode", value),
                }
              : { defaultValue: values.countryCode ?? "GB" })}
          />
        </label>
      )}
    </>
  );
}
