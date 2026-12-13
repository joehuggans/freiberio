export type VatInput = {
  vatRate: string;
  vatReason: string;
  vatReasonText: string;
};

// Supported choices in the editor; stored numeric rates also support historical/future values.
// A draft stores the numeric rate and reason text, never a live reference to these options.
export const vatRateOptions = [
  { value: "", label: "Not set yet" },
  { value: "0", label: "0%" },
  { value: "7", label: "7%" },
  { value: "19", label: "19%" },
];
export const vatReasons = [
  {
    // Historical key retained so saved draft classifications remain compatible.
    value: "OUTSIDE_GERMANY",
    label: "This is an export outside of the EU.",
    help: "For qualifying services to businesses outside the EU. The place of supply must be outside Germany.",
  },
  {
    value: "REVERSE_CHARGE_EU",
    label: "Reverse charge — EU services",
    help: "The business customer in another EU country accounts for VAT. The invoice needs a reverse-charge notice.",
  },
  {
    value: "REVERSE_CHARGE_DOMESTIC",
    label: "Reverse charge — Germany",
    help: "The customer in Germany owes the VAT under § 13b UStG. Only applies to qualifying transactions.",
  },
  {
    value: "SMALL_BUSINESS",
    label: "Small business exemption (§ 19 UStG)",
    help: "For supplies covered by the Kleinunternehmer exemption under § 19 UStG.",
  },
  {
    value: "EXEMPT",
    label: "VAT-exempt service (§ 4 UStG)",
    help: "For specific exempt services, such as qualifying medical or educational work. Identify the exemption below.",
  },
  {
    value: "ZERO_RATED",
    label: "Statutory zero-rated supply",
    help: "Use only where the law sets a 0% rate. This differs from an exemption or a service taxable outside Germany.",
  },
  {
    value: "OTHER",
    label: "Other no-VAT reason",
    help: "Describe the reason and applicable basis for charging no VAT.",
  },
] as const;
export type VatReason = (typeof vatReasons)[number]["value"];

// Keep older saved reasons readable/editable without offering uncommon cases on new lines.
export function vatReasonOptions(currentReason = "") {
  return vatReasons
    .filter(
      ({ value }) =>
        (value !== "ZERO_RATED" && value !== "OTHER") ||
        value === currentReason,
    )
    .map(({ value, label, help }) => ({ value, label, description: help }));
}

export function parseVatRate(value: string): number | null {
  const text = value.trim().replace(",", ".");
  if (!text) return null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text))
    throw new Error(
      "Enter a VAT percentage from 0 to 100, with up to 2 decimal places.",
    );
  const [whole, fraction = ""] = text.split(".");
  const basisPoints = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (basisPoints > 10000) throw new Error("VAT cannot exceed 100%.");
  return basisPoints;
}
export function vatRateInput(basisPoints: number | null): string {
  return basisPoints == null
    ? ""
    : (basisPoints / 100).toFixed(2).replace(/\.?0+$/, "");
}
export function isZeroVat(value: string) {
  try {
    return parseVatRate(value) === 0;
  } catch {
    return false;
  }
}
export function calculateVat(netMinor: number, input: VatInput) {
  const vatRateBasisPoints = parseVatRate(input.vatRate);
  if (vatRateBasisPoints == null)
    return {
      vatRateBasisPoints: null,
      vatReasonCode: null,
      vatReasonText: "",
      vatAmountMinor: null,
    };
  const reason = vatReasons.find((reason) => reason.value === input.vatReason);
  if (vatRateBasisPoints === 0 && !reason)
    throw new Error("Choose why no VAT is charged for every 0% line.");
  const explanation = input.vatReasonText.trim();
  if (
    vatRateBasisPoints === 0 &&
    (reason?.value === "OTHER" ||
      reason?.value === "EXEMPT" ||
      reason?.value === "ZERO_RATED") &&
    !explanation
  )
    throw new Error(
      "Add an explanation or legal basis for the selected no-VAT reason.",
    );
  const vatAmountMinor = Number(
    (BigInt(netMinor) * BigInt(vatRateBasisPoints) + 5000n) / 10000n,
  );
  return {
    vatRateBasisPoints,
    vatReasonCode: vatRateBasisPoints === 0 ? reason!.value : null,
    vatReasonText: vatRateBasisPoints === 0 ? explanation || reason!.label : "",
    vatAmountMinor,
  };
}
