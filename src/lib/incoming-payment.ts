/**
 * @file Decide how an incoming bank credit can be matched. The drawer owns
 * the inputs and files. Only vault/bank-sales.ts can apply a proposed command.
 */

import { parseInteractiveAmount, type BankTransaction } from "./bank";
import { externalInvoiceSchema, type IncomeType } from "./external-invoice";
import { bankBalances, invoiceBalances, type Finance } from "./ledger";
import {
  checkSettlement,
  conversionTerms,
  type ConversionDraft,
} from "./payment-conversion";
import { taxSettingsOn } from "./profile-history";
import type { BankRequest } from "./vault/bank-commands";

/**
 * Prefer the statement's original amount and currency when present. Seed VAT status
 * from the booking day, leaving the invoice and service dates for review.
 */
export function newExternalBill(row: BankTransaction, data: Finance) {
  const currency = row.original?.currency ?? row.currencyCode;
  return {
    number: "",
    client: data.clients?.length ? "" : (row.counterparty ?? ""),
    date: "",
    serviceDate: "",
    status: taxSettingsOn(data, row.date).vatStatus,
    currency,
    kind: "" as IncomeType | "",
    total: row.original?.amount ?? row.amountMinor,
    vatMinor: null as number | null,
  };
}

export type ExternalBillDraft = ReturnType<typeof newExternalBill>;

/** Show only outstanding invoices, even when the drawer opened from an invoice. */
export function incomingOptions(data: Finance, row: BankTransaction) {
  const b = data.ledger;
  const { balance } = invoiceBalances(b);
  const invoices = data.invoices
    .map((i) => ({ ...i, ...balance(i.id, i.total) }))
    .filter((i) => i.outstanding > 0);
  const available = row.amountMinor - (bankBalances(b).get(row.id) ?? 0);
  return { invoices, available };
}

type PaymentInput = {
  id: string;
  date: string;
  inputs: ReadonlyMap<string, string>;
  adjust: boolean;
  flatFee: number;
  conversion: ConversionDraft;
  external: boolean;
  bill: ExternalBillDraft;
  totalValid: boolean;
  vatValid: boolean;
};

/**
 * Resolve the preview and the command together. A partial credit may be
 * allocated in EUR. Full receipts must explain the entire statement credit,
 * including any fee, and cannot settle a partly paid invoice.
 */
export function incomingPayment(
  data: Finance,
  row: BankTransaction,
  { invoices, available }: ReturnType<typeof incomingOptions>,
  {
    id,
    date,
    inputs,
    adjust,
    flatFee,
    conversion,
    external,
    bill,
    totalValid,
    vatValid,
  }: PaymentInput,
) {
  const parts = Array.from(inputs, ([invoiceId, value]) => ({
    invoiceId,
    amount: parseInteractiveAmount(value, "EUR") ?? 0,
  }));
  const left = available - parts.reduce((n, p) => n + p.amount, 0);
  const parsed = external ? externalInvoiceSchema.safeParse(bill) : undefined;
  const duplicate =
    external &&
    data.invoices.some(
      (i) => i.number.trim().toLowerCase() === bill.number.trim().toLowerCase(),
    );
  const invoice = external
    ? { ...bill, id: "", outstanding: bill.total, received: 0 }
    : invoices.find((i) => i.id === id);
  const same = invoice?.currency === row.currencyCode;
  const fx =
    invoice && !same
      ? conversionTerms(
          row,
          { currency: invoice.currency, total: totalValid ? invoice.total : 0 },
          conversion,
        )
      : null;
  const fee = fx?.fee ?? flatFee;
  const unit = fx?.unit ?? row.currencyCode;
  const rate = fx?.rate ?? "1";
  const check =
    invoice && (!fx || fx.ready) && (!external || totalValid)
      ? checkSettlement(row, invoice, { rate, fee, unit })
      : undefined;
  const conflicting =
    (!external || (invoice?.total ?? 0) > 0) && !!check?.conflict;
  const simple =
    !external && same && row.currencyCode === "EUR" && !adjust && !row.original;
  const others = invoices.filter(
    (i) => i.currency === "EUR" && !inputs.has(i.id),
  );
  const validParts =
    left >= 0 &&
    parts.length > 0 &&
    parts.every(
      (p) =>
        p.amount > 0 &&
        p.amount <=
          (invoices.find((i) => i.id === p.invoiceId)?.outstanding ?? 0),
    );

  const revision = data.ledger.revision;
  let command:
    Extract<BankRequest, { action: "allocate" | "receipt" }> | undefined;
  if (simple) {
    if (date && validParts)
      command = { action: "allocate", bankId: row.id, date, revision, parts };
  } else if (
    invoice &&
    (!external || (parsed?.success && !duplicate && totalValid && vatValid)) &&
    invoice.received === 0 &&
    available === row.amountMinor &&
    date &&
    (!fx || (fx.ready && conversion.date >= date && !!fx.source.trim())) &&
    check &&
    !check.mismatch &&
    !conflicting
  ) {
    command = {
      action: "receipt",
      revision,
      bankId: row.id,
      ...(external ? { external: parsed?.data } : { invoiceId: id }),
      date,
      conversionDate: fx ? conversion.date : date,
      rate,
      ...(fx && { rateMethod: fx.method }),
      source: fx?.source ?? row.account,
      fee: fx?.unknown ? null : fee,
      feeCurrency: unit,
      // The settlement rate explains this credit. Income and VAT valuations are
      // separate decisions made in tax review.
      valuations: [],
    };
  }
  return {
    command,
    duplicate,
    invoice,
    same,
    fx,
    fee,
    unit,
    rate,
    result: check?.result,
    conflicting,
    simple,
    parts,
    others,
    left,
    validParts,
  };
}
