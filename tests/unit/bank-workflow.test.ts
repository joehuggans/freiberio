/**
 * @file Pin the bank drawer decisions in docs/testing.md to amounts and
 * actual vault commands. Use the same fictional invoices as the ledger tests.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { invoicePreview } from "../../src/lib/accounting";
import {
  bankNavigation,
  classificationReview,
  initialBankTask,
} from "../../src/lib/bank-workflow";
import {
  incomingOptions,
  incomingPayment,
  newExternalBill,
} from "../../src/lib/incoming-payment";
import { finance } from "../../src/lib/ledger-validation";
import { type Classification, type Finance } from "../../src/lib/ledger";
import { conversionDraft } from "../../src/lib/payment-conversion";
import { reviewSettlement, saleReview } from "../../src/lib/sale-review";
import { bankWrite } from "../../src/lib/vault/bank";
import { issuedWorkspace } from "../fixtures/issued-workspace";
import { allocate, receivables } from "../fixtures/receivables";

test("batch and link shortcuts preserve the selected task and payment", () => {
  const batch = { mode: "batch" } as const;
  assert.equal(initialBankTask(batch, true, 0).initial, "create");
  assert.equal(initialBankTask(batch, false, 0).mode, "invoice");
  assert.equal(initialBankTask(batch, false, 1).mode, "choose");
  assert.deepEqual(
    initialBankTask({ mode: "sale", paymentId: "p" }, false, 1),
    { initial: "sale", mode: "choose", selected: "p" },
  );
  assert.equal(
    initialBankTask({ mode: "unlink", matchId: "m" }, true, 1).selected,
    "m",
  );
});

test("Back and the drawer footer follow the selected workflow", () => {
  const state = {
    incomeFlow: false,
    split: false,
    hasInvoices: false,
    remaining: 100,
  };
  assert.equal(bankNavigation("invoice", "invoice", state).back, undefined);
  assert.equal(bankNavigation("choose", "invoice", state).back, "choose");
  const direct = bankNavigation("income", "direct", {
    ...state,
    incomeFlow: true,
  });
  assert.equal(direct.back, "income");
  assert.equal(direct.previewActions, true);
  const review = bankNavigation("choose", "choose", {
    ...state,
    hasInvoices: true,
    remaining: 0,
  });
  assert.equal(review.help, "received");
  assert.equal(review.previewActions, true);
  assert.equal(bankNavigation("sale", "reverse", state).back, "choose");
  assert.equal(
    bankNavigation("choose", "choose", { ...state, split: true }).help,
    "allocation",
  );
});

test("suggesting the booking month leaves direct income clean and caps personal shares", () => {
  const {
    rows: [row],
    ledger,
  } = finance(allocate(receivables([10000], [10000]), 0, 3000));
  const entry: Classification = {
    bankId: row.id,
    id: crypto.randomUUID(),
    kind: "standard",
    status: "REGULAR",
    amount: 7000,
    reference: "Service",
    vatMinor: 1118,
    vatDate: null,
    confirmed: false,
  };
  const review = (amount: number, kind = entry.kind, day = row.date) =>
    classificationReview(
      row,
      ledger,
      entry,
      { ...entry, amount, kind },
      { incomeDay: day, needsType: false, validAmount: true },
    );
  assert.equal(review(7000).entry.vatDate, row.date);
  assert.equal(review(7000).edited, false);
  assert.equal(review(7000, "standard", "2026-11-30").edited, true);
  assert.equal(review(7000, "personal").valid, true);
  assert.equal(review(7001, "personal").valid, false);
});

/** Recreate the initial inputs for one credit, with overrides for each edit. */
function paymentForm(data: Finance) {
  const row = data.rows[0];
  const options = incomingOptions(data, row);
  const conversion = conversionDraft(row);
  const bill = newExternalBill(row, data);
  const id = options.invoices[0]?.id ?? "";
  const decide = (patch: Partial<Parameters<typeof incomingPayment>[3]> = {}) =>
    incomingPayment(data, row, options, {
      id,
      inputs: new Map(),
      date: row.date,
      adjust: !!row.fee?.amount,
      flatFee: row.fee?.amount ?? 0,
      conversion,
      external: false,
      bill,
      vatValid: true,
      totalValid: true,
      ...patch,
    });
  return { row, id, options, conversion, bill, decide };
}

test("plain EUR allocations respect the remaining bank and invoice balances", () => {
  const saved = allocate(receivables([10000, 10000], [10000]), 0, 3000);
  const { options, decide } = paymentForm(finance(saved));
  const [a, b] = options.invoices;
  const inputs = new Map([
    [a.id, "50,00"],
    [b.id, "20.00"],
  ]);
  const { command, left } = decide({ inputs });
  assert.equal(left, 0);
  assert.equal(options.available, 7000);
  assert.equal(command?.action, "allocate");
  assert.deepEqual(command.parts, [
    { invoiceId: a.id, amount: 5000 },
    { invoiceId: b.id, amount: 2000 },
  ]);
  assert.equal(bankWrite(saved, command).backup.ledger!.matches.length, 3);
  assert.equal(decide({ inputs, date: "" }).command, undefined);
  for (const invalid of ["0", "", "20.01", "-1"]) {
    inputs.set(b.id, invalid);
    assert.equal(decide({ inputs }).command, undefined);
  }
  const smaller = paymentForm(finance(receivables([1000], [10000])));
  assert.equal(
    smaller.decide({ inputs: new Map([[smaller.id, "11.91"]]) }).command,
    undefined,
  );
});

test("full receipts require both an exact credit and consistent statement evidence", () => {
  const saved = receivables([10000], [11700]);
  const data = finance(saved);
  data.rows[0].fee = { currency: "EUR", amount: 200 };
  const { decide } = paymentForm(data);
  const { command } = decide();
  assert.equal(command?.action, "receipt");
  assert.equal(command.fee, 200);
  assert.equal(command.rate, "1");
  assert.equal(decide({ flatFee: 201 }).command, undefined);
  data.rows[0].original = { currency: "EUR", amount: 11899 };
  const conflict = decide();
  assert.equal(conflict.result?.net, 11700);
  assert.equal(conflict.conflicting, true);
  assert.equal(conflict.command, undefined);

  const partial = finance(allocate(receivables([10000], [11900, 100]), 1, 100));
  assert.equal(
    paymentForm(partial).decide({ adjust: true }).command,
    undefined,
  );
  const used = finance(allocate(receivables([10000, 10000], [11900]), 0, 100));
  const form = paymentForm(used);
  assert.equal(
    form.decide({ adjust: true, id: used.invoices[1].id }).command,
    undefined,
  );
});

test("external invoice numbers, totals and VAT must all be ready", () => {
  const data = finance(receivables([10000], [11900]));
  const { bill, row, decide } = paymentForm(data);
  const external = {
    ...bill,
    date: row.date,
    serviceDate: row.date,
    number: "EX-2026",
    kind: "standard" as const,
    vatMinor: 1900,
    client: "Studio",
  };
  const input = { external: true, bill: external };
  const { command } = decide(input);
  assert.equal(command?.action, "receipt");
  assert.equal(command.external?.number, "EX-2026");
  assert.equal(decide({ ...input, vatValid: false }).command, undefined);
  const duplicate = decide({
    external: true,
    bill: {
      ...external,
      number: " " + data.invoices[0].number.toLowerCase() + " ",
    },
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.command, undefined);
  row.original = { currency: "GBP", amount: 10000 };
  const incomplete = decide({ ...input, totalValid: false });
  assert.equal(incomplete.command, undefined);
  assert.equal(incomplete.conflicting, false);
});

function sterlingCredit() {
  return bankWrite(issuedWorkspace(), {
    action: "import",
    expectedIndices: [0],
    rows: [
      {
        date: "2026-12-10",
        account: "Studio",
        description: "Services",
        externalId: "credit",
        amountMinor: 115420,
        currencyCode: "EUR",
      },
    ],
  }).backup;
}

test("a missing fee choice blocks a match while an unknown fee defers tax review", () => {
  const snapshot = sterlingCredit();
  const data = finance(snapshot);
  const { conversion, row, decide } = paymentForm(data);
  assert.equal(decide().command, undefined);
  const provisional = { ...conversion, feeChoice: "unknown" as const };
  assert.equal(
    decide({ conversion: provisional, date: "2026-12-11" }).command,
    undefined,
  );
  const { command } = decide({ conversion: provisional });
  assert.equal(command?.action, "receipt");
  assert.equal(command.fee, null);
  assert.equal(command.rateMethod, "net");
  assert.deepEqual(command.valuations, []);
  const { ledger, invoices } = finance(bankWrite(snapshot, command).backup);
  const [payment] = ledger.payments;
  const [sale] = ledger.conversions;
  const details = {
    date: payment.date,
    conversionDate: sale.date,
    source: sale.source,
  };
  const terms = reviewSettlement(row, invoices[0], sale, details, provisional);
  assert.equal(terms.canValue, false);
  assert.equal(terms.suggest, false);
  const preview = saleReview(
    ledger,
    payment,
    terms,
    {},
    {
      selectedDate: sale.vatDate,
      entered: [
        {
          purpose: "income",
          currency: "GBP",
          source: "Example",
          date: payment.date,
          rate: "1.16",
          direction: "eurPerUnit",
        },
      ],
      reviewed: true,
      oneOff: false,
    },
  );
  assert.equal(preview.eligible, false);
  assert.deepEqual(preview.command(false).valuations, []);
  assert.equal(
    reviewSettlement(row, invoices[0], sale, { ...details, source: " " })
      .validDates,
    false,
  );
});

test("same-day suggestions leave a saved payment clean until accepted and never replace explicit rates", () => {
  const snapshot = sterlingCredit();
  const { row, conversion, decide } = paymentForm(finance(snapshot));
  const { command } = decide({
    conversion: { ...conversion, feeChoice: "none" },
  });
  assert.equal(command?.action, "receipt");
  const saved = bankWrite(snapshot, command).backup;
  const {
    ledger,
    invoices: [invoice],
  } = finance(saved);
  const [payment] = ledger.payments;
  const [sale] = ledger.conversions;
  const details = {
    date: payment.date,
    conversionDate: sale.date,
    source: sale.source,
  };
  const terms = reviewSettlement(row, invoice, sale, details);
  assert.equal(terms.suggest, true);
  const rates = { "2026-12-GBP": "0.8" };
  const review = (reviewed: boolean, entered = sale.valuations) =>
    saleReview(ledger, payment, terms, rates, {
      selectedDate: sale.vatDate,
      entered,
      reviewed,
      oneOff: false,
    });
  const clean = review(false);
  assert.equal(clean.changed, false);
  assert.equal(clean.eligible, false);
  assert.deepEqual(clean.command(false).valuations, []);
  const accepted = review(true);
  assert.equal(accepted.eligible, true, accepted.preview.reason ?? "");
  assert.equal(accepted.command(true).valuations.length, 2);
  assert.equal(
    bankWrite(saved, accepted.command(true)).backup.ledger!.conversions[0]
      .confirmed,
    true,
  );
  const manual = { ...accepted.valuations[0], source: "Example", rate: "0.81" };
  assert.deepEqual(review(true, [manual]).command(true).valuations, [
    manual,
    accepted.valuations[1],
  ]);
});

test("an earlier proposed instalment uses its new rounding position without changing the saved order", () => {
  const snapshot = allocate(
    allocate(receivables([10000], [298, 298]), 0, 298),
    1,
    298,
  );
  const {
    ledger,
    invoices: [invoice],
    rows,
  } = finance(snapshot);
  const before = structuredClone(ledger);
  const row = rows[1],
    sale = ledger.conversions[1],
    payment = ledger.payments[1];
  const date = "2026-12-09";
  const terms = reviewSettlement(row, invoice, sale, {
    date,
    conversionDate: date,
    source: sale.source,
  });
  const { preview, command } = saleReview(
    ledger,
    payment,
    terms,
    {},
    {
      selectedDate: date,
      entered: [],
      reviewed: false,
      oneOff: false,
    },
  );
  const at = (prior: number) =>
    invoicePreview(
      invoice,
      { ...payment, date },
      { ...sale, date, vatDate: date, fxReviewed: false },
      row.currencyCode,
      prior,
    );
  assert.deepEqual(preview, at(0));
  // Of two €2.98 instalments, the first gets 48 VAT cents and the second 47.
  assert.notDeepEqual(preview, at(298));
  assert.deepEqual(ledger, before);
  assert.equal(
    bankWrite(snapshot, command(true)).backup.ledger!.allocations[0].paymentId,
    payment.id,
  );
});
