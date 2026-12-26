/**
 * @file In-memory workspace used by the Node and browser annual tests. Exercise real
 * local commands and encrypted backups with fictional data and a driver-controlled
 * clock.
 */

import { previewImport, type BankTransaction } from "../../src/lib/bank";
import type { Activity } from "./scenario";
import { mapStatement, readStatement, suggestMapping } from "../../src/lib/bank-csv";
import { initialReview, prepareDocument } from "../../src/lib/invoice-issue";
import type { DraftInvoice } from "../../src/lib/invoices";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";
import { writeData } from "../../src/lib/vault/data";
import { createEmptyWorkspace } from "../../src/lib/vault/setup";
import { encode, encryptWorkspace, generateRecoveryKey, importRecoveryKey } from "../../src/lib/vault/crypto";
import { bundle, inspect, sealFile, unpack, type Objects } from "../../src/lib/vault/receipts";

// Used in Node and inside the isolated browser. No real account, storage or network.
export type Step = Exclude<Activity["action"], "work"> | "empty workspace" | "start timer" | "stop timer";

/**
 * Hooks for advancing time and substituting browser interactions at selected points
 * in the same calendar.
 */
export type Driver = {
  advance: (utc: number, event: Step) => void | Promise<void>;
  enterFee?: (row: BankTransaction, invoiceGbp: number, feeGbp: number) => Promise<{ fee: number; rate: string }>;
  issue?: (data: WorkspaceBackup, draft: DraftInvoice, key: CryptoKey,
    encrypted: Awaited<ReturnType<typeof encryptWorkspace>>) => Promise<WorkspaceBackup>;
  keepBackup?: (reopen: () => Promise<WorkspaceBackup>) => void;
  closeMonth?: (data: WorkspaceBackup, month: number) => void | Promise<void>;
};

export function requireStep(condition: unknown, detail: string): asserts condition {
  if (!condition) throw new Error(detail);
}

/**
 * Migration can insert properties in a different order. Preserve array order and
 * every JSON value while comparing object keys independently of insertion order.
 */
function canonical(value: unknown) {
  return JSON.stringify(value, (_, entry) => entry && typeof entry === "object" && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map((key) => [key, entry[key]]))
    : entry);
}

/**
 * Own one fictional practice's evolving snapshot, encryption key and attachments. Use
 * a fresh instance for each replay.
 */
export class Practice {
  private instant = Date.now();
  private key = importRecoveryKey(generateRecoveryKey());
  private meta = { workspaceId: crypto.randomUUID(), keyId: crypto.randomUUID(), revision: 1 };
  private files: Objects = {};
  private originals: Objects = {};
  data: WorkspaceBackup;

  constructor(private driver: Driver) {
    this.data = createEmptyWorkspace();
  }

  /**
   * Advance the driver before running an action. Reject non-increasing instants and
   * add the event date and action to failures.
   */
  async at(instant: number, event: Step, run: () => void | Promise<void>) {
    try {
      requireStep(instant > this.instant, "Events must advance in time");
      this.instant = instant;
      await this.driver.advance(instant, event);
      requireStep(Date.now() === instant, "Clock did not advance");
      await run();
    } catch (error) {
      if (error instanceof Error) error.message = new Date(instant).toISOString() + " " + event + " — " + error.message;
      throw error;
    }
  }

  /**
   * Apply one command through the local write dispatcher. Supply the current ledger
   * revision on bank commands.
   */
  save(area: "workspace" | "business-profile" | "invoices" | "bank", input: Record<string, unknown>) {
    const body = area === "bank" ? { ...input, revision: this.data.ledger?.revision } : input;
    this.data = writeData(this.data, "/api/" + area, body).backup;
  }

  /**
   * Use the browser approval hook when provided. The Node path builds and submits a
   * document using the same issue rules.
   */
  async issue(draft: DraftInvoice) {
    if (this.driver.issue) {
      const key = await this.key;
      const encrypted = await encryptWorkspace(key, this.data, this.meta);
      this.data = await this.driver.issue(this.data, draft, key, encrypted);
      // The seed and the UI save each consumed one revision.
      this.meta.revision = encrypted.revision + 2;
      return;
    }
    const profile = this.data.businessProfile!;
    const customer = this.data.clients.find((c) => c.id === draft.clientId)!;
    const review = initialReview(draft, profile, "de");
    this.save("invoices", {
      action: "issue", id: draft.id, version: draft.version, review,
      document: prepareDocument(draft, { profile, customer }, review), confirmed: true,
    });
  }

  /**
   * Check overlap before importing, then require a second pass over the same file to
   * skip every row.
   */
  importCsv(csv: string, account: string, overlap?: number) {
    const statement = readStatement(csv);
    const mapped = mapStatement(statement, suggestMapping(statement), account);
    requireStep(mapped.rows, "Statement mapping failed");
    const rows = mapped.rows;
    const preview = () => previewImport(this.data.transactions ?? [], rows);
    const first = preview();
    requireStep((overlap === undefined || first.skipped === overlap) && !first.possibleDuplicates.length, "Unexpected overlap");
    if (first.freshIndices.length) this.save("bank", { action: "import", rows, expectedIndices: first.freshIndices });
    requireStep(preview().skipped === rows.length, "Identical reimport would change the books");
    return first.skipped;
  }

  /**
   * Seal a fictional XML receipt and retain its original bytes separately for
   * comparison after restore.
   */
  async receipt(filename: string, xml: string) {
    const bytes = new TextEncoder().encode(xml);
    const objectId = crypto.randomUUID();
    const { body, salt, iv } = await sealFile(await this.key, this.meta, objectId, bytes);
    this.files[objectId] = encode(body);
    this.originals[objectId] = encode(bytes);
    return { ...await inspect(filename, bytes), id: crypto.randomUUID(), objectId, salt, iv };
  }

  /**
   * Reconstruct the earlier payload only from this fictional practice. Version 5
   * stored exact account names and had no account directory or adjustment history.
   */
  async restoreVersionFive() {
    const payload = structuredClone(this.data);
    const ledger = payload.ledger!;
    requireStep(!ledger.adjustments?.length && !ledger.imports?.length && !ledger.profiles?.length,
      "The fixture uses data unavailable in version 5");
    const accounts = new Map<string, string>();
    for (const row of payload.transactions!) {
      if (!accounts.has(row.account)) accounts.set(row.account, row.id);
      delete row.accountId;
    }
    requireStep(accounts.size === payload.bankAccounts?.length, "Expected distinct historical account labels");
    delete payload.bankAccounts;
    delete ledger.adjustments;
    delete ledger.imports;
    delete ledger.profiles;
    payload.version = 5;

    const key = await this.key;
    const sealed = await encryptWorkspace(key, payload, this.meta);
    const snapshot = JSON.stringify(bundle(sealed, this.files));
    const first = await unpack(snapshot, key);
    const second = await unpack(snapshot, key);
    requireStep(JSON.stringify(first) === JSON.stringify(second), "Historical restore is not deterministic");
    requireStep(JSON.stringify(second.objects) === JSON.stringify(this.originals), "Historical receipt bytes changed");
    const restored = second.backup;
    requireStep(restored.version === 6 && restored.bankAccounts?.length === accounts.size &&
      restored.bankAccounts.every((a) => accounts.get(a.name) === a.id) &&
      restored.transactions?.every((row) => row.accountId === accounts.get(row.account)),
      "Historical accounts were not separated correctly");
    const expected = { ...payload, version: 6,
      bankAccounts: Array.from(accounts, ([name, id]) => ({ name, id })),
      transactions: payload.transactions!.map((row) => ({ ...row, accountId: accounts.get(row.account) })) };
    requireStep(canonical(restored) === canonical(expected), "Historical workspace changed");
    this.data = restored;
    this.meta.revision++;
  }

  /**
   * Round-trip the complete bundle in memory. Compare both workspace values and
   * original file bytes before continuing from the restored state.
   */
  async restore() {
    const key = await this.key;
    const sealed = await encryptWorkspace(key, this.data, this.meta);
    const snapshot = JSON.stringify(bundle(sealed, this.files));
    const restored = await unpack(snapshot, key);
    this.driver.keepBackup?.(async () => (await unpack(snapshot, key)).backup);
    // Compare privately. A failed assertion must never dump documents or a workspace.
    requireStep(JSON.stringify(restored.backup) === JSON.stringify(this.data) ||
      canonical(restored.backup) === canonical(this.data), "Workspace changed on restore");
    requireStep(JSON.stringify(restored.objects) === JSON.stringify(this.originals), "Receipt bytes changed on restore");
    this.meta.revision++;
    this.data = restored.backup;
  }
}
