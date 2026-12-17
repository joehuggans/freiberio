import { z } from "zod";
import {
  type WorkspaceBackup,
  parseWorkspaceBackup,
} from "../workspace-backup";
import { type Locale } from "../i18n";
import { decryptWorkspace, encryptWorkspace } from "./crypto";
import {
  envelopeSchema,
  lockedMessage,
  saveMessage,
  type VaultEnvelope,
} from "./format";
import { readData, writeData } from "./data";
import { DataError } from "./workspace";

type Session = {
  selection?: { clientId: string; ids: string[] };
  owner: string;
  key: CryptoKey;
  envelope: VaultEnvelope;
  backup: WorkspaceBackup;
};
let session: Session | null = null;
let generation = 0;
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
export const onVaultChange = (callback: () => void) => {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
};
export function isUnlocked(owner: string) {
  return session?.owner === owner;
}
export function lockVault(broadcast = true) {
  if (!session) return;
  generation++;
  session = null;
  if (broadcast && typeof localStorage !== "undefined") {
    try {
      localStorage.setItem("freiberio-lock", crypto.randomUUID());
    } catch {}
  }
  listeners.forEach((listener) => listener());
}
export function openVault(
  owner: string,
  key: CryptoKey,
  envelope: VaultEnvelope,
  backup: WorkspaceBackup,
) {
  generation++;
  session = { owner, key, envelope, backup };
  listeners.forEach((listener) => listener());
}
export function downloadFile(
  text: string,
  name: string,
  type = "application/json",
) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
export async function serverJson(path: string, options: RequestInit = {}) {
  const response = await fetch(path, {
    ...options,
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) lockVault();
    throw new DataError(
      typeof result.error === "string" ? result.error : saveMessage,
      response.status,
    );
  }
  return result;
}
function sequential<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => {});
  return next;
}
function current() {
  if (!session) throw new DataError(lockedMessage, 423);
  return session;
}
function stillOpen(original: Session, epoch: number) {
  if (session !== original || epoch !== generation)
    throw new DataError(lockedMessage, 423);
}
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
async function save(original: Session, epoch: number, backup: WorkspaceBackup) {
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
        envelope,
      }),
    });
  } catch (error) {
    if (error instanceof DataError) throw error;
    throw new DataError(saveMessage, 503);
  }
  stillOpen(original, epoch);
  original.backup = backup;
  original.envelope = envelope;
}
/** Local request facade. Business values and query strings never go to the server. */
export async function workspaceRequest(
  path: string,
  options: RequestInit = {},
): Promise<Response> {
  return sequential(async () => {
    try {
      options.signal?.throwIfAborted();
      const original = current(),
        epoch = generation;
      const url = new URL(path, "https://workspace.invalid");
      const locale: Locale =
        typeof document !== "undefined" &&
        document.documentElement.lang === "de"
          ? "de"
          : "en";
      if (!options.method || options.method === "GET") {
        await refresh(original, epoch, options.signal);
        if (url.pathname === "/api/backups")
          return Response.json({
            backup: {
              ...original.backup,
              exportedAt: new Date().toISOString(),
            },
            revision: String(original.envelope.revision),
          });
        return readData(original.backup, url, locale);
      }
      if (options.method !== "POST" || typeof options.body !== "string")
        throw new DataError("Invalid request.");
      const input = JSON.parse(options.body);
      if (url.pathname === "/api/backups") {
        // Refresh first, then compare with the current backup the user downloaded.
        await refresh(original, epoch);
        if (input.revision !== String(original.envelope.revision))
          throw new DataError(
            "Your workspace changed. Download a new backup before restoring.",
            409,
          );
        const restored = parseWorkspaceBackup(input.backup);
        const byId = new Map(restored.invoices.map((i) => [i.id, i]));
        if (
          original.backup.invoices.some(
            (i) =>
              i.issued && JSON.stringify(i) !== JSON.stringify(byId.get(i.id)),
          ) ||
          (original.backup.businessProfile?.numbering?.next ?? 1) >
            (restored.businessProfile?.numbering?.next ?? 1)
        )
          throw new DataError(
            "This restore would change issued invoices or roll back the invoice sequence.",
          );
        await save(original, epoch, restored);
        return Response.json({ ok: true });
      }
      const { backup, result } = writeData(
        original.backup,
        url.pathname,
        input,
      );
      await save(original, epoch, backup);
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
export async function encryptedBackup() {
  return sequential(async () => {
    const original = current(),
      epoch = generation;
    await refresh(original, epoch);
    return {
      envelope: await encryptWorkspace(
        original.key,
        { ...original.backup, exportedAt: new Date().toISOString() },
        original.envelope,
      ),
      revision: String(original.envelope.revision),
    };
  });
}
export async function readEncryptedBackup(
  input: unknown,
  recoveryKey?: CryptoKey,
) {
  return decryptWorkspace(recoveryKey ?? current().key, input);
}

// A one-use handoff between routes, scoped to this unlocked tab. No IDs in
// browser storage, router state, network requests or URLs.
export function stageInvoiceEntries(clientId: string, ids: string[]) {
  current().selection = { clientId, ids };
}
export function takeInvoiceEntries() {
  const s = current(),
    selection = s.selection;
  delete s.selection;
  return selection;
}
