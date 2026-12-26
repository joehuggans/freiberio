import {
  undoConflict,
  emptyLedger,
  bankBalances,
  invoiceBalances,
  draftOf,
  type BankSaveResult,
  type Ledger,
} from "../ledger";
import { settlement } from "../exchange";
import { externalSale } from "../external-invoice";
import { finance } from "../ledger-validation";
import { taxSettingsOn } from "../profile-history";
import {
  parseWorkspaceBackup,
  type WorkspaceBackup,
} from "../workspace-backup";
import {
  classifyTransaction,
  releasePersonalShare,
} from "./bank-classifications";
import { bankCommandSchema, type BankCommand } from "./bank-commands";
import {
  deleteExpense,
  linkBills,
  saveExpense,
  unlinkExpensePayment,
} from "./bank-expenses";
import {
  deleteImportProfile,
  importStatement,
  removeTransaction,
  saveImportProfile,
  undoImport,
} from "./bank-imports";
import { archive, beginBankChange } from "./bank-ledger";
import {
  addPayment,
  detachPayments,
  reconcileInstalments,
  recordFee,
} from "./bank-payments";
import { confirmExpenses, reopenReview, reviewSale } from "./bank-tax-review";
import { invalid } from "./workspace";

const uuid = () => crypto.randomUUID();

// A single inverse belongs to the exact validated snapshot installed after a
// successful save. Never accept ledger data from an Undo button or carry a
// chain of old snapshots through subsequent edits, restores or vault locks.
const inverses = new WeakMap<
  Ledger,
  {
    token: string;
    action: string;
    prior: Omit<Ledger, "revision" | "history" | "documents">;
  }
>();
/**
 * Build a validated candidate snapshot and the UI result for one command.
 * The caller still has to commit the encrypted save. Keep the returned
 * ledger instance intact because a single-use Undo is tied to its identity.
 */
export function bankWrite(snapshot: WorkspaceBackup, input: unknown) {
  const req = bankCommandSchema.parse(input);
  const before = snapshot.ledger ?? emptyLedger();
  const data = structuredClone(snapshot);
  if (req.action === "undo") {
    const inverse = inverses.get(before);
    if (
      !inverse ||
      req.revision !== before.revision ||
      inverse.token !== req.token
    )
      invalid(undoConflict, 409);
    const b = data.ledger!;
    // Keep uploaded originals and the append-only audit history.
    Object.assign(b, inverse.prior);
    b.revision++;
    archive(b, req.token, "undo", {
      action: inverse.action,
      revision: req.revision,
    });
    return {
      backup: parseWorkspaceBackup(data),
      result: { ok: true, undone: true, revision: b.revision },
    };
  }
  const result = applyChange(data, req);
  const backup = parseWorkspaceBackup(data);
  const b = backup.ledger!;
  result.revision = b.revision;
  if (
    req.action === "import" ||
    req.action === "undoImport" ||
    req.action === "profile" ||
    req.action === "deleteProfile" ||
    req.action === "remove" ||
    req.action === "confirm"
  )
    return { backup, result };
  const { history, documents, revision, ...prior } = before;
  if (
    req.action === "expense" &&
    !before.expenses.some((e) => e.id === req.expense.id)
  ) {
    // Undoing a new bank allocation must not delete the bill or its evidence.
    if (!req.payments.some((p) => p.links.length)) return { backup, result };
    const expense = b.expenses.find((e) => e.id === req.expense.id)!;
    prior.expenses = [
      ...prior.expenses,
      { ...expense, confirmed: false, rule: null },
    ];
    prior.assets = b.assets;
    result.notice =
      "Expense created. Undo keeps the bill and removes its payments.";
  }
  const token = uuid();
  inverses.set(b, { token, action: req.action, prior });
  result.undo = { action: "undo", token, revision: b.revision };
  return { backup, result };
}
// Mutate only bankWrite's private copy. One command can change several
// records under one ledger revision. parseWorkspaceBackup checks the
// complete graph afterwards, so no branch has to roll back partial edits.
function applyChange(
  data: WorkspaceBackup,
  req: Exclude<BankCommand, { action: "undo" }>,
): BankSaveResult {
  beginBankChange(data, req.revision);
  if (req.action === "import") return importStatement(data, req);
  if (req.action === "undoImport") return undoImport(data, req.id);
  if (req.action === "profile")
    return saveImportProfile(data, req.accountId, req.profile);
  if (req.action === "deleteProfile") return deleteImportProfile(data, req.id);
  if (req.action === "remove") return removeTransaction(data, req.id);
  if (req.action === "classify") return classifyTransaction(data, req);
  if (req.action === "reopen") return reopenReview(data.ledger, req);
  if (req.action === "confirm") return confirmExpenses(data, req.ids);
  if (req.action === "reviewSale") return reviewSale(data, req);

  const { transactions: rows, ledger: b } = data;
  if (
    req.action === "expense" ||
    req.action === "receipt" ||
    req.action === "allocate"
  )
    releasePersonalShare(b, req);

  if (req.action === "expense") return saveExpense(data, req);
  if (req.action === "deleteExpense") return deleteExpense(b, req.id);
  if (req.action === "unlink") return unlinkExpensePayment(data, req);
  if (req.action === "bills") return linkBills(data, req);

  if (req.action === "allocate") {
    const row = rows.find((r) => r.id === req.bankId);
    if (!row || row.currencyCode !== "EUR" || row.fee?.amount || row.original)
      invalid("Check payment amounts, document links and classifications.");
    let remaining = row.amountMinor - (bankBalances(b).get(row.id) ?? 0);
    const { balance } = invoiceBalances(b);
    const invoices = new Map(finance(data).invoices.map((i) => [i.id, i]));
    for (const { invoiceId, amount } of req.parts) {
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
      const paymentId = uuid();
      addPayment(b, invoiceId, "invoice", {
        id: paymentId,
        method: "bank",
        currency: "EUR",
        amount,
        date: req.date,
        links: [
          {
            id: uuid(),
            paymentId,
            bankId: row.id,
            amount,
            bankAmount: amount,
            rate: "1",
          },
        ],
      });
      // Even a plain EUR share needs a conversion record. It holds the
      // independent tax confirmation and, when applicable, the VAT date.
      b.conversions.push({
        id: uuid(),
        paymentId,
        feeExpense: null,
        confirmed: false,
        vatDate: null,
        date: req.date,
        rate: "1",
        fee: 0,
        feeCurrency: "EUR",
        source: row.account,
        valuations: [],
      });
    }
    reconcileInstalments(b, new Set(req.parts.map((part) => part.invoiceId)));
    return { ok: true };
  }
  if (req.action === "receipt") {
    const f = finance(data);
    const conversionId = uuid();
    const row = rows.find((r) => r.id === req.bankId);
    const external = req.external;
    if (external) {
      if (req.invoiceId !== undefined ||
          req.documents.some((doc) => doc.id !== external.documentId || doc.type !== "pdf"))
        invalid("Invalid request.");
      if (f.invoices.some((i) => i.number.trim().toLowerCase() === external.number.toLowerCase()))
        invalid("This invoice number is already recorded. Check the original payment or match the existing invoice.");
      b.documents.push(...req.documents);
    } else if (req.documents.length) invalid("Invalid request.");
    // An external sale is reconstructed from this conversion by finance().
    // Its identity must survive reload without using the local issue counter.
    const invoice = external
      ? externalSale(conversionId, external)
      : f.invoices.find((i) => !i.external && i.id === req.invoiceId);
    if (
      !invoice ||
      !row ||
      row.amountMinor <= 0 ||
      invoiceBalances(b).balance(invoice.id, invoice.total).outstanding !==
        invoice.total
    )
      invalid("Choose an outstanding issued invoice.");
    // An unknown fee uses a provisional net rate. Use zero only for this
    // equality check and preserve null below so tax confirmation stays blocked.
    const result = settlement(
      invoice.total,
      invoice.currency,
      row.currencyCode,
      req.rate,
      req.fee ?? 0,
      req.feeCurrency,
    );
    if (result.net !== row.amountMinor)
      invalid("The net payment must equal the bank credit.");
    const paymentId = uuid();
    addPayment(b, invoice.id, "invoice", {
      id: paymentId,
      method: "bank",
      currency: invoice.currency,
      amount: invoice.total,
      date: req.date,
      links: [
        {
          id: uuid(),
          paymentId,
          bankId: row.id,
          amount: invoice.total,
          bankAmount: row.amountMinor,
          rate: req.rate,
        },
      ],
    });
    const feeExpense = recordFee(b, taxSettingsOn(f, req.conversionDate).vatStatus, req.conversionDate, req, row.account, invoice.number);
    b.conversions.push({
      id: conversionId,
      ...(external ? { external } : {}),
      paymentId,
      feeExpense,
      confirmed: false,
      vatDate: null,
      date: req.conversionDate,
      rate: req.rate,
      ...(req.rateMethod && { rateMethod: req.rateMethod }),
      fee: req.fee,
      feeCurrency: req.feeCurrency,
      source: req.source,
      valuations: req.valuations,
    });
    if (req.fee === null)
      return { ok: true, notice: "Payment recorded. Check the fee later under Taxes → Tax review." };
    if (external || invoice.currency !== row.currencyCode)
      return { ok: true, continueBank: row.id, revision: b.revision };
  }
  if (req.action === "reverse") {
    // One bank credit may cover several invoices. Reverse exactly one
    // payment and its dependent fee and transfers, keeping the bank rows.
    const links = b.matches.filter(
      (m) =>
        m.bankId === req.bankId &&
        (!req.paymentId || m.paymentId === req.paymentId),
    );
    if (links.length !== 1) invalid("Invalid request.");
    const link = links[0];
    const c = b.conversions.find((a) => a.paymentId === link?.paymentId);
    if (!c) invalid("Invalid request.");
    const fee = b.expenses.find((e) => e.id === c.feeExpense);
    const d = fee ? draftOf(b, fee) : null;
    const transfers = b.classifications.filter((t) => t.conversionId === c.id);
    b.classifications = b.classifications.filter(
      (t) => t.conversionId !== c.id,
    );
    archive(b, req.bankId, "reverse", {
      conversion: c,
      transfers,
      link,
      allocations: b.allocations.filter((a) => a.paymentId === c.paymentId),
      payment: b.payments.find((p) => p.id === c.paymentId),
      fee: d,
    });
    // Later instalments can acquire a different rounding cent after removal.
    const pos = b.allocations.findIndex((a) => a.paymentId === c.paymentId);
    const later = new Set(
      b.allocations
        .slice(pos + 1)
        .filter(
          (a) => a.kind === "invoice" && a.target === b.allocations[pos].target,
        )
        .map((a) => a.paymentId),
    );
    for (const sale of b.conversions)
      if (later.has(sale.paymentId)) {
        sale.confirmed = false;
        sale.rule = null;
      }
    detachPayments(
      b,
      new Set([c.paymentId, ...(d?.payments.map((p) => p.id) ?? [])]),
    );
    b.expenses = b.expenses.filter((e) => e.id !== c.feeExpense);
    b.conversions = b.conversions.filter((x) => x.id !== c.id);
    return { ok: true, notice: "Invoice payment reversed." };
  }
  return { ok: true };
}
