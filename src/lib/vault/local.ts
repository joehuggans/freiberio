/**
 * @file Typed entry points for business operations in the unlocked tab.
 * The path and JSON conventions belong to the in-memory dispatcher in
 * client.ts. Only the vault transport can publish an encrypted edit.
 */

import type { z } from "zod";
import type { businessProfileSchema } from "../billing-validation";
import type { Adjustment } from "../invoice-adjustment";
import type { Issued, Review } from "../invoice-issue";
import type { DraftInput } from "../invoices";
import type { BankSaveResult } from "../ledger";
import type { ProfileSection } from "../routes";
import type { Status } from "../types";
import type {
  clientSchema,
  editSchema,
  manualSchema,
  projectSchema,
  startSchema,
} from "../validation";
import type { WorkspaceBackup } from "../workspace-backup";
import type { BankRequest } from "./bank-commands";
import { workspaceRequest } from "./client";
import type { Objects } from "./receipts";

/** Form inputs before workspaceWrite validates them against the active snapshot. */
export type WorkspaceEdit =
  | ({ action: "save-client" } & z.input<typeof clientSchema>)
  | ({ action: "save-project" } & z.input<typeof projectSchema>)
  | {
      action: "archive-client" | "archive-project";
      id: string;
      archived: boolean;
    }
  | ({ action: "start" } & z.input<typeof startSchema>)
  | ({ action: "manual" } & z.input<typeof manualSchema>)
  | ({ action: "edit-entry" } & z.input<typeof editSchema>)
  | { action: "set-start"; id: string; startedAt: string }
  | { action: "stop" | "delete-entry"; id: string }
  | { action: "set-status"; ids: string[]; status: Status };

export type InvoiceEdit =
  | ({ action: "save" } & DraftInput)
  | { action: "delete"; id?: string; version?: number }
  | {
      action: "issue";
      id: string;
      version: number;
      review: Review;
      document: Issued;
      confirmed: true;
    }
  | {
      action: "adjust";
      id: string;
      document: Adjustment;
      received: number;
      format: "pdf";
      confirmed: true;
      reuse: boolean;
    };

type LocalEdits = {
  workspace: WorkspaceEdit;
  invoices: InvoiceEdit;
  "business-profile": {
    section: ProfileSection;
    fields: Partial<
      Omit<z.input<typeof businessProfileSchema>, "paymentTermsDays">
    > & { paymentTermsDays?: string | number };
    effectiveFrom?: string;
  };
  backups: { backup: WorkspaceBackup; revision: string; objects: Objects };
};

/**
 * Refresh before reading a view. Keep the local Response so callers can
 * distinguish session expiry and consume CSV exports as blobs.
 */
export function readLocal(
  view: keyof LocalEdits | "dashboard",
  query: URLSearchParams | string = "",
  signal?: AbortSignal,
) {
  return workspaceRequest("/api/" + view + (query ? "?" + query : ""), {
    signal,
  });
}

/**
 * Copy the form at submission time, before the queued edit can run. Preserve
 * JSON omission of undefined fields for historical data and document checks.
 */
export function writeLocal<K extends keyof LocalEdits>(
  area: K,
  command: LocalEdits[K],
) {
  return workspaceRequest("/api/" + area, {
    method: "POST",
    body: JSON.stringify(command),
  });
}

/**
 * Submit a bank edit inside the unlocked tab. A receipt command settles a sale.
 * Files are originals for an expense or external invoice and travel separately
 * from the JSON copy so staging can add document IDs without editing the form.
 * Preserve the local status code so the drawer can recover from a stale Undo.
 */
export async function saveBankCommand(
  request: BankRequest,
  files?: File[],
): Promise<
  | { ok: true; result: BankSaveResult }
  | { ok: false; status: number; error: string }
> {
  const response = await workspaceRequest("/api/bank", {
    method: "POST",
    body: JSON.stringify(request),
    receipts: files,
  });
  const result = await response.json();
  return response.ok
    ? { ok: true, result }
    : { ok: false, status: response.status, error: result.error };
}
