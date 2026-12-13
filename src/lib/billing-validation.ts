import { z } from "zod";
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

export const businessProfileSchema = z
  .object({
    legalName: text(200).min(
      1,
      "Enter your full legal name or registered business name.",
    ),
    tradingName: text(200),
    email: text(254).refine(
      (v) => !v || z.email().safeParse(v).success,
      "Enter a valid email address.",
    ),
    phone: text(50),
    ...billingAddressShape,
    countryCode: z.literal("DE").default("DE"),
    taxNumber: text(50),
    vatId: text(50),
    vatStatus: z.enum(["NOT_SET", "REGULAR", "SMALL_BUSINESS", "OTHER_EXEMPT"]),
    // Older open forms may omit this field; preserve the saved choice on update.
    vatFrequency: z.enum(vatFrequencies).optional(),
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
    currencyCode: currencySchema,
    defaultHourlyRate: z.string(),
    paymentTermsDays: z.number().int().min(0).max(365),
  })
  .transform(({ defaultHourlyRate, ...profile }, ctx) => {
    try {
      return {
        ...profile,
        defaultHourlyRateMinor: parseHourlyRate(
          defaultHourlyRate,
          profile.currencyCode,
        ),
      };
    } catch (error) {
      ctx.addIssue({ code: "custom", message: (error as Error).message });
      return z.NEVER;
    }
  });
