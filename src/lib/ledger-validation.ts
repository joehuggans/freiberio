/**
 * @file Cross-record checks for the decrypted workspace and each proposed save. This
 * boundary must also accept supported historical snapshots that never passed through
 * the current forms. See workspace-backup.ts and docs/business-rules.md.
 */

import { profileOn } from "./profile-history";
import { bankTotals } from "./bank";
import { externalSale } from "./external-invoice";
import type { WorkspaceBackup } from "./workspace-backup";
import {
  bankBalances,
  invoiceBalances,
  matchesStatement,
  conversionLeg,
  indexLedger,
  feeStatementIndex,
  exemptFee,
  emptyLedger,
  progress,
  type Finance,
  type SalesInvoice,
} from "./ledger";
import {
  calculatorForRevision,
  conversionFees,
  nearBoundary,
  yearEndConversionFee,
} from "./accounting";
import { expenseValidationRules, reportingRules, savedReviewRules } from "./tax-rules";
import { convert, rateFromAmounts, settlement, euros } from "./exchange";
import type { CurrencyCode } from "./billing";

/**
 * Rebuild the sales view from frozen issue data and external payment facts. A later
 * edit to a client, rate or tax setting must leave old sales intact.
 */
export function finance(data: WorkspaceBackup): Finance {
  const current = data.businessProfile && profileOn(data.businessProfile);
  const versions = current?.history?.tax;
  return {
    ...(versions && { taxHistory: versions.map(({ from, values: { vatStatus, vatFrequency } }) =>
      ({ from, values: { vatStatus, vatFrequency } })) }),
    accounts: data.bankAccounts,
    ledger: data.ledger ?? emptyLedger(),
    rows: data.transactions ?? [],
    status: current?.vatStatus ?? "NOT_SET",
    vatFrequency: current?.vatFrequency ?? "NOT_SET",
    invoices: data.invoices.flatMap<SalesInvoice>((i) =>
      !i.issued
        ? []
        : [
            {
              id: i.id,
              number: i.issued.number,
              client: i.issued.buyer.name,
              country: i.issued.buyer.countryCode,
              currency: i.currencyCode as CurrencyCode,
              total: i.totalMinor!,
              date: i.issued.date,
              due: i.issued.due,
              serviceDate: i.issued.to,
              status: i.issued.seller.vatStatus,
              lines: i.lines.map((l) => ({
                net: l.amountMinor,
                vat: l.vatAmountMinor!,
                rate: l.vatRateBasisPoints!,
                reason: l.vatReasonCode,
              })),
            },
          ],
    ).concat((data.ledger?.conversions ?? []).flatMap((c) =>
      c.external ? [externalSale(c.id, c.external)] : [],
    )),
  };
}

function requireValid(value: unknown): asserts value {
  if (!value)
    throw new Error(
      "Check payment amounts, document links and classifications.",
    );
}

/**
 * Index a collection while rejecting collisions. A silent last-write-wins map would
 * hide duplicate financial identities during restore.
 */
function byId<T extends { id: string }>(arr: T[]) {
  const m = new Map(arr.map((e) => [e.id, e]));
  requireValid(arr.length === m.size);
  return m;
}

/**
 * Check imports, references, payment coverage, statement limits, conversion evidence
 * and saved reviews as a single graph. Requires schema-checked records from
 * parseWorkspaceBackup.
 * @throws Error on an inconsistent graph. Discard the whole candidate on failure.
 */
export function validateLedger(data: Finance) {
  const { ledger: b, rows } = data;
  const index = indexLedger(b);
  const transactions = byId(rows),
    payments = byId(b.payments),
    expenses = byId(b.expenses),
    invoices = byId(data.invoices),
    documents = byId(b.documents);
  if (b.imports) {
    byId(b.imports);
    const accounts = new Set(data.accounts?.map((a) => a.id));
    const seen = new Set<string>();
    const removed = new Set(
      b.history.filter((h) => h.action === "remove").map((h) => h.record),
    );
    for (const batch of b.imports) {
      const size = batch.rowIds.length + batch.skipped;
      requireValid(
        accounts.has(batch.accountId) &&
          batch.first <= batch.last &&
          size + batch.excluded <= 10000 &&
          batch.disputed <= size,
      );
      requireValid(
        new Set(batch.currencies).size === batch.currencies.length &&
          batch.totals.every((t) => batch.currencies.includes(t.currencyCode)),
      );
      const active = [];
      for (const id of batch.rowIds) {
        requireValid(!seen.has(id));
        seen.add(id);
        const row = transactions.get(id);
        if (batch.undoneAt) requireValid(!row);
        else if (!row) requireValid(removed.has(id));
        else {
          requireValid(
            row.accountId === batch.accountId &&
              row.date >= batch.first &&
              row.date <= batch.last,
          );
          active.push(row);
        }
      }
      // The receipt describes the original batch. Its totals can only be
      // reconstructed while all the inserted rows are still present.
      if (active.length === batch.rowIds.length)
        requireValid(
          JSON.stringify(bankTotals(active)) === JSON.stringify(batch.totals),
        );
    }
  }
  byId(b.allocations);
  byId(b.matches);
  byId(b.classifications);
  byId(b.assets);
  byId(b.conversions);
  const items = byId(b.expenses.flatMap((e) => e.items));
  requireValid(
    new Set(b.assets.map((a) => a.itemId)).size === b.assets.length &&
      b.assets.every((a) => items.has(a.itemId)),
  );
  requireValid(
    new Set(b.documents.map((a) => a.objectId)).size === b.documents.length &&
      new Set(b.documents.map((a) => a.digest)).size === b.documents.length,
  );
  const balances = invoiceBalances(b);
  // Track allocation in payment currency separately from statement coverage. An
  // unmatched payment is valid, but an unassigned payment is not.
  const assigned = new Map<string, number>(),
    linked = new Map<string, number>(),
    salePayments = new Set<string>();
  for (const a of b.allocations) {
    const p = payments.get(a.paymentId);
    requireValid(p && !assigned.has(p.id));
    assigned.set(p.id, (assigned.get(p.id) ?? 0) + a.amount);
    if (a.kind === "expense")
      requireValid(expenses.get(a.target)?.currency === p.currency);
    else {
      const i = invoices.get(a.target);
      requireValid(
        i &&
          i.currency === p.currency &&
          balances.balance(i.id, i.total).received <= i.total &&
          p.amount === a.amount &&
          p.method === "bank",
      );
      salePayments.add(p.id);
    }
  }
  const conversionPayments = new Set(b.conversions.map((c) => c.paymentId));
  // Uniqueness and equal counts here, then membership below, establish
  // one review record per sale payment for summary() to look up by ID.
  requireValid(
    conversionPayments.size === b.conversions.length &&
      salePayments.size === conversionPayments.size,
  );
  const fees = new Set<string>();
  const externalNumbers = new Set<string>();
  for (const c of b.conversions) {
    const p = payments.get(c.paymentId);
    requireValid(p && salePayments.has(p.id) && c.date >= p.date);
    const links = index.links.get(p.id) ?? [];
    requireValid(links.length === 1);
    const m = links[0],
      r = transactions.get(m.bankId);
    requireValid(
      r && r.amountMinor > 0 && m.amount === p.amount && c.rate === m.rate,
    );
    // A provisional ratio only reconciles the two amounts. It is never a
    // documented exchange rate and cannot produce a fee or tax confirmation.
    requireValid((c.fee === null) === (c.rateMethod === "net"));
    if (c.fee === null)
      requireValid(!c.confirmed && !c.fxReviewed && !c.feeExpense && !r.fee?.amount &&
        c.feeCurrency === r.currencyCode && p.currency !== r.currencyCode &&
        c.valuations.every((v) => v.purpose !== "income"));
    if (c.oneOff)
      requireValid(p.currency === "GBP" && r.currencyCode === "EUR" &&
        (nearBoundary(p.date) || nearBoundary(c.date)));
    const result = settlement(
      p.amount,
      p.currency,
      r.currencyCode,
      c.rate,
      c.fee ?? 0,
      c.feeCurrency,
    );
    requireValid(result.net === m.bankAmount);
    if (c.rateMethod === "statement") requireValid(c.rate === r.rate && p.currency !== r.currencyCode);
    if (c.rateMethod === "calculated" || c.rateMethod === "net")
      requireValid(c.rate === rateFromAmounts(
        p.amount, p.currency, m.bankAmount, r.currencyCode, c.fee ?? 0, c.feeCurrency,
      ));
    const invoice = invoices.get(index.targets.get(p.id)!.target)!;
    if (c.external) {
      const key = c.external.number.toLowerCase();
      requireValid(!externalNumbers.has(key));
      externalNumbers.add(key);
      requireValid(
        invoice.external && invoice.id === externalSale(c.id, c.external).id &&
          p.amount === invoice.total && m.bankAmount === r.amountMinor &&
          (!c.external.documentId || documents.get(c.external.documentId)?.type === "pdf"),
      );
    } else requireValid(!invoice.external);
    // Either side can be split. Restrict both cases to plain EUR because
    // no rule allocates a shared fee or exchange difference across shares.
    if (p.amount !== invoice.total || m.bankAmount !== r.amountMinor) {
      requireValid(
        p.currency === "EUR" &&
          r.currencyCode === "EUR" &&
          c.rate === "1" &&
          !c.fee &&
          !r.fee?.amount &&
          !r.original &&
          !c.valuations.length,
      );
    } else requireValid(matchesStatement(r, invoice, c.fee ?? 0, c.feeCurrency));
    if (c.confirmed) {
      const calculator = calculatorForRevision(savedReviewRules(c, p.date)?.id);
      requireValid(calculator && !calculator.invoicePreview(
        invoice, p, c, r.currencyCode, balances.before(p.id),
      ).reason);
    } else requireValid(c.rule == null);
    requireValid(
      c.valuations.every(
        (v) =>
          v.currency === p.currency &&
          (v.purpose === "vat" || v.purpose === "income") &&
          euros(p.amount, v) > 0,
      ) &&
        new Set(c.valuations.map((v) => v.purpose)).size ===
          c.valuations.length,
    );
    // A conversion charge has its own expense for reporting. Sharing that expense
    // across settlements would make reversal remove another payment's evidence.
    if (c.fee) {
      requireValid(c.feeExpense && !fees.has(c.feeExpense));
      fees.add(c.feeExpense);
      const fee = expenses.get(c.feeExpense);
      requireValid(
        fee &&
          fee.total === c.fee &&
          fee.currency === c.feeCurrency &&
          fee.items.length === 1 &&
          fee.items[0].category === "conversion",
      );
      const d = index.draft(fee);
      requireValid(
        d.payments.length === 1 &&
          d.payments[0].method === "conversion" &&
          d.payments[0].amount === fee.total &&
          d.payments[0].date === c.date,
      );
    } else requireValid(!c.feeExpense);
  }
  const pairs = new Set<string>();
  for (const m of b.matches) {
    const r = transactions.get(m.bankId),
      p = payments.get(m.paymentId);
    requireValid(
      p &&
        r &&
        p.method === "bank" &&
        r.amountMinor > 0 === salePayments.has(p.id),
    );
    requireValid(!pairs.has(m.bankId + p.id));
    pairs.add(m.bankId + p.id);
    if (!salePayments.has(p.id)) {
      requireValid(
        p.currency === r.currencyCode
          ? m.amount === m.bankAmount && m.rate === "1"
          : convert(m.amount, p.currency, r.currencyCode, m.rate) ===
              m.bankAmount,
      );
    }
    linked.set(p.id, (linked.get(p.id) ?? 0) + m.amount);
  }
  // Each payment belongs in full to one target, even when only some of it
  // is matched. The bank-side limit is checked separately after classifications.
  for (const p of payments.values())
    requireValid(
      assigned.get(p.id) === p.amount && (linked.get(p.id) ?? 0) <= p.amount,
    );
  const feeValues = conversionFees(data);
  const statementFor = feeStatementIndex(data);
  for (const e of expenses.values()) {
    const draft = index.draft(e);
    const release = e.confirmed ? expenseValidationRules(e.rule, e.currency) : reportingRules;
    const calculator = calculatorForRevision(release?.id);
    requireValid(calculator);
    const { assetOptions, expensePreview } = calculator;
    requireValid(
      e.items.every((i) => i.vat !== "foreign" || i.foreignRate > 0),
    );
    requireValid(
      e.documents.every((id) => documents.has(id)) &&
        e.documents.length === new Set(e.documents).size,
    );
    requireValid(!e.external || e.reference.length);
    requireValid(!e.feeStatementKept || exemptFee(e));
    requireValid(!e.oneOffConversionFee || (fees.has(e.id) && yearEndConversionFee(draft)));
    requireValid(
      e.valuations.every(
        (v) => v.currency === e.currency && euros(e.total, v) > 0,
      ) &&
        new Set(e.valuations.map((v) => v.purpose)).size ===
          e.valuations.length,
    );
    requireValid(
      e.items.every(
        (i) =>
          !!assetOptions(i, e) === draft.assets.some((a) => a.itemId === i.id),
      ),
    );
    requireValid(
      draft.assets.every((a) =>
        assetOptions(
          e.items.find((i) => i.id === a.itemId)!,
          e,
        ),
      ),
    );
    requireValid(
      draft.payments.every(
        (p) => (p.method === "conversion") === fees.has(e.id),
      ),
    );
    requireValid(progress(draft.payments, e.total).remaining >= 0);
    const preview = expensePreview(draft, feeValues.get(e.id), statementFor(draft));
    requireValid(preview.total.gross === e.total);
    requireValid(e.confirmed ? !preview.reasons.length : e.rule === null);
  }
  const classified = new Set<string>(),
    legs = new Set<string>();
  for (const c of b.classifications) {
    const r = transactions.get(c.bankId);
    requireValid(r && !classified.has(r.id));
    classified.add(r.id);
    if (c.conversionId) {
      const conv = b.conversions.find((x) => x.id === c.conversionId);
      requireValid(c.kind === "transfer" && conv);
      const bank = transactions.get(
        index.links.get(conv.paymentId)![0].bankId,
      )!;
      const role = conversionLeg(
        conv,
        payments.get(conv.paymentId)!,
        r,
        bank.currencyCode,
      );
      // The source statement can document receipt, principal and fee once
      // each. Equal-valued rows cannot both stand for the same leg.
      requireValid(role && !legs.has(conv.id + role));
      legs.add(conv.id + role);
    }
    requireValid(c.kind === "personal" || c.amount === Math.abs(r.amountMinor));
    if (r.amountMinor < 0)
      requireValid(
        [
          "personal",
          "personalTax",
          "transfer",
          "tax",
          "refund",
          "other",
        ].includes(c.kind),
      );
    else requireValid(c.kind !== "personalTax");
    // Older backups could mark an out-of-scope transfer as reconciled.
    // It has no postings and stays outside tax totals.
    const legacyTransfer = c.kind === "transfer" && c.rule === undefined && c.confirmed;
    if (!c.confirmed) requireValid(c.rule == null);
    else if (!legacyTransfer) {
      const calculator = calculatorForRevision(savedReviewRules(c, r.date)?.id);
      requireValid(calculator && !calculator.directPreview(c, r, c.status).reason);
    }
  }
  for (const [id, amount] of bankBalances(b))
    requireValid(amount <= Math.abs(transactions.get(id)!.amountMinor));
}
