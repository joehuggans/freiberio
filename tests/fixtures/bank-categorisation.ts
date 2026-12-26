/**
 * @file Construct a linked 2026 workspace for the bank browser tests. Stable
 * descriptions identify rows in the UI while the local commands generate IDs.
 */

import {
  type Receipt,
  type ExpensePayment,
  draftOf,
  newExpense,
} from "../../src/lib/ledger";
import type { Category } from "../../src/lib/expense-categories";
import { writeData } from "../../src/lib/vault/data";
import { issuedWorkspace } from "./issued-workspace";

/**
 * Build the statement and purchase history through the bank dispatcher. Optional
 * document records let the browser suite exercise receipt workflows.
 */
export function categorisationWorkspace(paper?: Receipt, hosting?: Receipt) {
  let b = issuedWorkspace();
  if (paper) {
    b.clients[0].archived = false;
    b.projects[0].archived = false;
  }
  const post = (body: object) => {
    b = writeData(b, "/api/bank", {
      ...(b.ledger ? { revision: b.ledger.revision } : {}),
      ...body,
    }).backup;
  };
  const day = "2026-12-10";
  const rows = [
    ["Wolkenpost", -9520, hosting ? "2026-12-20" : day],
    ["First debit", -7140],
    ["Second debit", -2380],
    ["Office bill", -1190],
    ["Example FX", 115420],
    ["Sale", 56525],
    ["Queue C", -9520, "2026-12-15"],
    ["Queue A", -1190, "2026-12-13"],
    ["Queue B", -2380, "2026-12-14"],
    ["Queue Z", -1190, day, "Other"],
    ["Queue Y", -1190, "2026-11-18"],
    ["Queue D", 1190, "2026-12-16"],
    ["Cloud hosting", -5950, "2026-12-05"],
    ["Card transaction", -123456789, "2026-12-19"],
    ...(paper ? [["Kreuzberg Papier", -4641, "2026-12-19", "Studio EUR"]] : []),
  ].map(([description, amountMinor, date = day, account = "Demo"], i) => ({
    description,
    amountMinor,
    date,
    account,
    externalId: String(i),
    currencyCode: "EUR",
    counterparty:
      description === "Queue A"
        ? "Wolkenpost"
        : description === "Card transaction"
          ? undefined
          : description,
    reference:
      description === "Card transaction"
        ? "Long ".repeat(45) + "ref-end"
        : undefined,
  }));
  post({ action: "import", rows, expectedIndices: rows.map((r, i) => i) });
  const bank = (i: number) => b.transactions![i].id;
  for (const [supplier, paid] of [
    ["KiezCloud", false],
    ["Other Cloud", true],
  ] as const) {
    const expense = newExpense("REGULAR", "2026-12-04", 5950);
    expense.supplier = supplier;
    expense.reference = paid ? "OC-2026-12" : "KC-2026-12";
    post({
      action: "expense",
      expense,
      assets: [],
      documents: [],
      confirm: "review",
      payments: paid
        ? [
            {
              id: crypto.randomUUID(),
              amount: expense.total,
              date: expense.date,
              currency: expense.currency,
              method: "bank",
              links: [],
            },
          ]
        : [],
    });
  }
  function purchase(
    supplier: string,
    category: Category,
    amount: number,
    parts: [number, number][],
    receipt?: Receipt,
    day = "2026-12-10",
  ) {
    const expense = newExpense("REGULAR", day, amount);
    Object.assign(expense, {
      supplier,
      external: !receipt,
      documents: receipt ? [receipt.id] : [],
      reference: hosting && receipt === hosting ? "WP-4310" : category + "-123",
      serviceDate: day,
      received: day,
      vatDate: day,
      invoiceChecked: true,
    });
    Object.assign(expense.items[0], { category, vat: "standard" });
    const id = crypto.randomUUID();
    const payment: ExpensePayment = {
      id,
      amount,
      date: day,
      currency: "EUR",
      method: "bank",
      links: parts.map(([index, n]) => ({
        id: crypto.randomUUID(),
        bankId: bank(index),
        paymentId: id,
        amount: n,
        bankAmount: n,
        rate: "1",
      })),
    };
    post({
      action: "expense",
      expense,
      bankId: parts.length === 1 ? bank(parts[0][0]) : undefined,
      payments: [payment],
      assets: [],
      documents: receipt ? [receipt] : [],
      confirm: "confirm",
    });
  }
  purchase(
    "Wolkenpost",
    "hosting",
    7140,
    [[0, 7140]],
    hosting,
    hosting ? "2026-12-20" : day,
  );
  purchase("Wolkenpost", "domain", 2380, [[0, 2380]]);
  purchase("Twin", "hosting", 9520, [
    [1, 7140],
    [2, 2380],
  ]);
  purchase("Office", "office", 1190, [[3, 1190]]);
  if (paper)
    purchase(
      "Kreuzberg Papier",
      "office",
      4641,
      [[14, 4641]],
      paper,
      "2026-12-19",
    );
  post({
    action: "receipt",
    invoiceId: b.invoices[0].id,
    bankId: bank(4),
    date: "2026-12-05",
    conversionDate: day,
    source: "Example FX",
    rate: "1.16",
    fee: 500,
    feeCurrency: "GBP",
    valuations: [],
  });
  const c = b.ledger!.conversions[0];
  post({
    action: "reviewSale",
    id: c.id,
    confirmed: true,
    fxReviewed: true,
    vatDate: "2026-12-01",
    valuations: [
      {
        purpose: "income",
        currency: "GBP",
        date: "2026-12-05",
        source: "Fictional",
        rate: "1.15",
        direction: "eurPerUnit",
      },
      {
        purpose: "vat",
        currency: "GBP",
        date: "2026-12-01",
        source: "Fictional",
        rate: "0.8",
        direction: "unitsPerEur",
      },
    ],
  });
  const fee = structuredClone(
    draftOf(
      b.ledger!,
      b.ledger!.expenses.find((e) => e.id === c.feeExpense)!,
    ),
  );
  fee.expense.items[0].vat = "exempt";
  fee.expense.external = true;
  post({ action: "expense", ...fee, documents: [], confirm: "confirm" });
  if (hosting) {
    const domain = b.ledger!.matches.find(
      (m) => m.bankId === bank(0) && m.bankAmount === 2380,
    )!;
    post({
      action: "unlink",
      bankId: bank(0),
      matchId: domain.id,
      payment: "remove",
    });
  }
  return b;
}
