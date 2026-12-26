/**
 * @file Apply invoice payments to the unlocked ledger. Plain EUR shares and
 * whole-invoice settlements share payment records but differ in fee and currency
 * handling. See docs/accounting.md and ledger-validation.ts.
 */

import { settlement } from "../exchange";
import { externalSale } from "../external-invoice";
import {
  bankBalances,
  draftOf,
  invoiceBalances,
  type BankSaveResult,
  type Ledger,
  type SalesInvoice,
} from "../ledger";
import { finance } from "../ledger-validation";
import { taxSettingsOn } from "../profile-history";
import type { BankCommand } from "./bank-commands";
import { archive, type BankWorkspace } from "./bank-ledger";
import {
  addPayment,
  detachPayments,
  reconcileInstalments,
  recordFee,
} from "./bank-payments";
import { invalid } from "./workspace";

type AllocationCommand = Extract<BankCommand, { action: "allocate" }>;
type ReceiptCommand = Extract<BankCommand, { action: "receipt" }>;
type ReversalCommand = Extract<BankCommand, { action: "reverse" }>;

/**
 * The invoice balance falls by the gross payment in invoice currency. The match
 * consumes only the net credit in the bank account's currency.
 */
function addInvoicePayment(
  ledger: Ledger,
  invoice: SalesInvoice,
  bankId: string,
  terms: { date: string; amount: number; bankAmount: number; rate: string },
) {
  const { date, amount, bankAmount, rate } = terms;
  const paymentId = crypto.randomUUID();
  addPayment(ledger, invoice.id, "invoice", {
    id: paymentId,
    method: "bank",
    currency: invoice.currency,
    amount,
    date,
    links: [
      { id: crypto.randomUUID(), paymentId, bankId, amount, bankAmount, rate },
    ],
  });
  return paymentId;
}

/**
 * Allocate one credit across distinct EUR invoices, allowing unpaid and unallocated
 * remainders. Reconcile instalment order only after all shares have been recorded.
 */
export function allocateInvoicePayments(
  data: BankWorkspace,
  command: AllocationCommand,
): BankSaveResult {
  const { ledger } = data;
  const row = data.transactions.find((entry) => entry.id === command.bankId);
  // Only a plain EUR credit can be split. There is no rule for sharing
  // a conversion difference or a fee among multiple invoices.
  if (!row || row.currencyCode !== "EUR" || row.fee?.amount || row.original)
    invalid("Check payment amounts, document links and classifications.");

  let remaining = row.amountMinor - (bankBalances(ledger).get(row.id) ?? 0);
  const { balance } = invoiceBalances(ledger);
  const invoices = new Map(
    finance(data).invoices.map((invoice) => [invoice.id, invoice]),
  );
  for (const { invoiceId, amount } of command.parts) {
    const invoice = invoices.get(invoiceId);
    if (
      !invoice ||
      invoice.currency !== "EUR" ||
      amount > balance(invoiceId, invoice.total).outstanding ||
      amount > remaining
    )
      invalid("Check payment amounts, document links and classifications.");

    // balance() describes the ledger before this loop. Disallow a second
    // part for the same invoice from spending that opening balance again.
    invoices.delete(invoiceId);
    remaining -= amount;
    const paymentId = addInvoicePayment(ledger, invoice, row.id, {
      date: command.date,
      amount,
      bankAmount: amount,
      rate: "1",
    });
    // Even a plain EUR share needs a conversion record. It holds the
    // independent tax confirmation and, when applicable, the VAT date.
    ledger.conversions.push({
      id: crypto.randomUUID(),
      paymentId,
      feeExpense: null,
      confirmed: false,
      vatDate: null,
      date: command.date,
      rate: "1",
      fee: 0,
      feeCurrency: "EUR",
      source: row.account,
      valuations: [],
    });
  }

  reconcileInstalments(
    ledger,
    new Set(command.parts.map((part) => part.invoiceId)),
  );
  return { ok: true };
}

/**
 * Select an issued invoice or reconstruct an external sale identified by this
 * conversion. Reject a second invoice identity, a duplicate external number or an
 * unrelated attachment.
 */
function resolveReceiptInvoice(
  invoices: SalesInvoice[],
  { external, invoiceId, documents }: ReceiptCommand,
  conversionId: string,
) {
  if (!external) {
    if (documents.length) invalid("Invalid request.");
    return invoices.find(
      (invoice) => !invoice.external && invoice.id === invoiceId,
    );
  }

  if (
    invoiceId !== undefined ||
    documents.some(
      (document) =>
        document.id !== external.documentId || document.type !== "pdf",
    )
  )
    invalid("Invalid request.");
  if (
    invoices.some(
      (invoice) =>
        invoice.number.trim().toLowerCase() === external.number.toLowerCase(),
    )
  )
    invalid(
      "This invoice number is already recorded. Check the original payment or match the existing invoice.",
    );

  // finance() reconstructs this sale from the conversion after reload.
  // Its identity must survive without issuing a local invoice.
  return externalSale(conversionId, external);
}

/**
 * Settle one fully outstanding invoice against an exact net credit. Payment date
 * drives instalments, conversion date drives the fee, and the VAT date awaits review.
 * @throws DataError if the invoice is unavailable or the net settlement differs from
 * the statement.
 */
export function recordInvoiceReceipt(
  data: BankWorkspace,
  command: ReceiptCommand,
): BankSaveResult {
  const { ledger } = data;
  const books = finance(data);
  const conversionId = crypto.randomUUID();
  const row = data.transactions.find((entry) => entry.id === command.bankId);
  const invoice = resolveReceiptInvoice(books.invoices, command, conversionId);
  if (
    !invoice ||
    !row ||
    row.amountMinor <= 0 ||
    invoiceBalances(ledger).balance(invoice.id, invoice.total).outstanding !==
      invoice.total
  )
    invalid("Choose an outstanding issued invoice.");

  // An unknown fee uses a provisional net rate. Use zero only for this
  // equality check and preserve null below so tax confirmation stays blocked.
  const { external, rate, rateMethod, fee, feeCurrency, conversionDate } =
    command;
  const result = settlement(
    invoice.total,
    invoice.currency,
    row.currencyCode,
    rate,
    fee ?? 0,
    feeCurrency,
  );
  if (result.net !== row.amountMinor)
    invalid("The net payment must equal the bank credit.");

  if (external) ledger.documents.push(...command.documents);
  const paymentId = addInvoicePayment(ledger, invoice, row.id, {
    date: command.date,
    amount: invoice.total,
    bankAmount: row.amountMinor,
    rate,
  });
  const feeExpense = recordFee(
    ledger,
    taxSettingsOn(books, conversionDate).vatStatus,
    conversionDate,
    command,
    row.account,
    invoice.number,
  );
  ledger.conversions.push({
    id: conversionId,
    ...(external ? { external } : {}),
    paymentId,
    feeExpense,
    confirmed: false,
    vatDate: null,
    date: conversionDate,
    rate,
    ...(rateMethod && { rateMethod }),
    fee,
    feeCurrency,
    source: command.source,
    valuations: command.valuations,
  });

  if (fee === null)
    return {
      ok: true,
      notice: "Payment recorded. Check the fee later under Taxes → Tax review.",
    };
  if (external || invoice.currency !== row.currencyCode)
    return { ok: true, continueBank: row.id };
  return { ok: true };
}

/**
 * Clear the rule and confirmation for subsequent allocations to this invoice in
 * stored order. Call before removing the allocation that anchors the search.
 */
function reopenLaterInstalments(ledger: Ledger, paymentId: string) {
  // Detaching first would lose the payment's position. Only later shares
  // of this invoice can inherit a different rounding cent after reversal.
  const { allocations } = ledger;
  const position = allocations.findIndex(
    (entry) => entry.paymentId === paymentId,
  );
  const laterPayments = new Set(
    allocations
      .slice(position + 1)
      .filter(
        (entry) =>
          entry.kind === "invoice" &&
          entry.target === allocations[position].target,
      )
      .map((entry) => entry.paymentId),
  );
  // Reversal writes one history entry. Unlike reordering on an edit,
  // it has no separate "reopen" entries for these later payments.
  for (const sale of ledger.conversions) {
    if (!laterPayments.has(sale.paymentId)) continue;
    sale.confirmed = false;
    sale.rule = null;
  }
}

/**
 * Release one sale's match and linked transfer classifications. Remove the payment
 * and any derived fee expense. A grouped credit needs an explicit payment ID.
 * Uploaded originals and statement rows survive.
 */
export function reverseInvoicePayment(
  ledger: Ledger,
  command: ReversalCommand,
): BankSaveResult {
  // A grouped credit is ambiguous without the individual payment ID.
  const links = ledger.matches.filter(
    (match) =>
      match.bankId === command.bankId &&
      (!command.paymentId || match.paymentId === command.paymentId),
  );
  if (links.length !== 1) invalid("Invalid request.");
  const [link] = links;
  const conversion = ledger.conversions.find(
    (sale) => sale.paymentId === link.paymentId,
  );
  if (!conversion) invalid("Invalid request.");

  const { paymentId, feeExpense } = conversion;
  const expense = ledger.expenses.find((entry) => entry.id === feeExpense);
  const fee = expense ? draftOf(ledger, expense) : null;
  const transfers = ledger.classifications.filter(
    (entry) => entry.conversionId === conversion.id,
  );
  ledger.classifications = ledger.classifications.filter(
    (entry) => entry.conversionId !== conversion.id,
  );
  archive(ledger, command.bankId, "reverse", {
    conversion,
    transfers,
    link,
    allocations: ledger.allocations.filter(
      (entry) => entry.paymentId === paymentId,
    ),
    payment: ledger.payments.find((entry) => entry.id === paymentId),
    fee,
  });

  // Release the dependent fee and transfer links together. Keep the
  // statement rows and any original documents for later reconciliation.
  reopenLaterInstalments(ledger, paymentId);
  detachPayments(
    ledger,
    new Set([paymentId, ...(fee?.payments.map((payment) => payment.id) ?? [])]),
  );
  ledger.expenses = ledger.expenses.filter((entry) => entry.id !== feeExpense);
  ledger.conversions = ledger.conversions.filter(
    (sale) => sale.id !== conversion.id,
  );
  return { ok: true, notice: "Invoice payment reversed." };
}
