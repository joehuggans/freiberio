/**
 * @file Apply an edge-case stage to the fictional practice using the same ledger and
 * invoice commands as the application. See stages.ts for the action vocabulary.
 */

import assert from "node:assert/strict";
import { mapStatement, readStatement, suggestMapping } from "../../../src/lib/bank-csv";
import { prepareAdjustment } from "../../../src/lib/invoice-adjustment";
import type { DraftInvoice } from "../../../src/lib/invoices";
import { draftOf, invoiceBalances, newExpense, type Draft, type ExpensePayment } from "../../../src/lib/ledger";
import { profileOn } from "../../../src/lib/profile-history";
import type { Practice } from "../practice";
import { conversionsFor, statementRow, transaction } from "../run-scenario";
import type { Action } from "./stages";

/** Only facts reach this driver. All writes use the unlocked workspace handlers. */
export async function execute(book: Practice, account: string, step: Action) {
  const { data } = book;
  const ledger = data.ledger!;
  const profile = data.businessProfile!;
  function debit(reference: string): ExpensePayment {
    const row = transaction(book, reference);
    assert.ok(row.amountMinor < 0 && row.currencyCode === "EUR", reference);
    const paymentId = crypto.randomUUID(), amount = -row.amountMinor;
    return { id: paymentId, amount, date: row.date, currency: "EUR", method: "bank",
      links: [{ id: crypto.randomUUID(), paymentId, bankId: row.id, amount, bankAmount: amount, rate: "1" }] };
  }
  function invoice(number: string) {
    const bill = data.invoices.find((i) => i.issued?.number === number);
    assert.ok(bill?.issued, number);
    return bill;
  }
  switch (step.action) {
    case "restore-v5":
      await book.restoreVersionFive();
      break;
    case "statement": {
      const rows = step.rows.map((r) => statementRow(r.date, r.description ?? r.reference, r.amount, r.reference));
      return book.importCsv(["Date;Description;Amount;Currency;Transaction ID", ...rows].join("\n"), step.account ?? account);
    }
    case "statement-without-ids": {
      const rows = step.rows.map((r) => statementRow(r.date, r.description, r.amount));
      return book.importCsv(["Date;Description;Amount;Currency", ...rows].join("\n"), step.account);
    }
    case "review-import": {
      const csv = step.rows.map((r) => statementRow(r.date, r.description, r.amount));
      const statement = readStatement(["Date;Description;Amount;Currency", ...csv].join("\n"));
      const { rows } = mapStatement(statement, suggestMapping(statement), step.account);
      assert.ok(rows, "Statement mapping failed");
      // Submit only choices made for a specific earlier row. The write handler
      // must reject an incomplete decision or a different proposed pairing.
      const decisions = step.rows.flatMap(({ decision }, index) => decision ?
        [{ index, bankId: transaction(book, decision.against).id, choice: decision.choice }] : []);
      const expectedIndices = step.rows.flatMap(({ decision }, i) => decision?.choice === "skip" ? [] : [i]);
      book.save("bank", { action: "import", rows, decisions, expectedIndices });
      return rows.length - (book.data.transactions!.length - data.transactions!.length);
    }
    case "exchange": {
      const row = transaction(book, step.reference);
      const bill = invoice(step.invoice);
      assert.equal(bill.currencyCode, "GBP");
      book.save("bank", { action: "receipt", bankId: row.id, invoiceId: bill.id, date: row.date,
        conversionDate: row.date, source: row.account, rate: step.bankRate, fee: step.feeGbp,
        feeCurrency: "GBP", valuations: [] });
      break;
    }
    case "settings": {
      const { taxNumber, vatId } = profile;
      book.save("business-profile", { section: "tax", effectiveFrom: step.from,
        fields: { taxNumber, vatId, vatStatus: step.status, vatFrequency: step.frequency } });
      break;
    }
    case "allocate": {
      const row = transaction(book, step.reference);
      book.save("bank", { action: "allocate", bankId: row.id, date: row.date,
        parts: [{ invoiceId: invoice(step.invoice).id, amount: step.amount }] });
      break;
    }
    case "reverse":
      book.save("bank", { action: "reverse", bankId: transaction(book, step.reference).id });
      break;
    case "review-sale": {
      const conversions = conversionsFor(book, step.reference);
      assert.equal(conversions.length, 1, step.reference);
      const [sale] = conversions;
      const { vatDate, incomeRate, vatRate, paid } = step;
      const payment = ledger.payments.find((p) => p.id === sale.paymentId)!;
      const cross = payment.currency !== transaction(book, step.reference).currencyCode;
      const valuations = [];
      if (incomeRate) valuations.push({ currency: "GBP", purpose: "income", date: paid,
        direction: "eurPerUnit", rate: incomeRate, source: "Fictional receipt quote" });
      if (vatRate) valuations.push({ currency: "GBP", purpose: "vat", date: vatDate,
        direction: "unitsPerEur", rate: vatRate, source: "Fictional monthly quote" });
      book.save("bank", { action: "reviewSale", id: sale.id, confirmed: step.confirm, vatDate, valuations,
        ...(paid && { payment: { date: paid, conversionDate: cross ? sale.date : paid, source: sale.source } }),
        ...(paid && cross && { fxReviewed: true }) });
      break;
    }
    case "classify": {
      const row = transaction(book, step.reference);
      book.save("bank", { action: "classify", bankId: row.id,
        entry: { id: crypto.randomUUID(), bankId: row.id, kind: step.kind, reference: step.reference,
          status: profileOn(profile, row.date).vatStatus, amount: Math.abs(row.amountMinor),
          vatMinor: step.vat ?? null, vatDate: step.vatDate ?? null, confirmed: step.confirm } });
      break;
    }
    case "external": {
      const row = transaction(book, step.reference);
      book.save("bank", { action: "receipt", bankId: row.id, date: row.date, conversionDate: row.date,
        source: row.account, rate: "1", fee: 0, feeCurrency: "EUR", valuations: [],
        external: { number: step.number, client: step.client, serviceDate: step.service, date: step.issued,
          currency: "EUR", kind: step.kind, status: profileOn(profile, step.service).vatStatus,
          vatMinor: step.vat, total: step.total } });
      break;
    }
    case "adjust": {
      const bill = invoice(step.invoice);
      const history = ledger.adjustments?.filter((a) => a.originalId === bill.id) ?? [];
      const document = prepareAdjustment(bill, profile.numbering!, history, {
        id: crypto.randomUUID(), kind: step.kind, reason: step.reason, address: "",
      });
      const { received } = invoiceBalances(ledger).balance(bill.id, bill.totalMinor!);
      book.save("invoices", { action: "adjust", id: bill.id, document, confirmed: true, received,
        reuse: step.kind === "replace", format: "pdf" });
      if (step.kind === "replace")
        await book.issue(book.data.invoices.find((i) => i.replacementOf === bill.id) as DraftInvoice);
      break;
    }
    case "rent": {
      const expense = newExpense(profileOn(profile, step.date).vatStatus, step.date, step.total);
      expense.supplier = step.supplier;
      expense.reference = step.reference;
      expense.items[0] = { ...expense.items[0], category: "homeRent", vat: "exempt",
        rentPeriod: step.month, rentDueDate: step.due, business: step.businessPercent * 100 };
      const payments = step.debits.map(debit);
      book.save("bank", { action: "expense", expense, payments, assets: [], documents: [], confirm: "confirm" });
      break;
    }
    case "unlink-debit": {
      const bankId = transaction(book, step.reference).id;
      const links = ledger.matches.filter((link) => link.bankId === bankId);
      assert.equal(links.length, 1, step.reference);
      book.save("bank", { action: "unlink", bankId, matchId: links[0].id, payment: "remove" });
      break;
    }
    case "expense":
    case "confirm-expense": {
      const bill = ledger.expenses.find((e) => e.reference === step.reference);
      if (step.action === "confirm-expense") {
        assert.ok(bill, step.reference);
        book.save("bank", { action: "confirm", ids: [bill.id] });
        break;
      }
      const { create } = step;
      assert.equal(!!bill, !create, step.reference);
      const draft: Draft = create ? {
        expense: newExpense(profileOn(profile, create.date).vatStatus, create.date, create.total),
        payments: [], assets: [],
      } : structuredClone(draftOf(ledger, bill!));
      const { expense } = draft;
      if (create) {
        expense.supplier = create.supplier;
        expense.reference = step.reference;
        expense.serviceDate = create.date;
        expense.invoiceChecked = true;
        Object.assign(expense.items[0], { category: create.category, vat: create.vat });
      }
      const documents = [];
      if (step.attach) {
        const receipt = await book.receipt(step.reference + ".xml",
          '<bill id="' + step.reference + '" date="' + expense.date + '" totalCents="' + expense.total + '"/>');
        expense.documents.push(receipt.id);
        documents.push(receipt);
      }
      if (step.addDebits) draft.payments.push(...step.addDebits.map(debit));
      if (step.businessPercent) expense.items[0].business = step.businessPercent * 100;
      if (step.deductionPercent) expense.items[0].deduction = step.deductionPercent * 100;
      if (step.acquired) draft.assets[0].date = step.acquired;
      if (step.life) Object.assign(draft.assets[0], step.life);
      if (step.received) expense.received = expense.vatDate = step.received;
      book.save("bank", { action: "expense", ...draft, documents, confirm: step.confirm });
      break;
    }
  }
}
