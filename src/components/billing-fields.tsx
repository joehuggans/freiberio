/**
 * @file Shared address inputs for client and business records. Use the same keys as
 * the billing validation schemas and store country codes independently of display
 * language.
 */

"use client";

import { useLanguage } from "@/components/language-provider";
import { SelectField } from "./select-field";

export type AddressValues = {
  addressLine1?: string;
  addressLine2?: string;
  postalCode?: string;
  city?: string;
  countryCode?: string;
};

/**
 * Use controlled values when the profile supplies onChange. Otherwise initialise the
 * client form's named inputs for submission via FormData.
 */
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
  const { t, countryOptions } = useLanguage();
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
      {field("addressLine1", t("Street address"), 200, "address-line1")}
      {field(
        "addressLine2",
        t("Address line 2 (optional)"),
        200,
        "address-line2",
      )}
      <div className="form-two billing-address-row">
        {field("postalCode", t("Postal code"), 20, "postal-code")}
        {field("city", t("City"), 100, "address-level2")}
      </div>
      {showCountry && (
        <label>
          {t("Country")}
          <SelectField
            name="countryCode"
            aria-label={t("Country")}
            searchable
            disabled={disabled}
            placeholder={t("Select a country")}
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
