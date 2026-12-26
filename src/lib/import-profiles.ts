/**
 * @file Persist reusable CSV settings against bank accounts in the ledger. Named
 * headers survive column reordering. bank-csv.ts needs positional indices for the
 * current file.
 */

import { z } from "zod";
import { currencyCodes, type CurrencyCode } from "./billing";

export const columnLabels = {
  date: "Booking date",
  description: "Description",
  amount: "Signed amount",
  credit: "Credit (money in)",
  debit: "Debit (money out)",
  currency: "Currency column",
  reference: "Payment reference",
  counterparty: "Counterparty",
  original: "Original amount",
  originalCurrency: "Original currency",
  rate: "Exchange rate",
  fee: "Fee",
  feeCurrency: "Fee currency",
  externalId: "Transaction ID (optional)",
  sourceAmount: "Source amount",
  sourceCurrency: "Source currency",
  targetAmount: "Target amount",
  targetCurrency: "Target currency",
  direction: "Direction",
  status: "Status",
} as const;

export type Column = keyof typeof columnLabels;

export const columns = Object.keys(columnLabels) as Column[];

export const headerKey = (name: string) =>
  name.trim().replace(/\s+/gu, " ").toLowerCase();

export const formats = {
  statement: "CSV statement",
  balance: "Wise balance statement",
  history: "Wise transaction history",
} as const;

export type Format = keyof typeof formats;

export const historyFields: Column[] = [
  "sourceAmount",
  "sourceCurrency",
  "targetAmount",
  "targetCurrency",
];

/**
 * Choose the necessary columns for a history export, a split debit/credit file or a
 * signed statement. Used by mapping and validation.
 */
export function requiredFields(history: boolean, split: boolean): Column[] {
  return [
    "date",
    "description",
    ...(history
      ? historyFields
      : split
        ? (["credit", "debit"] as const)
        : (["amount"] as const)),
  ];
}

const currency = z.enum(currencyCodes);
export const profileSettings = z
  .strictObject({
    name: z.string().trim().min(1).max(100),
    format: z.enum(["statement", "balance", "history"]),
    headers: z.partialRecord(
      z.enum(columns),
      z.string().trim().min(1).max(500),
    ),
    split: z.boolean(),
    monthFirst: z.boolean(),
    decimal: z.enum([".", ","]),
    currencyCode: currency,
    balance: currency.nullable(),
  })
  .refine((p) => {
    const names = Object.values(p.headers).map(headerKey);
    return (
      (p.format === "history") === !!p.balance &&
      new Set(names).size === names.length &&
      requiredFields(!!p.balance, p.split).every((key) => p.headers[key]) &&
      (!p.headers.original || !!p.headers.originalCurrency)
    );
  });
export const importProfileSchema = profileSettings.safeExtend({
  id: z.uuid(),
  accountId: z.uuid(),
});

export type ImportProfile = z.infer<typeof importProfileSchema>;

/**
 * Zero-based indices in the current file. A value of -1 indicates an unmapped field.
 */
export type Mapping = Record<Column, number> & {
  split: boolean;
  currencyCode: CurrencyCode;
  decimal: "." | ",";
  monthFirst: boolean;
  balance: CurrencyCode | null;
};

/**
 * Convert the selected indices to names. Reject blank or ambiguous headers that would
 * prevent a later import from finding the same columns.
 */
export function profileFromMapping(
  headers: string[],
  mapping: Mapping,
  format: Format,
  name: string,
) {
  const named: ImportProfile["headers"] = {};
  for (const key of columns) {
    if (mapping[key] < 0) continue;
    if (
      mapping.balance
        ? [
            "amount",
            "credit",
            "debit",
            "currency",
            "original",
            "originalCurrency",
            "rate",
          ].includes(key)
        : [
            ...historyFields,
            "direction",
            "status",
            ...(mapping.split ? ["amount"] : ["credit", "debit"]),
          ].includes(key)
    )
      continue;
    const header = headers[mapping[key]];
    if (
      !header?.trim() ||
      headers.filter((h) => headerKey(h) === headerKey(header)).length !== 1
    )
      throw new Error("Profiles need unique, non-empty column names.");
    named[key] = header;
  }
  const { split, currencyCode, monthFirst, decimal, balance } = mapping;
  return profileSettings.parse({
    name,
    format,
    headers: named,
    split,
    currencyCode,
    monthFirst,
    decimal,
    balance,
  });
}

/**
 * Resolve each saved name afresh. Report missing or repeated headers in issues and
 * leave those fields unassigned.
 */
export function applyProfile(profile: ImportProfile, headers: string[]) {
  const { split, currencyCode, monthFirst, decimal, balance } = profile;
  const mapping = {
    split,
    currencyCode,
    monthFirst,
    decimal,
    balance,
  } as Mapping;
  const issues: Column[] = [];
  for (const key of columns) {
    const name = profile.headers[key];
    const found = name
      ? headers.flatMap((h, i) => (headerKey(h) === headerKey(name) ? [i] : []))
      : [];
    mapping[key] = found.length === 1 ? found[0] : -1;
    if (name && found.length !== 1) issues.push(key);
  }
  return { mapping, issues };
}

/**
 * Only compare profiles within the same statement family. A single missing column can
 * be repaired, but never silently substituted (especially an ID).
 */
export function profileChoices(
  profiles: ImportProfile[],
  headers: string[],
  format: Format,
) {
  const options = profiles
    .filter((p) => p.format === format)
    .map((p) => ({ p, ...applyProfile(p, headers) }))
    .filter(({ p, issues }) => issues.length < Object.keys(p.headers).length)
    .sort((a, b) => a.issues.length - b.issues.length);
  const [first, second] = options;
  const suggested =
    first &&
    first.issues.length <= 1 &&
    first.issues.length !== second?.issues.length
      ? first.p
      : undefined;
  return { options, suggested };
}

export const profileChange = z.strictObject({
  id: z.uuid().optional(),
  settings: profileSettings,
});
