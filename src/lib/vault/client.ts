/**
 * @file Owns the unlocked tab’s key, decrypted snapshot and serialized request queue.
 * The typed operations in local.ts use workspaceRequest. Only ciphertext and its transport
 * metadata cross the vault API. sendInvoiceEmail has a separate, explicitly
 * confirmed mail endpoint. See docs/encryption.md.
 */

import {
  exportObjects,
  restoreObjects,
  unpack,
  openFile,
  originalFilesFit,
  readObject,
  upload,
  inspect,
} from "./receipts";
import type { BankRequest } from "./bank-commands";
import type { Receipt } from "../ledger";
import { z } from "zod";
import {
  originalFiles,
  type WorkspaceBackup,
  parseWorkspaceBackup,
} from "../workspace-backup";
import { type Locale } from "../i18n";
import { decryptWorkspace, encode, encryptWorkspace } from "./crypto";
import type { InvoiceEmail } from "../invoice-email";
import {
  emailAttemptSchema,
  emailResultSchema,
  followsAttempt,
  historyBatchSize,
  historyResponseSchema,
  mergeEvents,
  preservesAttempt,
  sendRequestSchema,
  type MailRequest,
  type MailSender,
} from "../invoice-send";
import {
  envelopeSchema,
  lockedMessage,
  saveMessage,
  type VaultEnvelope,
} from "./format";
import { readData, writeData } from "./data";
import { invoicesRead, previewInvoice } from "./invoices";
import { checkInvoicePdfHistory, stageInvoicePdf } from "./invoice-pdfs";
import { DataError } from "./workspace";
import { checkForm } from "./form-conflicts";

/**
 * The in-memory unit retired by lock or unlock. A key, envelope and parsed backup
 * must belong to the same owner and revision.
 */
type Session = {
  selection?: { clientId: string; ids: string[] };
  owner: string;
  key: CryptoKey;
  envelope: VaultEnvelope;
  backup: WorkspaceBackup;
};

let session: Session | null = null;
let generation = 0;
let operations = new AbortController();
const downloads = new Set<string>();

function revoke(url: string) {
  URL.revokeObjectURL(url);
  downloads.delete(url);
}

/**
 * Cancel outstanding file requests and retire download URLs before switching
 * sessions.
 */
function stopFiles() {
  operations.abort();
  operations = new AbortController();
  downloads.forEach(revoke);
}

/**
 * Read and authenticate one original. Reject the result if the tab locked or switched
 * sessions while the bytes were in flight.
 */
export async function readReceipt(file: Receipt) {
  const s = current(),
    epoch = generation;
  const bytes = await openFile(
    s.key,
    s.envelope,
    file,
    await readObject(file.objectId, operations.signal),
  );
  stillOpen(s, epoch);
  return bytes;
}

/**
 * Start a plaintext browser download. Its temporary URL expires on timeout or when
 * file operations are retired.
 */
export async function downloadReceipt(file: Receipt) {
  const bytes = await readReceipt(file);
  const a = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([bytes], { type: "application/octet-stream" }),
  );
  downloads.add(url);
  a.href = url;
  a.download = file.filename;
  a.click();
  setTimeout(() => revoke(url), 60000);
}

/**
 * Validate a backup for the current session without installing it. A supplied
 * recovery key can open an export made under an older key.
 */
export async function readBundle(text: string, recoveryKey?: CryptoKey) {
  const original = current(),
    epoch = generation;
  const result = await unpack(text, recoveryKey ?? original.key);
  stillOpen(original, epoch);
  return result;
}

let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

/**
 * Subscribe to this tab opening or locking the workspace. Returns the unsubscribe
 * callback.
 */
export const onVaultChange = (callback: () => void) => {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
};

/**
 * Check the tab’s session owner. This is separate from authentication on the server.
 */
export function isUnlocked(owner: string) {
  return session?.owner === owner;
}

/**
 * Retire the session and notify subscribers. A previously sent save can still commit.
 * @param broadcast - Set false for a tab-local lock or when handling a lock from
 *   another tab.
 */
export function lockVault(broadcast = true) {
  if (!session) return;
  stopFiles();
  generation++;
  session = null;
  if (broadcast && typeof localStorage !== "undefined") {
    try {
      localStorage.setItem("freiberio-lock", crypto.randomUUID());
    } catch {}
  }
  listeners.forEach((listener) => listener());
}

/**
 * Install a caller-verified key, envelope and decrypted backup. Even unlocking
 * the same workspace with the same key starts a new generation of requests.
 */
export function openVault(
  owner: string,
  key: CryptoKey,
  envelope: VaultEnvelope,
  backup: WorkspaceBackup,
) {
  stopFiles();
  generation++;
  session = { owner, key, envelope, backup };
  listeners.forEach((listener) => listener());
}

/**
 * Download the supplied text verbatim. Callers must decide whether to encrypt it
 * before handing it to the browser. Retire workspace exports such as email
 * drafts on lock. Setup downloads can also start without a session.
 */
export function downloadFile(
  text: string,
  name: string,
  type = "application/json",
) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  if (session) downloads.add(url);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => revoke(url), 60_000);
  }
}

/**
 * Send an actual uncached HTTP request to the server. Keep decrypted business
 * requests in workspaceRequest.
 * @throws DataError for a failed JSON response. Only a current 401 can lock the tab.
 */
export async function serverJson(path: string, options: RequestInit = {}) {
  const epoch = generation;
  const response = await fetch(path, {
    ...options,
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const result = await response.json();
  if (!response.ok) {
    // A delayed 401 must not lock a new session or redirect it to sign-in.
    // A retired conflict must not trigger a refresh in that session either.
    if (epoch !== generation) throw new DataError(lockedMessage, 423);
    if (response.status === 401) lockVault();
    throw new DataError(
      typeof result.error === "string" ? result.error : saveMessage,
      response.status,
    );
  }
  return result;
}

/**
 * Reads can replace the snapshot during refresh, so queue them with edits.
 * Capture the generation at submission without retaining a key or snapshot.
 * Each caller checks it inside its own error boundary before starting work.
 */
function sequential<T>(work: (epoch: number) => Promise<T>): Promise<T> {
  const epoch = generation;
  const next = queue.then(() => work(epoch));
  queue = next.catch(() => {});
  return next;
}

/**
 * Reject a locked tab or a queued request from an earlier unlock.
 */
function current(epoch = generation) {
  if (!session || epoch !== generation) throw new DataError(lockedMessage, 423);
  return session;
}

/**
 * Async work may outlive lock and unlock, even for the same owner. Recheck the
 * session that started it before publishing decrypted state.
 */
function stillOpen(original: Session, epoch: number) {
  if (session !== original || epoch !== generation)
    throw new DataError(lockedMessage, 423);
}

/**
 * Adopt a newer, authenticated snapshot for this session. A changed workspace or key
 * locks the tab. A lower revision is rejected as a conflict.
 */
async function refresh(
  original: Session,
  epoch: number,
  signal?: AbortSignal | null,
) {
  const result = await serverJson("/api/vault", { signal });
  stillOpen(original, epoch);
  const envelope = envelopeSchema.parse(result.envelope);
  if (
    envelope.workspaceId !== original.envelope.workspaceId ||
    envelope.keyId !== original.envelope.keyId
  ) {
    lockVault();
    throw new DataError(lockedMessage, 423);
  }
  // Reject server rollback during this unlocked session. A fresh device cannot detect it.
  if (envelope.revision < original.envelope.revision)
    throw new DataError(
      "The server returned an older encrypted workspace. Reload only after checking your backups.",
      409,
    );
  if (envelope.revision !== original.envelope.revision) {
    const backup = await decryptWorkspace(original.key, envelope);
    stillOpen(original, epoch);
    original.backup = backup;
    original.envelope = envelope;
  }
}

/**
 * Encrypt the candidate for the next revision and install it only after the
 * conditional PUT succeeds in the same session.
 * @param commit - Pending storage object IDs to activate alongside the snapshot.
 * @param replaceFiles - Replace the active file inventory during restore.
 * @param invoiceMail - Reserve a single SMTP attempt alongside its encrypted record.
 * @throws DataError on a failed PUT. A lost acknowledgement leaves the remote outcome
 * uncertain.
 */
async function save(
  original: Session,
  epoch: number,
  backup: WorkspaceBackup,
  commit: string[] = [],
  replaceFiles = false,
  invoiceMail?: { id: string; objectId: string },
) {
  const envelope = await encryptWorkspace(original.key, backup, {
    workspaceId: original.envelope.workspaceId,
    keyId: original.envelope.keyId,
    revision: original.envelope.revision + 1,
  });
  stillOpen(original, epoch);
  try {
    await serverJson("/api/vault", {
      method: "PUT",
      body: JSON.stringify({
        expectedRevision: original.envelope.revision,
        ...(commit.length ? { commit } : {}),
        ...(replaceFiles ? { replaceFiles } : {}),
        invoiceMail,
        envelope,
      }),
    });
  } catch (error) {
    if (error instanceof DataError) throw error;
    throw new DataError(saveMessage, 503);
  }
  // Lock can retire this session while PUT is in flight. The server may
  // already have committed, so let the next unlock read that revision.
  stillOpen(original, epoch);
  original.backup = backup;
  original.envelope = envelope;
}

/**
 * A valid older backup may erase an issued document, its send history or
 * reuse a number.
 * Compare each parsed record by ID, including line order and any key order
 * that survived parsing. Lost-key replacement cannot see the old history.
 * See docs/architecture.md#comparing-saved-records.
 */
function checkRestoreHistory(
  current: WorkspaceBackup,
  restored: WorkspaceBackup,
) {
  checkInvoicePdfHistory(current, restored);
  const emails = new Map(restored.invoiceEmails?.map((email) => [email.id, email]));
  for (const attempt of current.invoiceEmails ?? []) {
    const other = emails.get(attempt.id);
    if (!other || !preservesAttempt(attempt, other))
      throw new DataError("This restore would change or remove invoice send records.");
  }
  const deliveries = new Map(
    restored.invoiceDeliveries?.map((delivery) => [delivery.id, delivery]),
  );
  if (
    current.invoiceDeliveries?.some(
      (delivery) =>
        JSON.stringify(delivery) !== JSON.stringify(deliveries.get(delivery.id)),
    )
  )
    throw new DataError(
      "This restore would change or remove invoice send records.",
    );

  const byId = new Map(restored.invoices.map((i) => [i.id, i]));
  const adjustments = new Map(
    restored.ledger?.adjustments?.map((a) => [a.id, a]),
  );
  if (
    current.ledger?.adjustments?.some(
      (a) => JSON.stringify(a) !== JSON.stringify(adjustments.get(a.id)),
    ) ||
    current.invoices.some(
      (i) => i.issued && JSON.stringify(i) !== JSON.stringify(byId.get(i.id)),
    ) ||
    (current.businessProfile?.numbering?.next ?? 1) >
      (restored.businessProfile?.numbering?.next ?? 1)
  )
    throw new DataError(
      "This restore would change issued invoices or roll back the invoice sequence.",
    );
}

type InvoiceMailAction = {
  invoiceId: string;
  number: string;
} & (
  | { action: "check"; id: string }
  | {
      action: "send";
      confirmed: true;
      previousId: string | null;
      digest: string;
      draft: InvoiceEmail;
      sender: MailSender;
      requestedReply?: boolean;
    }
);

/**
 * Persist consent and reserve the attempt before handing one verified original
 * to SMTP. Checking a missing response never reads the original or submits it
 * again. A lost final save leaves the reserved ID available after reload.
 */
export function sendInvoiceEmail(action: InvoiceMailAction) {
  const command = structuredClone(action);
  return sequential(async (epoch) => {
    const s = current(epoch);
    await refresh(s, epoch);
    const { workspaceId } = s.envelope;
    const { number, invoiceId } = command;
    const latest = s.backup.invoiceEmails?.findLast((item) => item.number === number);
    const conflict = "Reload and check the send status before trying again.";
    let request: MailRequest;
    if (command.action === "send") {
      const original = s.backup.invoicePdfs?.find((pdf) => pdf.number === number);
      if (!original || original.invoiceId !== invoiceId || original.file.digest !== command.digest)
        throw new DataError("Could not attach the original PDF.");
      const attempt = emailAttemptSchema.parse({
        id: crypto.randomUUID(), previousId: command.previousId, invoiceId, number,
        digest: command.digest, recipient: command.draft.recipient.trim(), sender: command.sender,
        ...(command.requestedReply && { requestedReply: true }),
        startedAt: new Date().toISOString(), result: { state: "pending" },
      });
      if (!followsAttempt(attempt, latest)) throw new DataError(conflict, 409);
      const bytes = await readReceipt(original.file);
      stillOpen(s, epoch);
      request = sendRequestSchema.parse({
        action: "send", confirmed: command.confirmed, workspaceId, id: attempt.id,
        sender: attempt.sender, recipient: attempt.recipient,
        subject: command.draft.subject, message: command.draft.message,
        filename: original.file.filename, pdf: encode(bytes),
      });
      const backup = parseWorkspaceBackup({
        ...s.backup, invoiceEmails: [...(s.backup.invoiceEmails ?? []), attempt],
      });
      await save(s, epoch, backup, [], false, { id: attempt.id, objectId: original.file.objectId });
    } else {
      if (!latest || latest.id !== command.id || latest.invoiceId !== invoiceId ||
          latest.result.state !== "pending") throw new DataError(conflict, 409);
      request = { action: "check", workspaceId, id: latest.id };
    }

    stillOpen(s, epoch);
    const { id } = request;
    let result;
    try {
      const response = await serverJson("/api/invoice-mail", {
        method: "POST",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.any([operations.signal, AbortSignal.timeout(45_000)]),
        body: JSON.stringify(request),
      });
      if (response.id !== id) throw new DataError(conflict);
      result = emailResultSchema.parse(response.result);
    } catch {
      // Even a timeout can follow SMTP acceptance. Keep the pending record.
      stillOpen(s, epoch);
      if (command.action === "check") throw new DataError(conflict);
      return;
    }
    stillOpen(s, epoch);
    if (result.state === "pending") return;
    const backup = structuredClone(s.backup);
    const pending = backup.invoiceEmails!.find((item) => item.id === id)!;
    pending.result = result;
    try {
      await save(s, epoch, parseWorkspaceBackup(backup));
    } catch {
      // A concurrent edit or a lost response leaves the same ID available.
      // The caller refreshes the invoice before showing the outcome.
      stillOpen(s, epoch);
    }
  });
}

/**
 * Refresh every accepted external send in scope, including superseded attempts.
 * The server sees only opaque IDs. A missing receipt after a portable restore
 * leaves saved evidence intact. Commit new evidence in one encrypted revision.
 */
export function refreshDeliveries(number?: string) {
  return sequential(async (epoch) => {
    const s = current(epoch);
    await refresh(s, epoch);
    const emails = structuredClone(s.backup.invoiceEmails ?? []);
    const eligible = emails.filter((item) =>
      (!number || item.number === number) && item.result.state === "accepted" && !item.result.local,
    );
    let changed = false;
    for (let i = 0; i < eligible.length; i += historyBatchSize) {
      const batch = new Map(eligible.slice(i, i + historyBatchSize).map((item) => [item.id, item]));
      try {
        const response = await serverJson("/api/invoice-mail", {
          method: "POST",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal: AbortSignal.any([operations.signal, AbortSignal.timeout(15_000)]),
          body: JSON.stringify({ action: "history", workspaceId: s.envelope.workspaceId, ids: [...batch.keys()] }),
        });
        stillOpen(s, epoch);
        for (const update of historyResponseSchema.parse(response).updates) {
          const result = batch.get(update.id)?.result;
          if (result?.state !== "accepted" || result.messageId !== update.messageId)
            throw new DataError("Could not refresh delivery history.");
          const events = mergeEvents(result.events ?? [], update.events);
          if (events.length !== result.events?.length) {
            result.events = events;
            changed = true;
          }
        }
      } catch {
        stillOpen(s, epoch);
        throw new DataError("Could not refresh delivery history.");
      }
    }
    if (changed) await save(s, epoch, parseWorkspaceBackup({ ...s.backup, invoiceEmails: emails }));
    return changed;
  });
}

type WithOriginals = Extract<BankRequest, { action: "expense" | "receipt" }>;

/**
 * Attach originals to the private request copy. An external sale permits
 * one PDF. A bill can reference several existing or newly staged files.
 * Return only the new storage IDs to activate with the encrypted save.
 */
async function stageOriginals(
  original: Session,
  epoch: number,
  input: WithOriginals,
  files: readonly File[],
) {
  const commit: string[] = [];
  const external = input.action === "receipt" && input.external;
  if (external && files.length > 1)
    throw new Error("Choose one PDF up to 10 MB.");
  input.documents = [];
  // Include previously unlinked originals and uploads from this
  // same save so repeated content consumes only one storage slot.
  const known = [...(original.backup.ledger?.documents ?? [])];
  const signal = operations.signal;
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (external && file.size > 10485760)
      throw new Error("Choose one PDF up to 10 MB.");
    const info = await inspect(file.name, bytes);
    if (external && info.type !== "pdf")
      throw new Error("Choose one PDF up to 10 MB.");
    let object = known.find((d) => d.digest === info.digest);
    if (!object) {
      // Only ledger evidence is eligible for reuse. Capacity also includes
      // every issued PDF and each new upload on this command.
      if (!originalFilesFit([...originalFiles(original.backup), ...input.documents, info]))
        throw new Error("Too many supporting documents or too little private file space.");
      stillOpen(original, epoch);
      object = await upload(
        original.key,
        original.envelope,
        file.name,
        bytes,
        signal,
      );
      known.push(object);
      commit.push(object.objectId);
      input.documents.push(object);
    }
    if (external) external.documentId = object.id;
    else if (
      input.action === "expense" &&
      !input.expense.documents.includes(object.id)
    )
      input.expense.documents.push(object.id);
  }
  return commit;
}

/**
 * Dispatch business requests within the unlocked tab. The URL and request
 * body stay local. A GET refreshes the encrypted snapshot first. An edit
 * uses the version in memory and relies on the conditional PUT to detect
 * competing saves. Check the returned Response even for local errors.
 */
export async function workspaceRequest(
  path: string,
  options: RequestInit & { receipts?: readonly File[] } = {},
): Promise<Response> {
  // The caller can reuse its selection while another request is in flight.
  // Capture the list now. Only read file bytes after checking the unlock session.
  const receipts = options.receipts?.slice();
  return sequential(async (epoch) => {
    try {
      options.signal?.throwIfAborted();
      const original = current(epoch);
      const url = new URL(path, "https://workspace.invalid");
      const locale: Locale =
        typeof document !== "undefined" &&
        document.documentElement.lang === "de"
          ? "de"
          : "en";
      if (!options.method || options.method === "GET") {
        await refresh(original, epoch, options.signal);
        if (url.pathname === "/api/backups") {
          const objects = await exportObjects(
            original.key,
            original.envelope,
            original.backup,
            true,
            operations.signal,
          );
          stillOpen(original, epoch);
          return Response.json({
            objects,
            backup: {
              ...original.backup,
              exportedAt: new Date().toISOString(),
            },
            revision: String(original.envelope.revision),
          });
        }
        return readData(original.backup, url, locale);
      }
      if (options.method !== "POST" || typeof options.body !== "string")
        throw new DataError("Invalid request.");
      const input = JSON.parse(options.body);
      if (url.pathname === "/api/invoices" && input?.action === "preview") {
        // The local body carries unsaved fields. Like a detail read, refresh
        // first and return before the encrypted save path.
        await refresh(original, epoch, options.signal);
        return Response.json(previewInvoice(original.backup, input.draft));
      }
      checkForm(original.backup, url.pathname, input);
      if (url.pathname === "/api/backups") {
        // Refresh first, then compare with the current backup the user downloaded.
        await refresh(original, epoch);
        if (input.revision !== String(original.envelope.revision))
          throw new DataError(
            "Your workspace changed. Download a new backup before restoring.",
            409,
          );
        const restored = parseWorkspaceBackup(input.backup);
        checkRestoreHistory(original.backup, restored);
        const ids = await restoreObjects(
          restored,
          input.objects ?? {},
          original.key,
          original.envelope,
          operations.signal,
        );
        await save(original, epoch, parseWorkspaceBackup(restored), ids, true);
        return Response.json({ ok: true });
      }
      let commit: string[] = [];
      const external = input.action === "receipt" && input.external;
      if (
        url.pathname === "/api/bank" &&
        (input.action === "expense" || external)
      ) {
        if (receipts?.length) {
          commit = await stageOriginals(original, epoch, input, receipts);
        } else {
          input.documents = [];
        }
      }
      // A verified upload is still pending. Its ID becomes active only with the
      // envelope that contains the corresponding document metadata.
      const { backup, result } = writeData(
        original.backup,
        url.pathname,
        input,
      );
      if (
        url.pathname === "/api/invoices" &&
        ["issue", "issue-preview", "adjust"].includes(input.action)
      ) {
        // The invoice writer has verified the approved number and document.
        // A failed render, upload or revision check discards the entire edit.
        const pdf = await stageInvoicePdf(
          backup,
          input.document.number,
          original.key,
          original.envelope,
          operations.signal,
        );
        const checked = parseWorkspaceBackup(backup);
        const view = invoicesRead(checked, new URLSearchParams({ id: pdf.invoiceId }));
        await save(original, epoch, checked, [pdf.file.objectId]);
        return Response.json(view);
      }
      await save(original, epoch, backup, commit);
      return Response.json(result);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError")
        throw error;
      return Response.json(
        {
          error:
            error instanceof z.ZodError
              ? error.issues[0]?.message
              : error instanceof Error
                ? error.message
                : "Something went wrong. Please try again.",
        },
        { status: error instanceof DataError ? error.status : 400 },
      );
    }
  });
}

/**
 * Refresh and verify the originals, then encrypt a timestamped export. The export
 * reuses the saved revision without advancing or publishing it.
 */
export async function encryptedBackup() {
  return sequential(async (epoch) => {
    const original = current(epoch);
    await refresh(original, epoch);
    const objects = await exportObjects(
      original.key,
      original.envelope,
      original.backup,
      false,
      operations.signal,
    );
    stillOpen(original, epoch);
    const envelope = await encryptWorkspace(
      original.key,
      { ...original.backup, exportedAt: new Date().toISOString() },
      original.envelope,
    );
    stillOpen(original, epoch);
    return {
      objects,
      envelope,
      revision: String(original.envelope.revision),
    };
  });
}

/**
 * Open an envelope with the supplied recovery key or the current session key. Does
 * not install a session or verify a bundle’s separate files.
 */
export async function readEncryptedBackup(
  input: unknown,
  recoveryKey?: CryptoKey,
) {
  return decryptWorkspace(recoveryKey ?? current().key, input);
}

/**
 * A one-use handoff between routes, scoped to this unlocked tab. No IDs in browser
 * storage, router state, network requests or URLs.
 */
export function stageInvoiceEntries(clientId: string, ids: string[]) {
  current().selection = { clientId, ids };
}

/**
 * Consume the staged time selection once so returning to the route cannot silently
 * reuse it.
 */
export function takeInvoiceEntries() {
  const s = current(),
    selection = s.selection;
  delete s.selection;
  return selection;
}
