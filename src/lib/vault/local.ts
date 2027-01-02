/**
 * @file Typed entry points for business operations in the unlocked tab.
 * The path and JSON conventions belong to the in-memory dispatcher in
 * client.ts. Only the vault transport can publish an encrypted edit.
 */

import type { z } from "zod";
import type { businessProfileSchema } from "../billing-validation";
import type { Adjustment } from "../invoice-adjustment";
import type { DeliveryEdit } from "../invoice-delivery";
import type { ReplyEdit } from "../invoice-send";
import type { Issued, Review } from "../invoice-issue";
import type { DraftInput, DraftInvoice } from "../invoices";
import type { BankSaveResult } from "../ledger";
import type { ProfileDraft } from "../profile-draft";
import type { ProfileHistory } from "../profile-history";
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

/** New records have no baseline. An existing form retains the row it opened. */
type EditTarget<T> =
  | { id: string; original: T }
  | { id?: never; original?: never };

type OriginalEntry = Omit<
  WorkspaceBackup["entries"][number],
  "createdAt" | "updatedAt" | "invoiceLineId"
>;

/** Form inputs before workspaceWrite validates them against the active snapshot. */
export type WorkspaceEdit =
  | ({ action: "save-client" } & z.input<typeof clientSchema> &
      EditTarget<Omit<WorkspaceBackup["clients"][number], "createdAt">>)
  | ({ action: "save-project" } & z.input<typeof projectSchema> &
      EditTarget<Omit<WorkspaceBackup["projects"][number], "createdAt">>)
  | {
      action: "archive-client" | "archive-project";
      id: string;
      archived: boolean;
    }
  | ({ action: "start" } & z.input<typeof startSchema>)
  | ({ action: "manual" } & z.input<typeof manualSchema>)
  | ({ action: "edit-entry"; original: OriginalEntry } & z.input<
      typeof editSchema
    >)
  | {
      action: "set-start";
      id: string;
      startedAt: string;
      originalStart: string;
    }
  | { action: "delete-entry"; id: string; original: OriginalEntry }
  | { action: "stop"; id: string }
  | { action: "set-status"; ids: string[]; status: Status };

export type InvoiceEdit =
  | DeliveryEdit
  | ReplyEdit
  | ({ action: "save" } & DraftInput)
  | { action: "preview"; draft: DraftInput }
  | { action: "delete"; id?: string; version?: number }
  | ({
      review: Review;
      document: Issued;
      confirmed: true;
    } & (
      | { action: "issue"; id: string; version: number }
      | { action: "issue-preview"; draft: DraftInput; preview: DraftInvoice }
    ))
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
    original: Partial<ProfileDraft>;
    fields: Partial<
      Omit<z.input<typeof businessProfileSchema>, "paymentTermsDays">
    > & { paymentTermsDays?: string | number };
    effectiveFrom?: string;
    annualFrequency?: true;
    originalTaxHistory?: ProfileHistory["tax"];
  };
  backups: { backup: WorkspaceBackup; revision: string; objects: Objects };
};

/**
 * Refresh before reading a view. Keep the local Response so callers can
 * distinguish session expiry and read CSV as text or errors as JSON.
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
 * The JSON command and list of selected files are captured at submission.
 * Staging adds document IDs only to the queued copy of an expense or external sale.
 * Preserve the local status code so the drawer can recover from a stale Undo.
 */
export async function saveBankCommand(
  request: BankRequest,
  files?: readonly File[],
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
