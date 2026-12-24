import { assetOptions, impact } from "../../src/lib/accounting";
import { emptyBusinessProfile } from "../../src/lib/billing-validation";
import { linesFromEntries, type DraftInvoice } from "../../src/lib/invoices";
import { newExpense, receiptOptional, type Receipt } from "../../src/lib/ledger";
import { invoicesRead } from "../../src/lib/vault/invoices";
import { Practice, requireStep, type Driver } from "./practice";
import type { Activity, Scenario } from "./scenario";

const euros = (cents: number) => (cents / 100).toFixed(2);
const day = (at: number) => new Date(at).toISOString().slice(0, 10);

function setup(book: Practice, { business, clients }: Scenario) {
  const { city, postalCode, name, street, taxNumber, hourlyRate } = business;
  const address = { city, postalCode, countryCode: "DE" };
  book.save("business-profile", {
    ...emptyBusinessProfile, ...address, legalName: name, addressLine1: street, taxNumber,
    currencyCode: "EUR", defaultHourlyRate: euros(hourlyRate),
    vatStatus: business.vatStatus.toUpperCase(), vatFrequency: business.vatFrequency.toUpperCase(),
  });
  for (const client of clients) {
    book.save("workspace", {
      ...address, action: "save-client", name: client.name, billingName: client.name,
      addressLine1: client.street, billingCurrency: "EUR", hourlyRate: euros(hourlyRate),
    });
    book.save("workspace", {
      action: "save-project", clientId: book.data.clients.at(-1)!.id, name: client.project, billable: true,
    });
  }
}

function statementRow(date: string, description: string, amount: number, reference: string) {
  const quoted = '"' + description.replaceAll('"', '""') + '"';
  return [date, quoted, euros(amount), "EUR", reference].join(";");
}

type Purchase = Extract<Activity, { action: "purchase" }>;
type Bill = { purchase: Purchase; file?: Receipt };

async function prepareBill(book: Practice, purchase: Purchase): Promise<Bill> {
  if (!purchase.receipt) return { purchase };
  const { at, reference, supplier, category, net, vat } = purchase;
  const xml = '<bill id="' + reference + '" date="' + day(at) + '" currency="EUR">' +
    '<supplier>' + supplier.replaceAll("&", "&amp;").replaceAll("<", "&lt;") + '</supplier>' +
    '<item category="' + category + '" net="' + euros(net) + '" vat="' + euros(vat) +
    '" gross="' + euros(net + vat) + '"/></bill>';
  return { purchase, file: await book.receipt(reference + ".xml", xml) };
}

function recordPurchase(book: Practice, { purchase, file }: Bill) {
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
    confirm: file || receiptOptional(expense, row) ? "confirm" : "review",
    payments: [{
      id: paymentId, amount, date, currency: "EUR", method: "bank",
      links: [{ id: crypto.randomUUID(), paymentId, bankId, amount, bankAmount: amount, rate: "1" }],
    }],
  });
}

function transaction(book: Practice, externalId: string) {
  const row = book.data.transactions?.find((r) => r.externalId === externalId);
  requireStep(row, "Missing transaction " + externalId);
  return row;
}

class Month {
  bills: Bill[] = [];
  rows: string[] = [];
  taxes: Extract<Activity, { action: "pay-tax" }>[] = [];
  credit = "";
  sale = "";
  clientId = "";
  draft?: DraftInvoice;
  durations: number[] = [];
}

// Both drivers execute this same validated calendar. This module has no access to the expected results.
export async function runScenario(scenario: Scenario, driver: Driver, restore = true) {
  await driver.advance(scenario.start, "empty workspace");
  const book = new Practice(driver);
  const { business } = scenario;
  let month = new Month();
  let previousCredit = "";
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
        case "purchase":
          month.bills.push(await prepareBill(book, step));
          month.rows.push(statementRow(date, step.description ?? step.supplier, -step.net - step.vat, step.reference));
          break;
        case "pay-tax":
          month.taxes.push(step);
          month.rows.push(statementRow(date, step.description ?? "Finanzamt", -step.amount, step.reference));
          break;
        case "draft-invoice": {
          const clientId = step.client ? book.data.clients.find((c) => c.name === step.client)!.id : month.clientId;
          const view = invoicesRead(book.data, new URLSearchParams({ view: "entries", client: clientId }));
          requireStep(view.entries?.length === month.durations.length, "Unexpected number of completed visits");
          const visits = view.entries.map((entry, i) => {
            requireStep(entry.durationSeconds === month.durations[i], "Incorrect timer duration");
            return { ...entry, durationSeconds: entry.durationSeconds };
          });
          book.save("invoices", {
            action: "save", clientId, currencyCode: "EUR", notes: step.notes,
            lines: linesFromEntries(visits, step.groupBy === "entry" ? "ENTRY" : "PROJECT").map((line) => ({
              ...line, vatRate: String(step.vatPercent ?? business.invoiceVatPercent),
            })),
          });
          month.draft = book.data.invoices.find((i) => !i.issued) as DraftInvoice;
          break;
        }
        case "issue-invoice":
          await book.issue(month.draft!);
          break;
        case "receive-payment": {
          const issued = book.data.invoices.find((i) => i.id === month.draft!.id)?.issued;
          requireStep(issued && (!step.invoice || issued.number === step.invoice),
            "Payment does not match the issued invoice");
          month.sale = step.reference;
          month.credit = statementRow(date, step.description ?? issued.number, step.amount, step.reference);
          month.rows.push(month.credit);
          break;
        }
        case "import-statement": {
          const rows = ["Date;Description;Amount;Currency;Transaction ID"];
          if (step.includePreviousPayment) rows.push(previousCredit);
          book.importCsv([...rows, ...month.rows].join("\n"), step.account ?? business.bankAccount,
            step.includePreviousPayment ? 1 : 0);
          break;
        }
        case "confirm-expenses":
          for (const bill of month.bills) recordPurchase(book, bill);
          break;
        case "classify-taxes": {
          for (const tax of month.taxes) {
            const row = transaction(book, tax.reference);
            book.save("bank", {
              action: "classify", bankId: row.id,
              entry: {
                id: crypto.randomUUID(), bankId: row.id, amount: -row.amountMinor,
                status: book.data.businessProfile!.vatStatus,
                kind: tax.type === "vat" ? "tax" : "personalTax",
                reference: tax.type === "vat" ? "UStVA " + tax.period : tax.reference,
                confirmed: true, vatDate: null, vatMinor: null,
              },
            });
          }
          break;
        }
        case "match-payment": {
          const row = transaction(book, month.sale);
          book.save("bank", {
            action: "allocate", bankId: row.id, date: row.date,
            parts: [{ invoiceId: month.draft!.id, amount: row.amountMinor }],
          });
          break;
        }
        case "confirm-sale": {
          const ledger = book.data.ledger!;
          const bankId = transaction(book, month.sale).id;
          const payment = ledger.matches.find((m) => m.bankId === bankId)!;
          const conversion = ledger.conversions.find((c) => c.paymentId === payment.paymentId)!;
          book.save("bank", {
            action: "reviewSale", id: conversion.id, confirmed: true, vatDate: step.vatDate, valuations: [],
          });
          break;
        }
        case "restore-backup":
          await book.restore();
          break;
        case "close-month":
          await driver.closeMonth?.(book.data, new Date(at).getUTCMonth() + 1);
          previousCredit = month.credit;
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
  return book.data;
}
