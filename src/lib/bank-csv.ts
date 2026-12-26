/**
 * @file Turn local CSV text into validated bank rows for bank.ts. A balance statement
 * gives signed bookings. A Wise history export needs a chosen balance and a direction
 * for each leg. See docs/CODEBASE_READING_GUIDE.md.
 */

import { parse } from "csv-parse/browser/esm/sync";
import { z } from "zod";
import { currencyCodes } from "./billing";
import { parseBankAmount, statementRowSchema, type StatementRow } from "./bank";

import {
  columnLabels,
  headerKey,
  requiredFields,
  type Mapping,
  type Format,
} from "./import-profiles";

export { columnLabels, type Mapping, type Column } from "./import-profiles";

export type Statement = { headers: string[]; rows: string[][] };

/**
 * Infer the delimiter from the header and bound the number and size of records.
 * Reject malformed input with a generic error so parser details cannot expose cell
 * contents.
 */
export function readStatement(text: string): Statement {
  const start = text.trimStart();
  const firstLine = start.split(/[\r\n]/, 1)[0];
  const delimiter = [",", ";", "\t"].sort(
    (a, b) => firstLine.split(b).length - firstLine.split(a).length,
  )[0];
  try {
    const [headers, ...rows]: string[][] = parse(start, {
      delimiter,
      bom: true,
      skip_empty_lines: true,
      trim: true,
      max_record_size: 32000,
      to: 10002,
    });
    if (
      rows.length > 0 &&
      rows.length <= 10000 &&
      headers.length >= 3 &&
      headers.length <= 100 &&
      !text.includes("\uFFFD") &&
      !text.includes("\0")
    )
      return { headers, rows };
  } catch {
    // Never display parser messages that could contain statement data.
  }
  throw new Error(
    "Choose a UTF-8 CSV with a header, 3–100 columns and up to 10,000 transactions.",
  );
}

/**
 * Infer the statement family from headers. The import dialog uses it to select
 * compatible profiles and decide whether to ask for a balance.
 */
export function detectFormat(headers: string[]): Format {
  const names = headers.map(headerKey);
  const has = (re: RegExp) => names.some((h) => re.test(h));
  const legs = names.filter((h) =>
    /^(source|target) (amount|currency)|^(ausgangs|ziel|quell)(betrag|währung)/.test(
      h,
    ),
  );
  if (
    legs.length >= 3 ||
    (legs.length >= 2 && has(/^(finished on|created on|direction|richtung)$/))
  )
    return "history";
  if (
    (has(/^(transferwise id|wise id|wise-id|transferwise-id)$/) ||
      (has(/^(running balance|laufender saldo)$/) &&
        has(
          /^(exchange from|exchange to|total fees|transaction details type)$/,
        ))) &&
    has(/^(date|datum|amount|betrag|currency|währung)$/)
  )
    return "balance";
  return "statement";
}

/**
 * Seed the editable mapping. Unrecognised columns stay unassigned until the user can
 * check them in the import preview.
 */
export function suggestMapping({ headers, rows }: Statement): Mapping {
  const names = headers.map(headerKey);
  const format = detectFormat(headers);
  const history = format === "history";

  /**
   * Prefer the candidate with the most usable cells. Return -1 for a repeated winning
   * header, even on fields where a tie between distinct headers is allowed.
   */
  function find(
    regex: RegExp,
    usable = (s: string) => !!s,
    exclude = -1,
    allowTie = false,
  ) {
    const matches = names.flatMap((h, i) =>
      i !== exclude && regex.test(h)
        ? [
            {
              i,
              score: rows.reduce((n, r) => n + Number(usable(r[i].trim())), 0),
            },
          ]
        : [],
    );
    matches.sort((a, b) => b.score - a.score);
    if (
      !matches.length ||
      (!allowTie && matches[1]?.score === matches[0].score) ||
      matches.some(
        ({ i }) => i !== matches[0].i && names[i] === names[matches[0].i],
      )
    )
      return -1;
    return matches[0].i;
  }
  const numeric = (s: string) => /^[+-]?\d[\d.,]*$/.test(s);
  const amount = find(/^(amount|betrag|umsatz|value|signed amount)$/, numeric);
  const debit = find(/^(debit|soll|money out|belastung)$/, numeric);
  const credit = find(/^(credit|haben|money in|gutschrift)$/, numeric);
  const sourceAmount = find(
    /^(source amount( \(after fees\))?|(?:ausgangs|quell)betrag.*)$/,
    numeric,
  );
  const targetAmount = find(
    /^(target amount( \(after fees\))?|zielbetrag.*)$/,
    numeric,
  );
  const sample = rows
    .flatMap((r) => [
      r[amount],
      r[credit],
      r[debit],
      r[targetAmount],
      r[sourceAmount],
    ])
    .find((s) => s && /[.,]\d{1,2}$/.test(s));
  const description = find(
    history
      ? /^(description|beschreibung|payment reference|reference|referenz|source name|target name|category|kategorie|note|notiz|name des empfängers|name des absenders|details|memo|verwendungszweck)$/
      : /^(description|beschreibung|verwendungszweck|buchungstext|details|memo|payee|reference|payment reference|referenz|merchant|händler)$/,
    undefined,
    -1,
    true,
  );
  const isoDate = z.iso.date();
  const date = find(
    /^(date|booking date|transaction date|datum|buchungstag|buchungsdatum|finished on|completed on|abgeschlossen am|erstellt am|created on|date time|timestamp)$/,
    (s) =>
      isoDate.safeParse(bookingDate(s, false)).success ||
      isoDate.safeParse(bookingDate(s, true)).success,
    -1,
    true,
  );
  const status = find(/^status$/);
  const finished = find(/^(finished on|completed on|abgeschlossen am)$/);
  return {
    date:
      history &&
      finished >= 0 &&
      rows.every(
        (r) =>
          r[finished]?.trim() ||
          (status >= 0 &&
            !/^(completed|abgeschlossen)$/i.test(r[status] ?? "")),
      )
        ? finished
        : date,
    description,
    currency: find(
      /^(currency|currency code|währung|waehrung|währungskennzeichen)$/,
    ),
    reference: find(
      /^(payment reference|reference|referenz)$/,
      undefined,
      description,
    ),
    counterparty: find(
      /^(counterparty|supplier|partner|zahlungspartner|payer name|payee name|merchant)$/,
      undefined,
      description,
    ),
    original: find(/^(original amount|originalbetrag)$/),
    originalCurrency: find(/^(original currency|originalwährung)$/),
    // Wise rates can describe the opposite leg and exceed the ledger's precision.
    rate: format === "statement" ? find(/^(exchange rate|wechselkurs)$/) : -1,
    fee: find(history ? /^(source fee amount|fee|gebühr)$/ : /^(fee|gebühr)$/),
    feeCurrency: find(
      history
        ? /^(source fee currency|fee currency|gebührenwährung)$/
        : /^(fee currency|gebührenwährung)$/,
    ),
    externalId: find(
      /^(transaction id|transaktions-id|transaktionsnummer|id|transferwise id|wise id|wise-id|transferwise-id)$/,
    ),
    sourceAmount,
    targetAmount,
    sourceCurrency: find(/^(source currency|ausgangswährung|quellwährung)$/),
    targetCurrency: find(/^(target currency|zielwährung)$/),
    direction: find(/^(direction|richtung)$/),
    status,
    amount,
    debit,
    credit,
    split: !history && amount < 0 && (debit >= 0 || credit >= 0),
    balance: null,
    currencyCode: "EUR",
    monthFirst: false,
    decimal: sample && /,\d{1,2}$/.test(sample) ? "," : ".",
  };
}

/**
 * Preserve the printed booking day. Converting a timestamp to the browser's time zone
 * could move a posting into a different reporting period.
 */
function bookingDate(value: string, monthFirst: boolean) {
  value = value.replace(
    /[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/,
    "",
  );
  const parts = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(value);
  if (!parts) return value;
  return [
    parts[3],
    parts[monthFirst ? 1 : 2].padStart(2, "0"),
    parts[monthFirst ? 2 : 1].padStart(2, "0"),
  ].join("-");
}

const currencySchema = z.enum(currencyCodes);

/**
 * List supported currencies seen on either side of history rows. A currency can
 * appear here even if no completed movement qualifies for import.
 */
export function statementBalances(statement: Statement, m: Mapping) {
  const found = new Set(
    statement.rows
      .flatMap((row) => [row[m.sourceCurrency], row[m.targetCurrency]])
      .map((v) => v?.trim().toUpperCase()),
  );
  return currencyCodes.filter((c) => found.has(c));
}

/**
 * History amounts are unsigned. A transfer to another person is not a credit to our
 * target balance. Only an internal conversion has both legs.
 */
function historyLeg(
  cell: (i: number) => string,
  m: Mapping,
  headers: string[],
) {
  const source = cell(m.sourceCurrency).toUpperCase(),
    target = cell(m.targetCurrency).toUpperCase();
  const direction = cell(m.direction).toUpperCase(),
    status = cell(m.status).toUpperCase();
  if (
    m.status >= 0 &&
    !["COMPLETED", "FINISHED", "SUCCESSFUL", "ABGESCHLOSSEN"].includes(status)
  )
    return null;
  const incoming = ["IN", "INCOMING", "CREDIT", "EINGEHEND"].includes(
    direction,
  );
  const outgoing = ["OUT", "OUTGOING", "DEBIT", "AUSGEHEND"].includes(
    direction,
  );
  const internal =
    [
      "NEUTRAL",
      "CONVERSION",
      "BALANCE_CONVERSION",
      "INTERNAL",
      "WECHSEL",
    ].includes(direction) || m.direction < 0;
  if (source !== m.balance && target !== m.balance) return null;
  if (!incoming && !outgoing && !internal)
    return { error: "Direction" as const };
  if (internal && source === target) return { error: "Direction" as const };
  const credit = target === m.balance && !outgoing;
  if (!credit && (source !== m.balance || incoming)) return null;
  const amount = parseBankAmount(
    cell(credit ? m.targetAmount : m.sourceAmount),
    m.balance!,
    m.decimal,
  );
  if (amount === null || amount <= 0) return { error: "Amount" as const };
  let gross = amount;
  // An "after fees" source column reports only the principal exchanged.
  // Reconstruct the full balance debit only when the fee is in that unit.
  if (
    !credit &&
    /after fees|nach gebühren/i.test(headers[m.sourceAmount]) &&
    cell(m.fee)
  ) {
    const fee = parseBankAmount(cell(m.fee), m.balance!, m.decimal);
    if (
      fee === null ||
      fee < 0 ||
      (fee &&
        cell(m.feeCurrency) &&
        cell(m.feeCurrency).toUpperCase() !== source)
    )
      return { error: "Fee" as const };
    gross += fee;
  }
  return {
    amount: credit ? amount : -gross,
    other:
      source === target
        ? undefined
        : credit
          ? [m.sourceAmount, m.sourceCurrency]
          : [m.targetAmount, m.targetCurrency],
  };
}

/**
 * Apply the reviewed mapping to a single account. Misconfiguration or an empty result
 * throws. A bad row returns its field and record number, counting the header as row
 * one, so the caller can stop the whole import.
 */
export function mapStatement(
  statement: Statement,
  mapping: Mapping,
  account: string,
) {
  const {
    date,
    description,
    amount,
    credit,
    debit,
    currency,
    externalId,
    split,
    monthFirst,
    decimal,
  } = mapping;
  const history = detectFormat(statement.headers) === "history";
  if (history && !mapping.balance)
    throw new Error("Choose the balance currency to import.");
  if (
    history &&
    ((mapping.status < 0 &&
      statement.headers.some((h) => headerKey(h) === "status")) ||
      (mapping.direction < 0 &&
        statement.headers.some((h) =>
          /^(direction|richtung)$/.test(headerKey(h)),
        )))
  )
    throw new Error(
      "Map the status and direction columns before importing activity.",
    );
  const required = requiredFields(!!mapping.balance, split).map(
    (key) => mapping[key],
  );
  const selected = [
    ...required,
    externalId,
    mapping.counterparty,
    mapping.reference,
    mapping.fee,
    mapping.feeCurrency,
    ...(mapping.balance
      ? [mapping.direction, mapping.status]
      : [currency, mapping.original, mapping.originalCurrency, mapping.rate]),
  ].filter((i) => i >= 0);
  if (required.some((i) => i < 0) || new Set(selected).size !== selected.length)
    throw new Error("Choose a different column for each required field.");
  const rows: StatementRow[] = [];
  for (const [index, fields] of statement.rows.entries()) {
    const cell = (i: number) => fields[i]?.trim() ?? "";
    const leg = mapping.balance
      ? historyLeg(cell, mapping, statement.headers)
      : undefined;
    // null excludes a history row from this balance. undefined means an
    // ordinary statement, whose amount already belongs to this account.
    if (leg === null) continue;
    if (leg?.error) return { invalid: index + 2, field: leg.error };
    const code = currencySchema.safeParse(
      mapping.balance ??
        (currency < 0 ? mapping.currencyCode : cell(currency).toUpperCase()),
    );
    if (!code.success)
      return { invalid: index + 2, field: "Currency" as const };
    const number = (i: number) => parseBankAmount(cell(i), code.data, decimal);
    let amountMinor = leg?.amount ?? number(amount);
    if (split && !leg) {
      const incoming = cell(credit) ? number(credit) : 0;
      const outgoing = cell(debit) ? number(debit) : 0;
      amountMinor =
        incoming === null ||
        outgoing === null ||
        incoming < 0 ||
        (incoming && outgoing)
          ? null
          : incoming - Math.abs(outgoing);
    }
    const extraAmount = (value: number, unit: number) => {
      const c = currencySchema.safeParse(
        cell(unit).toUpperCase() || (value === mapping.fee ? code.data : ""),
      );
      if (!c.success) return null;
      const amount = parseBankAmount(cell(value), c.data, decimal);
      return amount === null
        ? null
        : { currency: c.data, amount: Math.abs(amount) };
    };
    const [original, unit] = leg
      ? (leg.other ?? [-1, -1])
      : [mapping.original, mapping.originalCurrency];
    const row = statementRowSchema.safeParse({
      ...(cell(mapping.reference)
        ? { reference: cell(mapping.reference) }
        : {}),
      ...(cell(mapping.counterparty)
        ? { counterparty: cell(mapping.counterparty) }
        : {}),
      ...(!leg && cell(mapping.rate)
        ? { rate: cell(mapping.rate).replace(",", ".") }
        : {}),
      ...(cell(original) ? { original: extraAmount(original, unit) } : {}),
      ...(cell(mapping.fee)
        ? { fee: extraAmount(mapping.fee, mapping.feeCurrency) }
        : {}),
      account,
      date: bookingDate(cell(date), monthFirst),
      description: cell(description),
      currencyCode: code.data,
      externalId: cell(externalId),
      amountMinor,
    });
    if (!row.success) {
      const fields = {
        ...columnLabels,
        account: "Account name",
        accountId: "Bank account",
        amountMinor: "Amount",
        currencyCode: "Currency",
      } as const;
      return {
        invalid: index + 2,
        field: fields[row.error.issues[0].path[0] as keyof StatementRow],
      };
    }
    rows.push(row.data);
  }
  if (!rows.length)
    throw new Error(
      "No completed entries for this balance. Check the currency and direction.",
    );
  return { rows };
}

/**
 * A balance statement may identify both currencies without supplying the source
 * amount. This hint belongs only to preview, never to the saved row.
 */
export function conversionExample(
  file: Statement,
  rows: StatementRow[],
  indices: number[],
) {
  const balance = detectFormat(file.headers) === "balance";
  const headers = file.headers.map(headerKey);
  const from = headers.indexOf("exchange from"),
    to = headers.indexOf("exchange to");
  for (const index of indices) {
    const row = rows[index];
    const incoming = row.amountMinor > 0;
    let other = row.original?.currency;
    if (!other && balance && from >= 0 && to >= 0) {
      const fields = file.rows[index];
      if (
        fields[incoming ? to : from]?.trim().toUpperCase() === row.currencyCode
      )
        other = currencySchema.safeParse(
          fields[incoming ? from : to]?.trim().toUpperCase(),
        ).data;
    }
    if (other && other !== row.currencyCode)
      return {
        row,
        from: incoming ? other : row.currencyCode,
        to: incoming ? row.currencyCode : other,
      };
  }
}
