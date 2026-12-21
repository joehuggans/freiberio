import { parse } from "csv-parse/browser/esm/sync";
import { z } from "zod";
import { currencyCodes, type CurrencyCode } from "./billing";
import { parseBankAmount, statementRowSchema, type StatementRow } from "./bank";

export type Statement = { headers: string[]; rows: string[][] };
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
} as const;
export type Column = keyof typeof columnLabels;
export type Mapping = Record<Column, number> & {
  split: boolean;
  currencyCode: CurrencyCode;
  decimal: "." | ",";
  monthFirst: boolean;
};
export function suggestMapping({ headers, rows }: Statement): Mapping {
  const find = (regex: RegExp) => {
    const matches = headers.flatMap((h, i) =>
      regex.test(h.trim()) ? [i] : [],
    );
    return matches.length === 1 ? matches[0] : -1;
  };
  const amount = find(/^(amount|betrag|umsatz|value|signed amount)$/i);
  const debit = find(/^(debit|soll|money out|belastung)$/i);
  const credit = find(/^(credit|haben|money in|gutschrift)$/i);
  const sample = rows
    .slice(0, 20)
    .flatMap((r) => [r[amount], r[credit], r[debit]])
    .find(Boolean);
  const description = find(
    /^(description|beschreibung|verwendungszweck|buchungstext|details|memo|payee)$/i,
  );
  const reference = find(/^(payment reference|reference|referenz)$/i);
  return {
    date: find(
      /^(date|booking date|transaction date|datum|buchungstag|buchungsdatum)$/i,
    ),
    description: description < 0 ? reference : description,
    currency: find(
      /^(currency|currency code|währung|waehrung|währungskennzeichen)$/i,
    ),
    reference: description < 0 ? -1 : reference,
    counterparty: find(/^(counterparty|supplier|partner|zahlungspartner)$/i),
    original: find(/^(original amount|originalbetrag)$/i),
    originalCurrency: find(/^(original currency|originalwährung)$/i),
    rate: find(/^(exchange rate|wechselkurs)$/i),
    fee: find(/^(fee|gebühr)$/i),
    feeCurrency: find(/^(fee currency|gebührenwährung)$/i),
    externalId: find(
      /^(transaction id|transaktions-id|transaktionsnummer|id|transferwise id)$/i,
    ),
    amount,
    debit,
    credit,
    split: amount < 0 && (debit >= 0 || credit >= 0),
    currencyCode: "EUR",
    monthFirst: false,
    decimal: sample && /,\d{1,2}$/.test(sample) ? "," : ".",
  };
}

function bookingDate(value: string, monthFirst: boolean) {
  const parts = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(value);
  if (!parts) return value;
  return [
    parts[3],
    parts[monthFirst ? 1 : 2].padStart(2, "0"),
    parts[monthFirst ? 2 : 1].padStart(2, "0"),
  ].join("-");
}

const currencySchema = z.enum(currencyCodes);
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
  const required = [date, description, ...(split ? [debit, credit] : [amount])];
  const selected = [
    ...required,
    currency,
    externalId,
    mapping.counterparty,
    mapping.original,
    mapping.originalCurrency,
    mapping.reference,
    mapping.fee,
    mapping.feeCurrency,
    mapping.rate,
  ].filter((i) => i >= 0);
  if (required.includes(-1) || new Set(selected).size !== selected.length)
    throw new Error("Choose a different column for each required field.");
  const rows: StatementRow[] = [];
  for (const [index, fields] of statement.rows.entries()) {
    const cell = (i: number) => fields[i]?.trim() ?? "";
    const code = currencySchema.safeParse(
      currency < 0 ? mapping.currencyCode : cell(currency).toUpperCase(),
    );
    if (!code.success)
      return { invalid: index + 2, field: "Currency" as const };
    const number = (i: number) => parseBankAmount(cell(i), code.data, decimal);
    let amountMinor = number(amount);
    if (split) {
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
    const row = statementRowSchema.safeParse({
      ...(cell(mapping.reference)
        ? { reference: cell(mapping.reference) }
        : {}),
      ...(cell(mapping.counterparty)
        ? { counterparty: cell(mapping.counterparty) }
        : {}),
      ...(cell(mapping.rate)
        ? { rate: cell(mapping.rate).replace(",", ".") }
        : {}),
      ...(cell(mapping.original)
        ? { original: extraAmount(mapping.original, mapping.originalCurrency) }
        : {}),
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
  return { rows };
}
