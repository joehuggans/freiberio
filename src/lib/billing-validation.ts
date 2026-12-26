/**
 * @file Business profile inputs for workspace settings. Section saves and older
 * whole-profile submissions share the same conversion from a displayed rate to stored
 * minor units.
 */

import { numberingSchema, logoSchema } from "./invoice-number";
import { z } from "zod";
import type { BusinessProfile } from "./types";
import type { ProfileSection } from "./routes";
import {
  countryCodes,
  currencyCodes,
  parseHourlyRate,
  validIban,
  vatFrequencies,
} from "./billing";

const text = (max: number) => z.string().trim().max(max);

export const billingAddressShape = {
  addressLine1: text(200),
  addressLine2: text(200),
  postalCode: text(20),
  city: text(100),
  countryCode: text(2)
    .toUpperCase()
    .refine((value) => countryCodes.includes(value), "Select a country."),
};

export const currencySchema = z.enum(currencyCodes);
export const monetaryRateSchema = z
  .object({ currencyCode: currencySchema, hourlyRate: z.string() })
  .transform(({ currencyCode, hourlyRate }, ctx) => {
    try {
      return {
        currencyCode,
        hourlyRateMinor: parseHourlyRate(hourlyRate, currencyCode),
      };
    } catch (error) {
      ctx.addIssue({ code: "custom", message: (error as Error).message });
      return z.NEVER;
    }
  });

export const emptyBusinessProfile: BusinessProfile = {
  legalName: "",
  tradingName: "",
  email: "",
  phone: "",
  addressLine1: "",
  addressLine2: "",
  postalCode: "",
  city: "",
  countryCode: "DE",
  taxNumber: "",
  vatId: "",
  vatStatus: "NOT_SET",
  vatFrequency: "NOT_SET",
  accountHolder: "",
  iban: "",
  bic: "",
  currencyCode: "GBP",
  defaultHourlyRateMinor: null,
  paymentTermsDays: 14,
};

const profileInputs = {
  details: z.strictObject({
    legalName: text(200).min(1, "Enter your full legal name."),
    tradingName: text(200),
    email: text(254).refine(
      (v) => !v || z.email().safeParse(v).success,
      "Enter a valid email address.",
    ),
    phone: text(50),
    ...billingAddressShape,
    countryCode: z.literal("DE").default("DE"),
  }),
  tax: z.strictObject({
    taxNumber: text(50),
    vatId: text(50),
    vatStatus: z.enum(["NOT_SET", "REGULAR", "SMALL_BUSINESS", "OTHER_EXEMPT"]),
    vatFrequency: z.enum(vatFrequencies),
  }),
  payment: z.strictObject({
    accountHolder: text(200),
    iban: text(50)
      .transform((v) => v.replace(/\s/g, "").toUpperCase())
      .refine(
        (v) => !v || validIban(v),
        "Check the IBAN, including its check digits.",
      ),
    bic: text(20)
      .transform((v) => v.replace(/\s/g, "").toUpperCase())
      .refine(
        (v) => !v || /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v),
        "Enter an 8 or 11 character BIC.",
      ),
  }),
  billing: z.strictObject({
    numbering: numberingSchema.optional(),
    logo: logoSchema.or(z.literal("")).optional(),
    currencyCode: currencySchema,
    defaultHourlyRate: z.string(),
    paymentTermsDays: z.number().int().min(0).max(365),
  }),
} satisfies Record<ProfileSection, z.ZodObject>;

/**
 * Attach parsing errors to the editable rate field. Only a successful parse produces
 * the persisted defaultHourlyRateMinor value.
 */
function withDefaultRate<T extends z.infer<typeof profileInputs.billing>>(
  { defaultHourlyRate, ...profile }: T,
  ctx: z.RefinementCtx,
) {
  try {
    return {
      ...profile,
      defaultHourlyRateMinor: parseHourlyRate(
        defaultHourlyRate,
        profile.currencyCode,
      ),
    };
  } catch (error) {
    ctx.addIssue({
      code: "custom",
      path: ["defaultHourlyRate"],
      message: (error as Error).message,
    });
    return z.NEVER;
  }
}

export const profileSectionSchema = z.object(profileInputs).keyof();
export const profileSectionSchemas = {
  ...profileInputs,
  billing: profileInputs.billing.transform(withDefaultRate),
};

/**
 * Return the form keys before transformation so the editor can select the fields
 * owned by a section.
 */
export function profileFieldNames(section: ProfileSection) {
  return profileInputs[section].keyof().options;
}

/** Keep compatibility with whole-profile saves from older forms. */
export const businessProfileSchema = z
  .object({
    ...profileInputs.details.shape,
    ...profileInputs.tax.shape,
    ...profileInputs.billing.shape,
    ...profileInputs.payment.shape,
    vatFrequency: profileInputs.tax.shape.vatFrequency.optional(),
  })
  .transform(withDefaultRate);
