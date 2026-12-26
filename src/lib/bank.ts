/**
 * @file Statement facts and duplicate checks shared by the import preview and
 * vault/bank-imports.ts. Amounts are signed minor units. Keep account identity
 * separate from display text. See docs/business-rules.md.
 */

import { rateSchema } from "./exchange";
import { z } from "zod";
import { currencyCodes, currencyDigits, type CurrencyCode } from "./billing";

// Even a full collection of 100,000 rows must sum to a safe integer.
export const maxBankAmount = 90_000_000_000;

/**
 * Validate one incoming row before assigning a local ID and version. Positive amounts
 * are credits. The optional original amount and fee carry their own currencies.
 */
export const statementRowSchema = z.strictObject({
  accountId: z.uuid().optional(),
  account: z.string().trim().min(1).max(100),
  date: z.iso.date(),
  description: z.string().trim().min(1).max(2000),
  currencyCode: z.enum(currencyCodes),
  amountMinor: z
    .int()
    .min(-maxBankAmount)
    .max(maxBankAmount)
    .refine((n) => n !== 0),
  reference: z.string().trim().max(250).optional(),
  counterparty: z.string().trim().max(250).optional(),
  original: z
    .strictObject({
      currency: z.enum(currencyCodes),
      amount: z.int().positive().max(maxBankAmount),
    })
    .optional(),
  fee: z
    .strictObject({
      currency: z.enum(currencyCodes),
      amount: z.int().nonnegative().max(maxBankAmount),
    })
    .optional(),
  rate: rateSchema.optional(),
  externalId: z.string().trim().max(200),
});

export type StatementRow = z.infer<typeof statementRowSchema>;

export const bankTransactionSchema = statementRowSchema.extend({
  id: z.uuid(),
  version: z.int().positive(),
});

export type BankTransaction = z.infer<typeof bankTransactionSchema>;

/**
 * Extract a display name only from recognised statement wording. The raw facts remain
 * available for details, duplicate checks and exports.
 */
export function statementParty(description: string, counterparty?: string) {
  const name = counterparty?.trim() || description;
  const card = /^(?:Kartentransaktion über [\d.,]+ [A-Z]{3} bei |Card transaction of [\d.,]+ [A-Z]{3} (?:issued by|at) )(.+)$/u;
  const transfer = /^(?:Einzahlung von (.+?) mit Referenz(?: .*|$)|Received money from (.+?) with reference(?: .*|$))$/u;
  const deposit = name.match(transfer);
  return (name.match(card)?.[1] || deposit?.[1] || deposit?.[2] || name).trim();
}

export const accountKey = (name: string) =>
  name.trim().replace(/\s+/gu, " ").toLowerCase();

export const accountSchema = z.strictObject({
  id: z.uuid(),
  name: statementRowSchema.shape.account,
});

export type BankAccount = z.infer<typeof accountSchema>;

/**
 * Index normalised account names for older rows. A null value means more than one ID
 * used that name. A missing key means no known account.
 */
export function accountLookup(accounts: BankAccount[]) {
  const names = new Map<string, string | null>();
  for (const { name, id } of accounts) {
    const key = accountKey(name);
    if (names.get(key) !== id) names.set(key, names.has(key) ? null : id);
  }
  return names;
}

/**
 * Scope the provider's transaction ID to one account. Rows without an external ID
 * need the separate pairing rules below.
 */
export function bankReference(row: StatementRow) {
  return JSON.stringify([
    row.accountId ?? accountKey(row.account),
    row.externalId,
  ]);
}

function purchaseKey(row: StatementRow) {
  return [
    row.accountId ?? accountKey(row.account),
    row.date,
    row.description,
    row.currencyCode,
    row.amountMinor,
  ];
}

function signature(row: StatementRow) {
  return JSON.stringify([
    ...purchaseKey(row),
    row.reference,
    row.counterparty,
    row.original?.amount,
    row.original?.currency,
    row.rate,
    row.fee?.amount,
    row.fee?.currency,
  ]);
}

export type PossibleDuplicate = { index: number; bankId: string };
export type ImportDecision = PossibleDuplicate & { choice: "skip" | "import" };

/**
 * Compare all ID policies at each strength before falling back to weaker evidence.
 * Distinct nonempty IDs never match. Each bucket is a stack so even a statement full
 * of identical purchases needs only linear passes.
 */
function pairRows(
  saved: BankTransaction[],
  incoming: number[],
  rows: StatementRow[],
  reserved: Set<string>,
) {
  const pairs = new Map<number, BankTransaction>();
  if (!incoming.length || !saved.length) return pairs;
  const withoutId = incoming.filter((i) => !rows[i].externalId);
  const withId = incoming.filter((i) => rows[i].externalId);
  const basic = (r: StatementRow) => JSON.stringify(purchaseKey(r));
  const keys = new Set(incoming.map((i) => basic(rows[i])));
  const candidates = saved.filter(
    (r) =>
      (!r.externalId || withoutId.length > 0) &&
      !reserved.has(r.id) &&
      keys.has(basic(r)),
  );
  const order = [...withoutId, ...withId];
  type Key = (row: StatementRow) => string | undefined;

  /**
   * Consume unmatched occurrences at one level of evidence. A row reserved in this
   * pass cannot be used again by a weaker comparison.
   */
  function pair(incomingKey: Key, savedKey = incomingKey) {
    if (pairs.size === incoming.length || pairs.size === candidates.length)
      return;
    const identified = new Map<string, BankTransaction[]>();
    const anonymous = new Map<string, BankTransaction[]>();
    for (let i = candidates.length - 1; i >= 0; i--) {
      const row = candidates[i];
      if (reserved.has(row.id)) continue;
      const k = savedKey(row);
      if (!k) continue;
      const groups = row.externalId ? identified : anonymous;
      const group = groups.get(k) ?? [];
      group.push(row);
      groups.set(k, group);
    }
    // Break ties in favour of identical ID-less repeats. An incoming ID
    // can otherwise only have been added to an ID-less saved purchase.
    for (const index of order) {
      if (pairs.has(index)) continue;
      const row = rows[index];
      const k = incomingKey(row);
      if (!k) continue;
      const match =
        anonymous.get(k)?.pop() ??
        (!row.externalId && identified.get(k)?.pop());
      if (match) {
        pairs.set(index, match);
        reserved.add(match.id);
      }
    }
  }
  const reference = (r: StatementRow) =>
    r.reference && JSON.stringify([...purchaseKey(r), r.reference]);
  const party = (r: StatementRow) =>
    r.counterparty && JSON.stringify([...purchaseKey(r), r.counterparty]);
  const referenceOnly = (r: StatementRow) =>
    r.counterparty ? undefined : reference(r);
  const partyOnly = (r: StatementRow) => (r.reference ? undefined : party(r));

  pair(signature);
  pair(
    (r) =>
      r.reference &&
      r.counterparty &&
      JSON.stringify([...purchaseKey(r), r.reference, r.counterparty]),
  );
  // A missing second field is stronger evidence than a contradictory one.
  pair(referenceOnly, reference);
  pair(reference, referenceOnly);
  pair(partyOnly, party);
  pair(party, partyOnly);
  pair(reference);
  pair(party);
  pair(basic);
  return pairs;
}

/**
 * Return new row indices, uncertain pairs for review and the count safe to skip. Each
 * previously imported occurrence can explain only one candidate in the pairing pass.
 * @throws If a name is ambiguous or a provider ID conflicts with the statement facts.
 */
export function previewImport(
  existing: BankTransaction[],
  rows: StatementRow[],
) {
  // Older import callers can supply a name only when it identifies one account.
  if (rows.some((r) => !r.accountId)) {
    const names = accountLookup(
      existing.flatMap((r) =>
        r.accountId ? [{ id: r.accountId, name: r.account }] : [],
      ),
    );
    existing = existing.map((r) =>
      r.accountId
        ? r
        : { ...r, accountId: names.get(accountKey(r.account)) ?? undefined },
    );
    rows = rows.map((r) => {
      if (r.accountId) return r;
      const id = names.get(accountKey(r.account));
      if (id === null) throw new Error("Choose the exact bank account.");
      return id ? { ...r, accountId: id } : r;
    });
  }
  const references = new Map<string, StatementRow | BankTransaction>();
  for (const row of existing)
    if (row.externalId) references.set(bankReference(row), row);
  // Reserve exact IDs across the entire file first. Otherwise a similar
  // row near the top could consume the saved match for a later exact ID.
  const reserved = new Set<string>();
  const incoming: number[] = [];
  rows.forEach((row, index) => {
    if (row.externalId) {
      const ref = bankReference(row);
      const previous = references.get(ref);
      if (previous) {
        if (signature(previous) !== signature(row))
          throw new Error(
            "The same transaction ID has different details. Check the account and ID column.",
          );
        if ("id" in previous) reserved.add(previous.id);
        return;
      }
      references.set(ref, row);
    }
    incoming.push(index);
  });

  const pairs = pairRows(existing, incoming, rows, reserved);
  const freshIndices: number[] = [];
  const possibleDuplicates: PossibleDuplicate[] = [];
  // At this point only an identical pair with no IDs is safe to skip
  // silently. A missing ID on one side leaves the decision to the user.
  for (const index of incoming) {
    const saved = pairs.get(index);
    const row = rows[index];
    if (!saved) freshIndices.push(index);
    else if (
      saved.externalId ||
      row.externalId ||
      signature(saved) !== signature(row)
    )
      possibleDuplicates.push({ index, bankId: saved.id });
  }
  return {
    freshIndices,
    possibleDuplicates,
    skipped: rows.length - freshIndices.length - possibleDuplicates.length,
  };
}

/**
 * Recalculate at write time. A decision only covers the exact pair reviewed.
 * @returns Indices in file order, or null if the review is stale or incomplete.
 */
export function resolvedImport(
  preview: ReturnType<typeof previewImport>,
  decisions: ImportDecision[],
) {
  if (decisions.length !== preview.possibleDuplicates.length) return null;
  const byIndex = new Map(decisions.map((d) => [d.index, d]));
  const indices = [...preview.freshIndices];
  for (const { index, bankId } of preview.possibleDuplicates) {
    const decision = byIndex.get(index);
    if (decision?.bankId !== bankId) return null;
    if (decision.choice === "import") indices.push(index);
  }
  return indices.sort((a, b) => a - b);
}

/**
 * Sum credits and absolute debits separately per currency. There is no conversion or
 * netting in the import summary.
 */
export function bankTotals(rows: StatementRow[]) {
  const totals = new Map<
    string,
    {
      currencyCode: StatementRow["currencyCode"];
      incoming: number;
      outgoing: number;
    }
  >();
  for (const { currencyCode, amountMinor } of rows) {
    const value = totals.get(currencyCode) ?? {
      currencyCode,
      incoming: 0,
      outgoing: 0,
    };
    if (amountMinor > 0) value.incoming += amountMinor;
    else value.outgoing -= amountMinor;
    totals.set(currencyCode, value);
  }
  return [...totals.values()].sort((a, b) =>
    a.currencyCode.localeCompare(b.currencyCode),
  );
}

const digits = new Map(currencyCodes.map((c) => [c, currencyDigits(c)]));

/**
 * Parse typed amounts in minor units. For currencies with fractional units, treat one
 * separator as decimal so excess precision cannot magnify a purchase. A pasted
 * currency must match. CSV callers specify the separator explicitly.
 */
export function parseInteractiveAmount(
  input: string,
  currency: CurrencyCode,
  mode: "amount" | "signed" | "percent" = "amount",
) {
  let text = input.trim().replace(/^−/, "-");
  if (mode !== "percent") {
    const prefix = new RegExp(`^([+-]?)${currency}\\s+`, "i");
    text = prefix.test(text)
      ? text.replace(prefix, "$1")
      : text.replace(new RegExp(`\\s+${currency}$`, "i"), "");
  }
  if (mode !== "signed" && /^[+-]/.test(text)) return null;
  const dot = text.lastIndexOf("."),
    comma = text.lastIndexOf(",");
  let decimal: "." | "," = dot > comma ? "." : ",";
  if (dot === -1 || comma === -1) {
    if (
      digits.get(currency) === 0 ||
      text.indexOf(decimal) !== text.lastIndexOf(decimal)
    )
      decimal = decimal === "." ? "," : ".";
  }
  const amount = parseBankAmount(text, currency, decimal);
  return mode === "percent" && amount !== null && amount > 10000
    ? null
    : amount;
}

/**
 * Parse a signed statement cell using the selected decimal mark and currency
 * precision. Return null for malformed grouping, excess precision or an out-of-range
 * amount.
 */
export function parseBankAmount(
  text: string,
  currency: CurrencyCode,
  decimal: "." | ",",
) {
  const precision = digits.get(currency)!;
  const [whole, fraction = "", extra] = text
    .trim()
    .replace(/^[+-]/, "")
    .split(decimal);
  const grouped =
    decimal === "." ? /^\d{1,3}(,\d{3})+$/ : /^\d{1,3}(\.\d{3})+$/;
  if (
    extra !== undefined ||
    (!/^\d+$/.test(whole) && !grouped.test(whole)) ||
    fraction.length > precision ||
    !/^\d*$/.test(fraction) ||
    text.trim().endsWith(decimal)
  )
    return null;
  const amount = Number(
    whole.replace(/[.,]/g, "") + fraction.padEnd(precision, "0"),
  );
  if (amount > maxBankAmount) return null;
  return text.trim().startsWith("-") ? -amount : amount;
}
