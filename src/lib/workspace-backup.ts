/**
 * @file Portable business snapshot shared by vault decryption, imports and local
 * writes. Ownership, sessions and keys stay outside this format. See docs/backups.md
 * for compatible versions and separate document bytes.
 */

import { detailsFields, taxFields, profileHistorySchema, matchesLatest } from "./profile-history";
import { documentSchema, ledgerSchema, emptyLedger } from "./ledger";
import { finance, validateLedger } from "./ledger-validation";
import { accountSchema, bankReference, bankTransactionSchema } from "./bank";
import { checkDocument, issuedSchema } from "./invoice-issue";
import { emailAttemptSchema, followsAttempt, type EmailAttempt } from "./invoice-send";
import {
  manualDeliverySchema,
  validDeliveryChange,
  type ManualDelivery,
} from "./invoice-delivery";
import { invoiceNumber, numberingSchema, logoSchema } from "./invoice-number";
import { z } from "zod";

// This is a portable data format, not a database dump. Authentication records,
// workspace ownership and device secrets must never be included.
export const MAX_BACKUP_BYTES = 64 * 1024 * 1024;
export const BACKUP_FORMAT = "freiberio-workspace";
const id = z.string().min(1).max(100);

const text = (length: number) => z.string().max(length);

const timestamp = z.iso.datetime();
const integer = z.number().int().min(0).max(2_147_483_647);
const money = integer;
const currency = z.string().regex(/^[A-Z]{3}$/);
const address = {
  addressLine1: text(200),
  addressLine2: text(200),
  postalCode: text(20),
  city: text(100),
  countryCode: text(2),
};

const profileSchema = z.strictObject({
  numbering: numberingSchema.optional(),
  logo: logoSchema.optional(),
  ...detailsFields,
  ...taxFields,
  history: profileHistorySchema.optional(),
  accountHolder: text(200),
  iban: text(34),
  bic: text(11),
  currencyCode: currency,
  defaultHourlyRateMinor: money.nullable(),
  paymentTermsDays: integer.max(365),
  updatedAt: timestamp,
}).refine(matchesLatest);

const clientSchema = z.strictObject({
  id,
  name: text(120).min(1),
  email: text(254).nullable(),
  notes: text(2000),
  billingCurrency: currency,
  hourlyRateMinor: money.nullable(),
  billingName: text(200),
  ...address,
  vatId: text(50),
  archived: z.boolean(),
  createdAt: timestamp,
});

const projectSchema = z.strictObject({
  id,
  clientId: id,
  name: text(120).min(1),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  billable: z.boolean(),
  currencyCode: currency,
  hourlyRateMinor: money.nullable(),
  archived: z.boolean(),
  createdAt: timestamp,
});

const entrySchema = z.strictObject({
  id,
  projectId: id,
  description: text(2000),
  status: z.enum(["NON_BILLABLE", "UNBILLED", "BILLED"]),
  startedAt: timestamp,
  endedAt: timestamp.nullable(),
  durationSeconds: integer.nullable(),
  invoiceLineId: id.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

const sourceSchema = z.strictObject({
  id,
  updatedAt: timestamp,
  description: text(2000),
  projectId: id,
  projectName: text(120),
  startedAt: timestamp,
  durationSeconds: integer.positive(),
});

const lineSchema = z.strictObject({
  id,
  position: integer,
  description: text(2000),
  quantity: text(20).regex(/^\d{1,6}(\.\d{1,6})?$/),
  unit: z.enum(["HOUR", "ITEM"]),
  unitRateMinor: money,
  amountMinor: money,
  vatRateBasisPoints: integer.max(10000).nullable(),
  vatReasonCode: text(40).nullable(),
  vatReasonText: text(500),
  vatAmountMinor: money.nullable(),
  trackedSeconds: integer.nullable(),
  sourceEntries: z.array(sourceSchema).max(500),
});

export const invoiceSchema = z.strictObject({
  id,
  clientId: id,
  clientName: text(120),
  issued: issuedSchema.optional(),
  replacementOf: id.optional(),
  title: text(200),
  currencyCode: currency,
  periodFrom: z.iso.date().nullable(),
  periodTo: z.iso.date().nullable(),
  notes: text(2000),
  subtotalMinor: money,
  vatMinor: money.nullable(),
  totalMinor: money.nullable(),
  version: integer.positive(),
  createdAt: timestamp,
  updatedAt: timestamp,
  lines: z.array(lineSchema).max(500),
});

// Corrections and cancellations share an invoice ID but each has its own number.
// Storage metadata can change on restore without changing the issued document.
const invoicePdfSchema = z.strictObject({
  invoiceId: id,
  number: text(40).min(1),
  file: documentSchema,
});

/**
 * Check record shapes and collection limits. Call parseWorkspaceBackup to also
 * validate version-specific relationships.
 */
export const workspaceBackupSchema = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  version: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(5),
    z.literal(6),
    z.literal(7),
    z.literal(8),
  ]),
  bankAccounts: z.array(accountSchema).max(100000).optional(),
  ledger: ledgerSchema.optional(),
  transactions: z.array(bankTransactionSchema).max(100_000).optional(),
  exportedAt: timestamp,
  workspace: z.strictObject({ name: text(200), createdAt: timestamp }),
  businessProfile: profileSchema.nullable(),
  clients: z.array(clientSchema).max(100_000),
  projects: z.array(projectSchema).max(100_000),
  entries: z.array(entrySchema).max(100_000),
  invoices: z.array(invoiceSchema).max(100_000),
  invoiceDeliveries: z.array(manualDeliverySchema).max(100_000).optional(),
  invoiceEmails: z.array(emailAttemptSchema).max(100_000).optional(),
  invoicePdfs: z.array(invoicePdfSchema).max(1000).optional(),
});

/**
 * The complete business graph at one point in time. Document entries reference
 * originals packaged separately by vault/receipts.ts.
 */
export type WorkspaceBackup = z.infer<typeof workspaceBackupSchema>;

/** All separately stored originals, including unlinked evidence and numbered PDFs. */
export function originalFiles(backup: WorkspaceBackup) {
  return [
    ...(backup.ledger?.documents ?? []),
    ...(backup.invoicePdfs ?? []).map((pdf) => pdf.file),
  ];
}

export const invalidBackupMessage =
  "This backup is invalid, incomplete or from an unsupported version.";

/**
 * Read the live workspace format after decryption, restoration or an edit.
 * The schema checks individual records. This pass also checks relationships
 * across collections and upgrades older shapes in memory. Persisting the
 * result requires a separate encrypted save.
 */
export function parseWorkspaceBackup(input: unknown): WorkspaceBackup {
  // Only pre-release Bank annotations are retired. Preserve the statement facts and all other collections.
  if (
    input &&
    typeof input === "object" &&
    "version" in input &&
    (input.version === 3 || input.version === 4) &&
    "transactions" in input &&
    Array.isArray(input.transactions) &&
    !("ledger" in input)
  ) {
    const ledger = emptyLedger();
    const at =
      "exportedAt" in input && typeof input.exportedAt === "string"
        ? input.exportedAt
        : "";
    input = {
      ...input,
      version: 5,
      ledger,
      transactions: input.transactions.map((row) => {
        if (!row || typeof row !== "object") return row;
        const { category, posting, vatMinor, ...original } = row;
        // Keep the original annotations for historical reference only. They are
        // never interpreted as an expense, payment or confirmed tax posting.
        if (
          posting ||
          vatMinor != null ||
          (category && category !== "unclassified")
        )
          ledger.history.push({
            at,
            action: "legacyAnnotation",
            record: original.id,
            before: JSON.stringify({ category, posting, vatMinor }),
          });
        return original;
      }),
    };
  }
  const parsed = workspaceBackupSchema.safeParse(input);
  if (!parsed.success) throw new Error(invalidBackupMessage);
  const data = parsed.data;
  const requireValid = (valid: unknown) => {
    if (!valid) throw new Error(invalidBackupMessage);
  };
  const unique = <T extends { id: string }>(rows: T[]) => {
    const map = new Map(rows.map((row) => [row.id, row]));
    requireValid(map.size === rows.length);
    return map;
  };
  const clients = unique(data.clients);
  const projects = unique(data.projects);
  const entries = unique(data.entries);
  const invoices = unique(data.invoices);
  requireValid(data.version >= 3 === !!data.transactions);
  if (data.version === 5 && data.transactions) {
    // Separate exact historic labels, including ambiguous spelling variants.
    // Seed from the first row so reopening the same ciphertext is deterministic.
    const ids = new Map<string, string>();
    requireValid(!data.bankAccounts);
    for (const row of data.transactions) {
      requireValid(!row.accountId);
      if (!ids.has(row.account)) ids.set(row.account, row.id);
      row.accountId = ids.get(row.account);
    }
    data.bankAccounts = Array.from(ids, ([name, id]) => ({ name, id }));
    data.version = 6;
  }
  requireValid(data.version >= 6 === !!data.bankAccounts);
  const accounts = unique(data.bankAccounts ?? []);
  if (data.transactions) {
    unique(data.transactions);
    const refs = new Set<string>();
    for (const row of data.transactions) {
      requireValid(row.accountId && accounts.has(row.accountId));
      if (!row.externalId) continue;
      const ref = bankReference(row);
      requireValid(!refs.has(ref));
      refs.add(ref);
    }
  }
  requireValid(data.version >= 5 === !!data.ledger);
  if (data.ledger) validateLedger(finance(data));
  const lines = unique(data.invoices.flatMap((invoice) => invoice.lines));
  const numbering = data.businessProfile?.numbering;
  requireValid(
    (!data.businessProfile?.logo || numbering) &&
      (data.version >= 3 || (data.version === 2) === !!numbering),
  );
  // Invoices and corrections share one counter. Two documents can display
  // different prefixes or years and still have reused the same sequence.
  const documents = new Map<string, { invoiceId: string; date: string }>();
  const issuedLines = new Set<string>();
  const sequences = new Set<number>();
  for (const invoice of data.invoices) {
    const doc = invoice.issued;
    if (!doc) continue;
    requireValid(
      numbering &&
        doc.numbering.next < numbering.next &&
        !sequences.has(doc.numbering.next) &&
        !documents.has(doc.number),
    );
    try {
      checkDocument(invoice, doc);
    } catch {
      throw new Error(invalidBackupMessage);
    }
    sequences.add(doc.numbering.next);
    documents.set(doc.number, { invoiceId: invoice.id, date: doc.date });
    invoice.lines.forEach((l) => issuedLines.add(l.id));
  }
  const adjustments = data.ledger?.adjustments;
  requireValid(data.version >= 7 === !!adjustments);
  requireValid((data.version === 8) === !!data.ledger?.profiles);
  requireValid((data.version === 8) === !!data.ledger?.imports);
  if (data.ledger?.profiles) {
    const profiles = data.ledger.profiles;
    unique(profiles);
    requireValid(profiles.every((p) => accounts.has(p.accountId)));
    requireValid(
      new Set(profiles.map((p) => p.name.toLowerCase())).size ===
        profiles.length,
    );
  }
  unique(adjustments ?? []);
  // Replay corrections in saved order. A positive sequence authorises
  // one linked replacement. Zero marks cancellation without replacement.
  const reversals = new Map<string, number>(),
    addresses = new Map<string, string>();
  for (const a of adjustments ?? []) {
    const original = invoices.get(a.originalId);
    const doc = original?.issued;
    requireValid(
      doc &&
        original.version === a.version &&
        a.originalNumber === doc.number &&
        a.date >= doc.date &&
        a.number === invoiceNumber(a.numbering, a.date) &&
        numbering &&
        a.numbering.next < numbering.next &&
        a.numbering.next > doc.numbering.next &&
        !documents.has(a.number) &&
        !sequences.has(a.numbering.next) &&
        !reversals.has(a.originalId) &&
        a.previous === (addresses.get(a.originalId) ?? doc.buyer.addressLine1),
    );
    if (a.kind === "details") {
      requireValid(a.address && a.address !== a.previous);
      addresses.set(a.originalId, a.address);
    } else {
      requireValid(!a.address);
      reversals.set(a.originalId, a.kind === "replace" ? a.numbering.next : 0);
    }
    documents.set(a.number, { invoiceId: a.originalId, date: a.date });
    sequences.add(a.numbering.next);
  }

  if (data.invoicePdfs) {
    // Both collections share one object inventory. A reused ID could overwrite
    // another file when building a backup or activating its replacement.
    const files = originalFiles(data);
    unique(files);
    requireValid(new Set(files.map((file) => file.objectId)).size === files.length);
    const numbers = new Set<string>();
    for (const { invoiceId, number, file } of data.invoicePdfs) {
      requireValid(
        documents.get(number)?.invoiceId === invoiceId &&
          !numbers.has(number) &&
          file.type === "pdf" &&
          file.filename === number + ".pdf",
      );
      numbers.add(number);
    }
  }

  if (data.invoiceEmails) {
    unique(data.invoiceEmails);
    const pdfs = new Map(data.invoicePdfs?.map((pdf) => [pdf.number, pdf]));
    const previous = new Map<string, EmailAttempt>();
    const messages = new Set<string>();
    for (const attempt of data.invoiceEmails) {
      const pdf = pdfs.get(attempt.number);
      requireValid(
        pdf?.invoiceId === attempt.invoiceId &&
          pdf.file.digest === attempt.digest &&
          followsAttempt(attempt, previous.get(attempt.number)),
      );
      if (attempt.result.state === "accepted") {
        requireValid(attempt.result.local === attempt.sender.local);
        requireValid(!messages.has(attempt.result.messageId));
        messages.add(attempt.result.messageId);
      }
      previous.set(attempt.number, attempt);
    }
  }

  // A correction and its original share an invoice ID but travel separately.
  // Check the number against the validated documents before replaying edits.
  if (data.invoiceDeliveries) {
    unique(data.invoiceDeliveries);
    const latest = new Map<string, ManualDelivery>();
    for (const delivery of data.invoiceDeliveries) {
      const doc = documents.get(delivery.number);
      requireValid(
        doc?.invoiceId === delivery.invoiceId &&
          validDeliveryChange(delivery, latest.get(delivery.number), doc.date),
      );
      latest.set(delivery.number, delivery);
    }
  }

  const replaced = new Set<string>();
  for (const i of data.invoices)
    if (i.replacementOf) {
      const original = invoices.get(i.replacementOf);
      const sequence = reversals.get(i.replacementOf);
      requireValid(
        sequence &&
          original &&
          i.clientId === original.clientId &&
          i.currencyCode === original.currencyCode &&
          !replaced.has(original.id) &&
          (!i.issued || i.issued.numbering.next > sequence),
      );
      replaced.add(i.replacementOf);
    }
  let running = 0;
  for (const project of projects.values())
    requireValid(clients.has(project.clientId));
  for (const entry of entries.values()) {
    requireValid(projects.has(entry.projectId));
    if (entry.endedAt === null) {
      running++;
      requireValid(
        entry.durationSeconds === null && entry.invoiceLineId === null,
      );
    } else {
      const seconds = Math.floor(
        (Date.parse(entry.endedAt) - Date.parse(entry.startedAt)) / 1000,
      );
      requireValid(
        Date.parse(entry.endedAt) > Date.parse(entry.startedAt) &&
          Math.max(1, seconds) === entry.durationSeconds,
      );
    }
    if (entry.invoiceLineId !== null) {
      requireValid(lines.has(entry.invoiceLineId));
      requireValid(
        entry.status ===
          (issuedLines.has(entry.invoiceLineId) ? "BILLED" : "UNBILLED") &&
          entry.endedAt !== null,
      );
    }
  }
  requireValid(running <= 1);
  const reserved = new Set<string>();
  for (const invoice of data.invoices) {
    requireValid(clients.has(invoice.clientId));
    // Check sums of stored lines for all versions. Only issued records
    // pass through checkDocument above for a separate line-price check.
    requireValid(
      invoice.subtotalMinor ===
        invoice.lines.reduce((sum, line) => sum + line.amountMinor, 0),
    );
    if (
      invoice.lines.some((line) => line.vatAmountMinor === null) ||
      (invoice.lines.length === 0 && invoice.vatMinor === null)
    ) {
      requireValid(invoice.vatMinor === null && invoice.totalMinor === null);
    } else {
      const vat = invoice.lines.reduce(
        (sum, line) => sum + line.vatAmountMinor!,
        0,
      );
      requireValid(
        invoice.vatMinor === vat &&
          invoice.totalMinor === invoice.subtotalMinor + vat,
      );
    }
    requireValid(
      (invoice.periodFrom === null && invoice.periodTo === null) ||
        (invoice.periodFrom !== null &&
          invoice.periodTo !== null &&
          invoice.periodFrom <= invoice.periodTo),
    );
    requireValid(
      new Set(invoice.lines.map((line) => line.position)).size ===
        invoice.lines.length,
    );
    const reuse = invoice.replacementOf
      ? new Map(
          invoices
            .get(invoice.replacementOf)!
            .lines.flatMap((l) =>
              l.sourceEntries.map((s) => [s.id, s] as const),
            ),
        )
      : undefined;
    const seen = new Set<string>();
    for (const line of invoice.lines) {
      requireValid(Number(line.quantity) > 0);
      if (line.sourceEntries.length) requireValid(line.unit === "HOUR");
      if (line.trackedSeconds !== null)
        requireValid(
          line.sourceEntries.length > 0 &&
            line.trackedSeconds ===
              line.sourceEntries.reduce(
                (sum, source) => sum + source.durationSeconds,
                0,
              ),
        );
      for (const source of line.sourceEntries) {
        requireValid(!seen.has(source.id));
        seen.add(source.id);
        // Reused snapshots refer back to the original Billed reservation.
        if (reuse?.has(source.id)) {
          requireValid(
            JSON.stringify(reuse.get(source.id)) === JSON.stringify(source),
          );
          continue;
        }
        const entry = entries.get(source.id);
        const project = projects.get(source.projectId);
        requireValid(
          entry &&
            project &&
            !reserved.has(source.id) &&
            entry.invoiceLineId === line.id &&
            entry.projectId === source.projectId &&
            project.clientId === invoice.clientId &&
            entry.durationSeconds === source.durationSeconds,
        );
        reserved.add(source.id);
      }
    }
  }
  // The forward checks reject duplicate reservations. This reverse pass also catches
  // a dangling line ID on an entry no invoice actually claimed.
  for (const entry of entries.values())
    requireValid(entry.invoiceLineId === null || reserved.has(entry.id));
  return data;
}

/**
 * Enforce the plaintext size limit in UTF-8 bytes before decoding JSON and validating
 * the workspace. An encrypted envelope must be opened first.
 */
export function readWorkspaceBackup(text: string): WorkspaceBackup {
  if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES)
    throw new Error("This backup exceeds the 64 MB size limit.");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(invalidBackupMessage);
  }
  return parseWorkspaceBackup(data);
}

/**
 * Count the main record collections for a restore preview, including archived
 * records. Older snapshots may have no bank rows.
 */
export function backupCounts(data: WorkspaceBackup) {
  return {
    clients: data.clients.length,
    projects: data.projects.length,
    entries: data.entries.length,
    invoices: data.invoices.length,
    transactions: data.transactions?.length ?? 0,
  };
}
