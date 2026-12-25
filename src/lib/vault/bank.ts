import {
  previewUndo,
  summarizeImport,
  importReceiptSchema,
} from "../import-history";
import { profileChange, type ImportProfile } from "../import-profiles";
import { isSelectableCategory } from "../expense-categories";
import { billPairs } from "../bill-pairs";
import { z } from "zod";
import {
  accountLookup,
  accountKey,
  previewImport,
  resolvedImport,
  statementRowSchema,
  type BankTransaction,
} from "../bank";
import {
  expenseSchema,
  expenseMatchUndo,
  taxFacts,
  undoConflict,
  assetSchema,
  matchSchema,
  paymentSchema,
  classificationSchema,
  sameClassification,
  emptyLedger,
  bankBalances,
  invoiceBalances,
  orderInstalments,
  newExpense,
  documentSchema,
  draftOf,
  indexLedger,
  feeStatementIndex,
  evidence,
  type Draft,
  type BankSaveResult,
  type Ledger,
  type ExpensePayment,
  type Expense,
} from "../ledger";
import { bankRateMethod, rateSchema, valuationSchema, settlement } from "../exchange";
import { currencyCodes } from "../billing";
import { externalInvoiceSchema, externalSale } from "../external-invoice";
import { finance } from "../ledger-validation";
import {
  expensePreview,
  conversionFees,
  currentConfirmation,
} from "../accounting";
import { rulesForDate } from "../tax-rules";
import { taxSettingsOn } from "../profile-history";
import {
  parseWorkspaceBackup,
  type WorkspaceBackup,
} from "../workspace-backup";
import { invalid } from "./workspace";

function confirmationRule(date: string) {
  const rules = rulesForDate(date);
  if (!rules) invalid("No verified rules for this tax year.");
  return rules.id;
}

const revision = z.int().nonnegative(),
  id = z.uuid();
const schema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("profile"),
    revision,
    accountId: id,
    profile: profileChange,
  }),
  z.strictObject({ action: z.literal("deleteProfile"), revision, id }),
  z.strictObject({
    action: z.literal("undoImport"),
    id,
    revision,
  }),
  z.strictObject({
    action: z.literal("import"),
    filename: importReceiptSchema.shape.filename.optional(),
    excluded: importReceiptSchema.shape.excluded.default(0),
    profile: profileChange.optional(),
    revision: revision.optional(),
    addAccount: z.boolean().optional(),
    rows: z.array(statementRowSchema).min(1).max(10000),
    expectedIndices: z.array(z.int().nonnegative()).min(1).max(10000),
    decisions: z
      .array(
        z.strictObject({
          index: z.int().nonnegative(),
          bankId: id,
          choice: z.enum(["skip", "import"]),
        }),
      )
      .max(10000)
      .default([]),
  }),
  z.strictObject({
    action: z.literal("bills"),
    revision,
    bankId: id,
    parts: z
      .array(
        z.strictObject({
          expenseId: id,
          paymentId: id.nullable(),
          amount: z.int().positive(),
        }),
      )
      .length(2),
  }),
  z.strictObject({ action: z.literal("deleteExpense"), id, revision }),
  z.strictObject({ action: z.literal("remove"), id, revision }),
  z.strictObject({ action: z.literal("undo"), token: id, revision }),
  z.strictObject({
    action: z.literal("reopen"),
    kind: z.enum(["bank", "expense", "sale"]),
    id,
    revision,
  }),
  z.strictObject({
    action: z.literal("unlink"),
    bankId: id,
    matchId: id,
    payment: z.enum(["keep", "remove", "undoMatch", "deleteExpense"]),
    revision,
  }),
  z.strictObject({
    action: z.literal("classify"),
    bankId: id,
    entry: classificationSchema.nullable(),
    revision,
  }),
  z.strictObject({
    action: z.literal("expense"),
    bankId: id.optional(),
    replacePersonal: id.optional(),
    expense: expenseSchema,
    assets: z.array(assetSchema),
    payments: z.array(paymentSchema.extend({ links: z.array(matchSchema) })),
    confirm: z.enum(["review", "confirm", "keep"]),
    documents: z.array(documentSchema),
    revision,
  }),
  z.strictObject({
    action: z.literal("confirm"),
    ids: z.array(id).min(1),
    revision,
  }),
  z.strictObject({
    action: z.literal("allocate"),
    revision,
    bankId: id,
    replacePersonal: id.optional(),
    date: z.iso.date(),
    parts: z
      .array(
        z.strictObject({ invoiceId: z.string(), amount: z.int().positive() }),
      )
      .min(1)
      .max(500),
  }),
  z.strictObject({
    action: z.literal("receipt"),
    bankId: id,
    replacePersonal: id.optional(),
    invoiceId: z.string().optional(),
    external: externalInvoiceSchema.optional(),
    documents: z.array(documentSchema).max(1).default([]),
    date: z.iso.date(),
    conversionDate: z.iso.date(),
    source: z.string().trim().min(1).max(250),
    rate: rateSchema,
    rateMethod: bankRateMethod.optional(),
    fee: z.int().nonnegative().nullable(),
    feeCurrency: z.enum(currencyCodes),
    valuations: z.array(valuationSchema),
    revision,
  }),
  z.strictObject({
    action: z.literal("reviewSale"),
    oneOff: z.literal(true).optional(),
    correction: z.strictObject({
      fee: z.int().nonnegative().nullable(),
      feeCurrency: z.enum(currencyCodes),
      rate: rateSchema,
      rateMethod: bankRateMethod,
      source: z.string().trim().min(1).max(250),
    }).optional(),
    payment: z
      .strictObject({
        date: z.iso.date(),
        conversionDate: z.iso.date(),
        source: z.string().trim().min(1).max(250),
      })
      .optional(),
    fxReviewed: z.boolean().optional(),
    id,
    vatDate: z.iso.date().nullable(),
    confirmed: z.boolean(),
    valuations: z.array(valuationSchema).max(2),
    revision,
  }),
  z.strictObject({
    action: z.literal("reverse"),
    bankId: id,
    paymentId: id.optional(),
    revision,
  }),
]);
const uuid = () => crypto.randomUUID();
function archive(b: Ledger, record: string, action: string, before: unknown) {
  b.history.push({
    revision: b.revision,
    record,
    action,
    at: new Date().toISOString(),
    before: JSON.stringify(before),
  });
}
function recordFee(
  b: Ledger, status: Expense["status"], date: string,
  terms: { fee: number | null; feeCurrency: ExpensePayment["currency"] },
  account: string, reference: string,
) {
  if (!terms.fee) return null;
  const fee = newExpense(status, date, terms.fee, terms.feeCurrency);
  fee.supplier = account;
  fee.reference = reference;
  fee.items[0].category = "conversion";
  fee.items[0].vat = "exempt";
  b.expenses.push(fee);
  // The net credit already reflects this charge. A bank match here would
  // consume the fee a second time if the source statement arrives later.
  addPayment(b, fee.id, "expense", {
    id: uuid(), method: "conversion", date, amount: fee.total, currency: fee.currency, links: [],
  });
  return fee.id;
}
function addPayment(
  b: Ledger,
  target: string,
  kind: "invoice" | "expense",
  { links, ...payment }: ExpensePayment,
  allocationId: string = uuid(),
) {
  // The allocation answers which bill or invoice was paid. The links
  // answer which bank rows prove it. A recorded payment may have none.
  b.payments.push(payment);
  b.allocations.push({
    id: allocationId,
    kind,
    target,
    amount: payment.amount,
    paymentId: payment.id,
  });
  for (const link of links) {
    if (link.paymentId !== payment.id)
      invalid("Check payment amounts, document links and classifications.");
    b.matches.push(link);
  }
}
function reconcileInstalments(b: Ledger, targets: Set<string>, reviewing?: string) {
  const ordered = orderInstalments(b, targets);
  if (ordered === b) return;
  const prior = invoiceBalances(b);
  const next = invoiceBalances(ordered);
  b.allocations = ordered.allocations;
  // A changed cumulative starting amount can move rounding cents. Reopen
  // only affected confirmations, excluding the payment under explicit review.
  for (const sale of b.conversions) {
    if (!sale.confirmed || sale.paymentId === reviewing ||
        prior.before(sale.paymentId) === next.before(sale.paymentId)) continue;
    archive(b, sale.id, "reopen", sale);
    sale.confirmed = false;
    sale.rule = null;
  }
}
function detach(b: Ledger, ids: Set<string>) {
  b.payments = b.payments.filter((p) => !ids.has(p.id));
  b.allocations = b.allocations.filter((a) => !ids.has(a.paymentId));
  b.matches = b.matches.filter((m) => !ids.has(m.paymentId));
}
function deleteExpense(b: Ledger, draft: Draft) {
  const { expense, payments, assets } = draft;
  if (b.conversions.some((c) => c.feeExpense === expense.id))
    invalid("Reverse the bank conversion to change this fee or its payment.");
  archive(b, expense.id, "deleteExpense", draft);
  detach(b, new Set(payments.map((p) => p.id)));
  const ids = new Set(assets.map((asset) => asset.id));
  b.assets = b.assets.filter((asset) => !ids.has(asset.id));
  b.expenses = b.expenses.filter((e) => e.id !== expense.id);
}

function confirm(d: Draft, feeValue: number | undefined, statement?: BankTransaction) {
  const preview = expensePreview(d, feeValue, statement);
  const reason = preview.reasons[0];
  if (reason) invalid(reason);
  d.expense.confirmed = true;
  // The preview has checked all dates, including cross-year rent.
  d.expense.rule = preview.revision;
}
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
  const req = schema.parse(input);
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
  req: Exclude<z.infer<typeof schema>, { action: "undo" }>,
): BankSaveResult {
  const rows = (data.transactions ??= []),
    b = data.ledger ?? emptyLedger();
  if (req.revision !== undefined && req.revision !== b.revision)
    invalid("This transaction changed. Reopen it and try again.", 409);
  data.transactions = rows;
  data.ledger = b;
  if (data.version < 6) data.version = 6;
  const accounts = (data.bankAccounts ??= []);
  b.revision++;
  // Release just the personal share the editor opened. Otherwise the new
  // allocation and the old share would both consume the same bank amount.
  if (
    (req.action === "expense" ||
      req.action === "receipt" ||
      req.action === "allocate") &&
    req.replacePersonal
  ) {
    const old = b.classifications.find(
      (c) =>
        c.bankId === req.bankId &&
        c.id === req.replacePersonal &&
        c.kind === "personal",
    );
    if (
      !old ||
      (req.action === "expense" &&
        !req.payments.some((p) => p.links.some((m) => m.bankId === old.bankId)))
    )
      invalid("This transaction changed. Reopen it and try again.", 409);
    archive(b, old.bankId, "reclassify", old);
    b.classifications = b.classifications.filter((c) => c !== old);
  }
  function enableImports() {
    data.version = 8;
    b.adjustments ??= [];
    b.imports ??= [];
    b.profiles ??= [];
  }
  function saveProfile(
    change: z.infer<typeof profileChange>,
    accountId: string,
  ) {
    enableImports();
    const profiles = b.profiles!;
    if (!accounts.some((a) => a.id === accountId))
      invalid("Choose the exact bank account.");
    const index = profiles.findIndex((p) => p.id === change.id);
    if (change.id && index < 0)
      invalid("This transaction changed. Reopen it and try again.", 409);
    if (
      profiles.some(
        (p) =>
          p.id !== change.id &&
          p.name.toLowerCase() === change.settings.name.toLowerCase(),
      )
    )
      invalid("This profile name is already in use.");
    const profile: ImportProfile = {
      ...change.settings,
      id: change.id ?? uuid(),
      accountId,
    };
    if (index < 0) profiles.push(profile);
    else profiles[index] = profile;
  }
  if (req.action === "profile") {
    saveProfile(req.profile, req.accountId);
    return { ok: true };
  }
  if (req.action === "deleteProfile") {
    const index = b.profiles?.findIndex((p) => p.id === req.id) ?? -1;
    if (index < 0)
      invalid("This transaction changed. Reopen it and try again.", 409);
    b.profiles!.splice(index, 1);
    return { ok: true };
  }
  if (req.action === "undoImport") {
    const batch = b.imports?.find((item) => item.id === req.id);
    if (!batch || batch.undoneAt)
      invalid("This transaction changed. Reopen it and try again.", 409);
    const preview = previewUndo(batch, rows, b);
    if (preview.blocked) invalid("Remove links and classifications first.");
    // Overlapping statements may contain the same transactions. Only the
    // batch that inserted a row owns its ID, even after subsequent imports.
    const ids = new Set(batch.rowIds);
    data.transactions = rows.filter((row) => !ids.has(row.id));
    batch.undoneAt = new Date().toISOString();
    archive(b, batch.id, "undoImport", batch.rowIds);
    return { ok: true };
  }
  if (req.action === "import") {
    if (
      req.filename &&
      (req.addAccount === undefined || req.revision === undefined)
    )
      invalid("Choose the exact bank account.");
    const names = accountLookup(accounts);
    const byId = new Map(accounts.map((a) => [a.id, a.name]));
    const first = req.rows[0];
    const targetId = first.accountId;
    for (const row of req.rows) {
      const key = accountKey(row.account);
      if (
        req.addAccount !== undefined &&
        (row.account !== first.account || row.accountId !== targetId)
      )
        invalid("Choose the exact bank account.");
      if (row.accountId) {
        if (req.addAccount || byId.get(row.accountId) !== row.account)
          invalid("Choose the exact bank account.");
      } else {
        const match = names.get(key);
        if (
          match === null ||
          req.addAccount === false ||
          (match && req.addAccount && row === first)
        )
          invalid("Choose the exact bank account.");
        if (!match) {
          const id = uuid();
          names.set(key, id);
          accounts.push({ id, name: row.account });
        }
        row.accountId = names.get(key)!;
      }
    }
    // Recheck after resolving account IDs. Comparing just the count would
    // miss a different occurrence of a repeated purchase being selected.
    const freshIndices = resolvedImport(
      previewImport(rows, req.rows),
      req.decisions,
    );
    if (
      !freshIndices ||
      freshIndices.length !== req.expectedIndices.length ||
      freshIndices.some((v, i) => v !== req.expectedIndices[i])
    )
      invalid(
        "The statement preview changed. Check the transactions again.",
        409,
      );
    if (rows.length + freshIndices.length > 100000)
      invalid(
        "This import would exceed the limit of 100,000 bank transactions.",
      );
    if (req.profile) saveProfile(req.profile, first.accountId!);
    const added = freshIndices.map((i) => ({
      ...req.rows[i],
      id: uuid(),
      version: 1,
    }));
    rows.push(...added);
    if (req.filename) {
      enableImports();
      b.imports!.push({
        id: uuid(),
        at: new Date().toISOString(),
        filename: req.filename,
        accountId: first.accountId!,
        ...summarizeImport(req.rows, added),
        rowIds: added.map((r) => r.id),
        skipped: req.rows.length - added.length,
        disputed: req.decisions.length,
        excluded: req.excluded,
      });
    }
    return {
      imported: freshIndices.length,
      skipped: req.rows.length - freshIndices.length,
      disputed: req.decisions.length,
    };
  }
  if (req.action === "remove") {
    const index = rows.findIndex((r) => r.id === req.id);
    if (
      index < 0 ||
      b.matches.some((m) => m.bankId === req.id) ||
      b.classifications.some((c) => c.bankId === req.id)
    )
      invalid("Remove links and classifications first.");
    archive(b, req.id, "remove", rows[index]);
    rows.splice(index, 1);
  }
  if (req.action === "reopen") {
    const record =
      req.kind === "bank"
        ? b.classifications.find((c) => c.bankId === req.id)
        : req.kind === "sale"
          ? b.conversions.find((c) => c.id === req.id)
          : b.expenses.find((e) => e.id === req.id);
    if (!record?.confirmed)
      invalid("This transaction changed. Reopen it and try again.", 409);
    archive(b, req.id, "reopen", record);
    record.confirmed = false;
    if ("rule" in record) record.rule = null;
    if ("fxReviewed" in record) record.fxReviewed = false;
    return { ok: true, notice: "Reopened for tax review." };
  }
  if (req.action === "classify") {
    if (req.entry && req.entry.bankId !== req.bankId)
      invalid("Invalid request.");
    const old = b.classifications.find((c) => c.bankId === req.bankId);
    const row = rows.find((r) => r.id === req.bankId);
    if (req.entry) {
      if (!row) invalid("Invalid request.");
      if (old?.confirmed && sameClassification(old, req.entry)) {
        req.entry.confirmed = true;
        req.entry.rule = old.rule;
      } else {
        req.entry.rule = req.entry.confirmed ? confirmationRule(row.date) : null;
      }
    }
    if (old) archive(b, req.bankId, req.action, old);
    b.classifications = b.classifications.filter(
      (c) => c.bankId !== req.bankId,
    );
    if (req.entry) b.classifications.push(req.entry);
    // A transfer can be the only evidence for a fee on another record.
    // Reassess it against the new links before retaining its confirmation.
    if (old?.conversionId && old.conversionId !== req.entry?.conversionId) {
      const feeId = b.conversions.find((c) => c.id === old.conversionId)?.feeExpense;
      const fee = b.expenses.find((e) => e.id === feeId);
      if (fee?.confirmed && evidence(fee, feeStatementIndex(finance(data))(draftOf(b, fee))) === "Missing evidence") {
        archive(b, fee.id, "reopen", fee);
        fee.confirmed = false;
        fee.rule = null;
      }
    }
    const partial =
      row && (bankBalances(b).get(row.id) ?? 0) < -row.amountMinor;
    return {
      ok: true,
      continueBank:
        partial &&
        (req.entry ||
          (old?.kind === "personal" &&
            b.matches.some((m) => m.bankId === req.bankId)))
          ? row.id
          : undefined,
      releasedBank: !req.entry ? req.bankId : undefined,
      notice:
        !req.entry && old?.kind === "personal" && partial
          ? "Personal allocation removed."
          : req.entry?.kind === "personal" && !req.entry.confirmed
            ? "Marked as personal. Tax confirmation is still required."
            : "Classification updated.",
    };
  }
  if (req.action === "deleteExpense") {
    const expense = b.expenses.find((e) => e.id === req.id);
    if (!expense) invalid("This transaction changed. Reopen it and try again.", 409);
    deleteExpense(b, draftOf(b, expense));
    return { ok: true, notice: "Expense deleted." };
  }
  if (req.action === "unlink") {
    const link = b.matches.find(
      (m) => m.id === req.matchId && m.bankId === req.bankId,
    );
    const target = b.allocations.find(
      (a) => a.paymentId === link?.paymentId && a.kind === "expense",
    );
    const expense = b.expenses.find((e) => e.id === target?.target);
    if (!link || !expense)
      invalid("This transaction changed. Reopen it and try again.", 409);
    const draft = draftOf(b, expense);
    const payment = draft.payments.find((p) => p.id === link.paymentId)!;
    // Undo depends on what the match originally created. A pre-existing
    // payment can remain paid even when its bank evidence was incorrect.
    const plan = expenseMatchUndo(draft, payment, link);
    if (req.payment === "deleteExpense" && !plan.deleteExpense)
      invalid("This transaction changed. Reopen it and try again.", 409);
    if (req.payment === "deleteExpense") {
      deleteExpense(b, draft);
      return { ok: true, releasedBank: req.bankId, notice: "Classification undone and expense deleted." };
    }
    archive(b, expense.id, "unlink", draft);
    if (req.payment === "remove" || (req.payment === "undoMatch" && plan.removePayment)) {
      if (payment.links.length > 1)
        invalid(
          "Unlink the other bank transactions before removing this payment.",
        );
      detach(b, new Set([payment.id]));
      expense.confirmed = false;
      expense.rule = null;
      return {
        ok: true,
        releasedBank: req.bankId,
        notice: "Payment removed. Review the expense again.",
      };
    }
    b.matches = b.matches.filter((m) => m.id !== link.id);
    if (expense.confirmed && evidence(expense, feeStatementIndex(finance(data))(draftOf(b, expense))) === "Missing evidence") {
      expense.confirmed = false;
      expense.rule = null;
      return { ok: true, releasedBank: req.bankId, notice: "Bank link removed. Check the fee evidence again." };
    }
    return {
      ok: true,
      releasedBank: req.bankId,
      notice: req.payment === "undoMatch" ? "Match undone. Expense kept." : "Bank link removed. Payment retained.",
    };
  }
  if (req.action === "confirm") {
    const index = indexLedger(b);
    const books = finance(data);
    const fees = conversionFees(books);
    const statementFor = feeStatementIndex(books);
    const expenses = new Map(b.expenses.map((e) => [e.id, e]));
    for (const id of new Set(req.ids)) {
      const e = expenses.get(id);
      if (!e || currentConfirmation(index.draft(e)))
        invalid("This transaction changed. Reopen it and try again.", 409);
      const draft = index.draft(e);
      confirm(draft, fees.get(id), statementFor(draft));
      archive(b, id, "confirmed", draft);
    }
  }
  if (req.action === "expense") {
    const e = req.expense,
      previous = b.expenses.find((x) => x.id === e.id);
    const index = indexLedger(b);
    const books = finance(data);
    const feeValue = conversionFees(books).get(e.id);
    const statement = feeStatementIndex(books)(req);
    const old = previous ? index.draft(previous) : null;
    // A retired category can stay on its original line, never on a new one.
    for (const item of e.items) {
      if (!isSelectableCategory(item.category) &&
          !previous?.items.some((prior) => prior.id === item.id && prior.category === item.category))
        invalid("This category is no longer available. Choose another expense category.");
    }
    if (old) {
      if (
        old.payments.some(
          (p) =>
            p.links.length > 1 &&
            !req.payments.some((next) => next.id === p.id),
        )
      )
        invalid(
          "Unlink the other bank transactions before removing this payment.",
        );
      archive(b, e.id, "edited", old);
      // The form sends a complete replacement. Keep the old index for
      // allocation IDs and remove obsolete links and assets before rebuilding.
      detach(b, new Set(old.payments.map((p) => p.id)));
      const items = new Set(old.expense.items.map((i) => i.id));
      b.assets = b.assets.filter((a) => !items.has(a.itemId));
      b.expenses = b.expenses.filter((x) => x.id !== e.id);
    }
    if (
      !req.assets.every((a) => e.items.some((i) => i.id === a.itemId)) ||
      !req.documents.every((d) => e.documents.includes(d.id))
    )
      invalid("Invalid request.");
    b.documents.push(...req.documents);
    b.assets.push(...req.assets);
    const savedPayments = new Map(old?.payments.map((p) => [p.id, p]));
    for (const p of req.payments) {
      const prior = savedPayments.get(p.id);
      const priorLinks = new Map(prior?.links.map((link) => [link.id, link]));
      for (const link of p.links) {
        const previousLink = priorLinks.get(link.id);
        // Derive origin in the ledger. Editor submissions cannot promote a match.
        delete link.created;
        if (previousLink?.bankId === link.bankId && previousLink.created)
          link.created = previousLink.created;
        else if (!prior && req.bankId === link.bankId)
          link.created = old ? "payment" : "expense";
      }
      addPayment(b, e.id, "expense", p, index.targets.get(p.id)?.id);
    }
    // A match may change the available evidence without changing taxFacts.
    // Carry a review forward only if the new draft still qualifies.
    e.confirmed = false;
    e.rule = null;
    if (req.confirm === "confirm") confirm(req, feeValue, statement);
    else if (
      old && currentConfirmation(old) && taxFacts(old) === taxFacts(req) &&
      !expensePreview(req, feeValue, statement).reasons.length
    ) {
      e.confirmed = true;
      e.rule = old.expense.rule;
    }
    if (e.confirmed)
      archive(b, e.id, "confirmed", {
        expense: e,
        payments: req.payments,
        assets: req.assets,
      });
    b.expenses.push(e);
    const linked = new Set(
      req.payments.flatMap((p) => p.links.map((m) => m.bankId)),
    );
    if (req.bankId) {
      const current = rows.find((r) => r.id === req.bankId);
      if (
        current &&
        (bankBalances(b).get(current.id) ?? 0) < -current.amountMinor
      )
        return { ok: true, continueBank: current.id };
      return { ok: true };
    }
    if (linked.size) {
      const balances = bankBalances(b);
      const split = rows.find(
        (r) => linked.has(r.id) && (balances.get(r.id) ?? 0) < -r.amountMinor,
      );
      if (split)
        return { ok: true, continueBank: split.id, revision: b.revision };
    }
  }
  if (req.action === "bills") {
    const row = rows.find((r) => r.id === req.bankId);
    if (!row || row.amountMinor >= 0) invalid("Invalid request.");
    const index = indexLedger(b);
    const available = {
      ...row,
      amountMinor: row.amountMinor + (bankBalances(b).get(row.id) ?? 0),
    };
    const pair = billPairs(b.expenses.map(index.draft), available).find(
      (pair) =>
        pair.every(
          (s, k) =>
            s.expenseId === req.parts[k].expenseId &&
            s.paymentId === req.parts[k].paymentId &&
            s.amount === req.parts[k].amount,
        ),
    );
    if (!pair)
      invalid("This transaction changed. Reopen it and try again.", 409);
    for (const share of pair) {
      const e = b.expenses.find((e) => e.id === share.expenseId)!;
      archive(b, e.id, "linkBills", index.draft(e));
      const paymentId = share.paymentId ?? uuid(),
        amount = share.amount;
      const link = {
        id: uuid(),
        paymentId,
        bankId: row.id,
        amount,
        bankAmount: amount,
        rate: "1",
      };
      // Matching a saved payment adds evidence. Creating a payment changes
      // the cash date or paid amount used by the expense preview.
      if (share.paymentId) b.matches.push(link);
      else {
        addPayment(b, e.id, "expense", {
          id: paymentId,
          method: "bank",
          currency: e.currency,
          amount,
          date: row.date,
          links: [{ ...link, created: "payment" }],
        });
        e.confirmed = false;
        e.rule = null;
      }
    }
    return { ok: true };
  }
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
  if (req.action === "reviewSale") {
    const c = b.conversions.find((c) => c.id === req.id);
    if (!c) invalid("Invalid request.");
    const p = b.payments.find((p) => p.id === c.paymentId)!;
    const match = b.matches.find((m) => m.paymentId === p.id)!;
    archive(b, c.id, "reviewSale", { conversion: c, payment: p, match });
    if (req.payment) {
      const { date, conversionDate, source } = req.payment;
      if (conversionDate < date)
        invalid("Enter the source and a conversion date on or after payment.");
      if (c.feeExpense && c.date !== conversionDate)
        invalid(
          "Reverse the bank conversion to change this fee or its payment.",
        );
      if (p.date !== date) {
        p.date = date;
        const target = b.allocations.find((a) => a.paymentId === p.id)!.target;
        reconcileInstalments(b, new Set([target]), p.id);
      }
      c.date = conversionDate;
      c.source = source;
    }
    if (req.correction) {
      // Only a pending match with no fee expense can be resolved in place.
      // Never replace an existing expense, payment, document or transfer.
      const row = rows.find((r) => r.id === match.bankId)!;
      if (c.confirmed || c.feeExpense || p.currency === row.currencyCode ||
          row.fee?.amount || b.classifications.some((a) => a.conversionId === c.id))
        invalid("Reverse the bank conversion to change this fee or its payment.");
      const f = finance(data);
      const target = b.allocations.find((a) => a.paymentId === p.id)!.target;
      const invoice = f.invoices.find((i) => i.id === target)!;
      Object.assign(c, req.correction);
      match.rate = c.rate;
      c.feeExpense = recordFee(b, taxSettingsOn(f, c.date).vatStatus, c.date, c, row.account, invoice.number);
    }
    if (req.oneOff) c.oneOff = true;
    else delete c.oneOff;
    c.vatDate = req.vatDate;
    c.confirmed = req.confirmed;
    c.rule = req.confirmed ? confirmationRule(p.date) : null;
    // A prior review cannot authorise changed dates or valuations.
    if (req.fxReviewed !== undefined || c.fxReviewed !== undefined)
      c.fxReviewed = req.confirmed && req.fxReviewed === true;
    c.valuations = req.valuations;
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
    detach(b, new Set([c.paymentId, ...(d?.payments.map((p) => p.id) ?? [])]));
    b.expenses = b.expenses.filter((e) => e.id !== c.feeExpense);
    b.conversions = b.conversions.filter((x) => x.id !== c.id);
    return { ok: true, notice: "Invoice payment reversed." };
  }
  return { ok: true };
}
