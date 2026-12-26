/**
 * @file Execute the activity half of an annual case through Practice. Both drivers
 * follow this sequence. Keep the expected journal in checks.ts so it cannot supply
 * command inputs.
 */

import { assetOptions, impact } from "../../src/lib/accounting";
import { emptyBusinessProfile } from "../../src/lib/billing-validation";
import { linesFromEntries, type DraftInvoice } from "../../src/lib/invoices";
import { rateFromAmounts, suggestedSaleRates } from "../../src/lib/exchange";
import { draftOf, newExpense, receiptOptional, type Receipt } from "../../src/lib/ledger";
import { invoicesRead } from "../../src/lib/vault/invoices";
import { Practice, requireStep, type Driver } from "./practice";
import { transferLegs } from "./calendar";
import type { Activity, Scenario } from "./scenario";

const decimal = (cents: number) => (cents / 100).toFixed(2);

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

function setup(book: Practice, { business, clients }: Scenario) {
  const { city, postalCode, name, street, taxNumber, hourlyRate } = business;
  const address = { city, postalCode, countryCode: "DE" };
  book.save("business-profile", {
    ...emptyBusinessProfile, ...address, legalName: name, addressLine1: street, taxNumber, vatId: business.vatId ?? "",
    currencyCode: business.billingCurrency, defaultHourlyRate: decimal(hourlyRate),
    vatStatus: business.vatStatus.toUpperCase(), vatFrequency: business.vatFrequency.toUpperCase(),
  });
  for (const client of clients) {
    book.save("workspace", {
      action: "save-client", name: client.name, billingName: client.name, countryCode: client.countryCode,
      addressLine1: client.street, vatId: client.vatId ?? "", city: client.city ?? city, postalCode: client.postalCode ?? postalCode,
      billingCurrency: business.billingCurrency, hourlyRate: decimal(hourlyRate),
    });
    book.save("workspace", {
      action: "save-project", clientId: book.data.clients.at(-1)!.id, name: client.project, billable: true,
    });
  }
}

/**
 * Encode a fictional EUR booking as semicolon-delimited CSV for the real statement
 * parser.
 */
export function statementRow(date: string, description: string, amount: number, reference?: string) {
  const quoted = '"' + description.replaceAll('"', '""') + '"';
  const columns = [date, quoted, decimal(amount), "EUR"];
  if (reference !== undefined) columns.push(reference);
  return columns.join(";");
}

type Purchase = Extract<Activity, { action: "purchase" }>;
type Bill = { purchase: Purchase; file?: Receipt };

async function prepareBill(book: Practice, purchase: Purchase): Promise<Bill> {
  if (!purchase.receipt) return { purchase };
  const { at, reference, supplier, category, net, vat } = purchase;
  const xml = '<bill id="' + reference + '" date="' + day(at) + '" currency="EUR">' +
    '<supplier>' + supplier.replaceAll("&", "&amp;").replaceAll("<", "&lt;") + '</supplier>' +
    '<item category="' + category + '" net="' + decimal(net) + '" vat="' + decimal(vat) +
    '" gross="' + decimal(net + vat) + '"/></bill>';
  return { purchase, file: await book.receipt(reference + ".xml", xml) };
}

function recordPurchase(book: Practice, { purchase, file }: Bill, review: boolean) {
  const { reference, supplier, net, vat, category, vatTreatment, asset, rentPeriod, rentDueDate } = purchase;
  const date = day(purchase.at);
  const amount = net + vat;
  const row = transaction(book, reference);
  const bankId = row.id;
  const expense = newExpense(book.data.businessProfile!.vatStatus, date, amount);
  expense.supplier = supplier;
  expense.reference = reference;
  const item = expense.items[0];
  item.category = category;
  item.vat = vatTreatment;
  item.business = Math.round(purchase.businessPercent * 100);
  if (rentPeriod) item.rentPeriod = rentPeriod;
  if (rentDueDate) item.rentDueDate = rentDueDate;
  const amounts = impact(item, expense.status);
  requireStep(amounts.vat === vat, reference + " VAT amount does not match " + vatTreatment);
  requireStep(!!assetOptions(item, expense) === !!asset, reference + " — check asset details for " + category);
  if (file) {
    expense.documents.push(file.id);
    if (amounts.input) {
      expense.received = expense.serviceDate = expense.vatDate = date;
      expense.invoiceChecked = true;
    }
  }
  const paymentId = crypto.randomUUID();
  book.save("bank", {
    action: "expense", expense, bankId, documents: file ? [file] : [],
    assets: asset ? [{ ...asset, id: crypto.randomUUID(), itemId: item.id, date }] : [],
    confirm: !review && (file || receiptOptional(expense, row)) ? "confirm" : "review",
    payments: [{
      id: paymentId, amount, date, currency: "EUR", method: "bank",
      links: [{ id: crypto.randomUUID(), paymentId, bankId, amount, bankAmount: amount, rate: "1" }],
    }],
  });
}

/**
 * Resolve a stable fixture reference to the generated bank row. Fail at the current
 * step if its import is missing.
 */
export function transaction(book: Practice, externalId: string) {
  const row = book.data.transactions?.find((r) => r.externalId === externalId);
  requireStep(row, "Missing transaction " + externalId);
  return row;
}

type StatementEntry = {
  account: string;
  csv: string;
  bill?: Bill;
  credit?: string;
  classification?: { kind: "tax" | "personalTax" | "personal" | "transfer"; reference: string; bankRef: string };
};

class Month {
  pending: StatementEntry[] = [];
  imported: StatementEntry[] = [];
  invoicesByCredit = new Map<string, { invoiceId: string; amount: number }[]>();
  clientId = "";
  draft?: DraftInvoice;
  lastIssuedId?: string;
  durations: number[] = [];
}

function classify(book: Practice, item: NonNullable<StatementEntry["classification"]>) {
  const row = transaction(book, item.bankRef);
  book.save("bank", {
    action: "classify", bankId: row.id,
    entry: {
      id: crypto.randomUUID(), bankId: row.id, amount: Math.abs(row.amountMinor),
      status: book.data.businessProfile!.vatStatus, kind: item.kind, reference: item.reference,
      confirmed: true, vatDate: null, vatMinor: null,
    },
  });
}

/**
 * Follow every match on a credit to its receipt data. A grouped payment needs one
 * conversion record per invoice share.
 */
export function conversionsFor(book: Practice, ref: string) {
  const ledger = book.data.ledger!;
  const bankId = transaction(book, ref).id;
  const matches = ledger.matches.filter((m) => m.bankId === bankId);
  requireStep(matches.length, "Missing allocation for " + ref);
  return matches.map((match) => {
    const conversion = ledger.conversions.find((c) => c.paymentId === match.paymentId);
    requireStep(conversion, "Missing conversion for " + ref);
    return conversion;
  });
}

/**
 * Both drivers execute this same validated calendar. This module has no access to the
 * expected results.
 */
export async function runScenario(scenario: Scenario, driver: Driver, restore = true) {
  await driver.advance(scenario.start, "empty workspace");
  const book = new Practice(driver);
  const { business } = scenario;
  let month = new Month();
  const previousCredits = new Map<string, string>();
  for (const step of scenario.activities) {
    const { at, action } = step;
    const date = day(at);
    if (action === "restore-backup" && !restore) continue;
    if (action === "work") {
      const project = book.data.projects.find((p) => p.name === step.project)!;
      month.clientId = project.clientId;
      await book.at(at, "start timer", () => book.save("workspace", {
        action: "start", projectId: project.id, description: step.description ?? business.service, status: "UNBILLED",
      }));
      await book.at(at + step.hours * 3600000, "stop timer", () => {
        const running = book.data.entries.find((e) => !e.endedAt)!;
        book.save("workspace", { action: "stop", id: running.id });
        month.durations.push(step.hours * 3600);
      });
      continue;
    }
    await book.at(at, action, async () => {
      switch (step.action) {
        case "open-practice":
          setup(book, scenario);
          break;
        case "change-address": {
          const { legalName, tradingName, email, phone, addressLine2, postalCode, city, countryCode } = book.data.businessProfile!;
          book.save("business-profile", {
            section: "details", effectiveFrom: step.effectiveFrom,
            fields: { legalName, tradingName, email, phone, addressLine1: step.street, addressLine2, postalCode, city, countryCode },
          });
          break;
        }
        case "purchase":
          month.pending.push({
            account: step.account ?? business.bankAccount, bill: await prepareBill(book, step),
            csv: statementRow(date, step.description ?? step.supplier, -step.net - step.vat, step.reference),
          });
          break;
        case "pay-tax":
          month.pending.push({
            account: step.account ?? business.bankAccount,
            csv: statementRow(date, step.description ?? "Finanzamt", step.type === "vat-refund" ? step.amount : -step.amount, step.reference),
            classification: {
              bankRef: step.reference, kind: step.type !== "personal" ? "tax" : "personalTax",
              reference: step.type !== "personal" ? "UStVA " + step.period : step.reference,
            },
          });
          break;
        case "transfer":
          for (const leg of transferLegs(step)) {
            month.pending.push({
              account: leg.account, csv: statementRow(date, step.description ?? step.reference, leg.amount, leg.reference),
              classification: { bankRef: leg.reference, kind: leg.kind, reference: step.reference },
            });
          }
          break;
        case "draft-invoice": {
          const clientId = step.client ? book.data.clients.find((c) => c.name === step.client)!.id : month.clientId;
          const reason = step.vatReason ?? business.invoiceVatReason;
          const view = invoicesRead(book.data, new URLSearchParams({ view: "entries", client: clientId }));
          requireStep(view.entries?.length === month.durations.length, "Unexpected number of completed visits");
          const visits = view.entries.map((entry, i) => {
            requireStep(entry.durationSeconds === month.durations[i], "Incorrect timer duration");
            return { ...entry, durationSeconds: entry.durationSeconds };
          });
          const lines = linesFromEntries(visits, step.groupBy === "entry" ? "ENTRY" : "PROJECT");
          requireStep(!step.entryLines || lines.length === step.entryLines.length, "One rate per tracked visit required");
          book.save("invoices", {
            action: "save", clientId, currencyCode: business.billingCurrency, notes: step.notes,
            lines: lines.map((line, i) => ({
              ...line, description: step.entryLines?.[i].description ?? line.description,
              vatRate: reason ? "0" : String(step.entryLines?.[i].vatPercent ?? step.vatPercent ?? business.invoiceVatPercent),
              vatReason: reason,
            })),
          });
          month.draft = book.data.invoices.find((i) => !i.issued) as DraftInvoice;
          break;
        }
        case "issue-invoice":
          await book.issue(month.draft!);
          month.lastIssuedId = month.draft!.id;
          month.draft = undefined;
          month.durations = [];
          break;
        case "receive-payment": {
          const numbers: string[] = [];
          const parts = (step.parts ?? [{ invoice: step.invoice, amount: step.amount }]).map((part) => {
            const invoice = book.data.invoices.find((i) =>
              part.invoice ? i.issued?.number === part.invoice : i.id === month.lastIssuedId);
            requireStep(invoice?.issued, "Payment does not match the issued invoice");
            numbers.push(invoice.issued.number);
            return { invoiceId: invoice.id, amount: part.amount };
          });
          month.invoicesByCredit.set(step.reference, parts);
          month.pending.push({
            account: step.account ?? business.bankAccount, credit: step.reference,
            csv: statementRow(date, step.description ?? numbers.join(" "), step.amount, step.reference),
          });
          break;
        }
        case "import-statement": {
          const account = step.account ?? business.bankAccount;
          const entries = month.pending.filter((r) => r.account === account);
          const rows = ["Date;Description;Amount;Currency;Transaction ID"];
          if (step.includePreviousPayment) rows.push(previousCredits.get(account)!);
          book.importCsv([...rows, ...entries.map((r) => r.csv)].join("\n"), account,
            step.includePreviousPayment ? 1 : 0);
          for (const entry of entries) if (entry.credit) previousCredits.set(account, entry.csv);
          month.imported.push(...entries);
          month.pending = month.pending.filter((r) => r.account !== account);
          break;
        }
        case "confirm-expenses":
          for (const entry of month.imported) if (entry.bill) {
            const { purchase } = entry.bill;
            recordPurchase(book, entry.bill, scenario.reviewPurchases.some((p) => p.reference === purchase.reference));
            delete entry.bill;
          }
          break;
        case "classify-transfers":
        case "classify-taxes": {
          for (const entry of month.imported) {
            if (!entry.classification) continue;
            const tax = ["tax", "personalTax"].includes(entry.classification.kind);
            if (tax !== (step.action === "classify-taxes")) continue;
            classify(book, entry.classification);
            delete entry.classification;
          }
          break;
        }
        case "match-payment": {
          const ref = step.reference ?? [...month.invoicesByCredit.keys()][0];
          const row = transaction(book, ref);
          const parts = month.invoicesByCredit.get(ref)!;
          if (step.feeGbp !== undefined) {
            const { invoiceId } = parts[0];
            const invoice = book.data.invoices.find((i) => i.id === invoiceId);
            requireStep(invoice?.totalMinor && invoice.currencyCode === "GBP" && row.currencyCode === "EUR",
              ref + " requires a GBP invoice and one EUR credit");
            // Only the net credit came from the CSV. Enter the source-currency
            // fee from separate evidence before calculating the bank rate.
            const { fee, rate } = driver.enterFee
              ? await driver.enterFee(row, invoice.totalMinor, step.feeGbp)
              : { fee: step.feeGbp, rate: rateFromAmounts(invoice.totalMinor, "GBP", row.amountMinor, "EUR",
                step.feeGbp, "GBP") };
            requireStep(rate, "Cannot reconcile the GBP fee for " + ref);
            book.save("bank", {
              action: "receipt", invoiceId, bankId: row.id, date: row.date, conversionDate: row.date,
              rate, rateMethod: "calculated", source: row.account, fee, feeCurrency: "GBP", valuations: [],
            });
          } else {
            book.save("bank", {
              action: "allocate", bankId: row.id, date: row.date, parts,
            });
          }
          break;
        }
        case "confirm-sale": {
          const ref = step.reference ?? [...month.invoicesByCredit.keys()][0];
          const conversions = conversionsFor(book, ref);
          const valuations = [];
          if (business.billingCurrency === "GBP") {
            const [conversion] = conversions;
            requireStep(step.vatDate, "Missing VAT date for " + ref);
            const month = step.vatDate.slice(0, 7);
            const quote = scenario.vatGbpPerEur[month];
            requireStep(quote, "Missing GBP per EUR VAT quote for " + month);
            const paid = transaction(book, ref).date;
            // Accept the same-day gross EÜR suggestion. The VAT quote is
            // independent fictional evidence, never a live lookup.
            valuations.push(...suggestedSaleRates({}, step.vatDate, paid, conversion.date,
              conversion.rate, conversion.source));
            valuations.push({
              currency: "GBP", purpose: "vat", date: step.vatDate, rate: quote,
              direction: "unitsPerEur", source: "Fictional monthly VAT quote " + month,
            });
          }
          for (const conversion of conversions) book.save("bank", {
            action: "reviewSale", id: conversion.id, confirmed: true, vatDate: step.vatDate, valuations,
            ...(business.billingCurrency === "GBP" && { fxReviewed: true }),
          });
          break;
        }
        case "confirm-fee": {
          const ledger = book.data.ledger!;
          const [{ feeExpense }] = conversionsFor(book, step.reference);
          const expense = ledger.expenses.find((e) => e.id === feeExpense);
          requireStep(expense && !expense.confirmed, "Missing fee review for " + step.reference);
          book.save("bank", {
            action: "expense", ...draftOf(ledger, expense), documents: [], confirm: "confirm",
            expense: { ...expense, feeStatementKept: step.statementKept },
          });
          break;
        }
        case "restore-backup":
          await book.restore();
          break;
        case "close-month":
          await driver.closeMonth?.(book.data, new Date(at).getUTCMonth() + 1);
          month = new Month();
          break;
        case "review-year":
          await driver.closeMonth?.(book.data, 13);
          break;
        default:
          throw new Error("Unhandled annual activity " + (step satisfies never));
      }
    });
  }
  return book;
}
