/**
 * @file Read and edit invoice drafts, reserve time, issue frozen documents and
 * record sends and replies inside a private workspace copy. See docs/development.md
 * for source-entry and numbering invariants.
 */

import { profileOn } from "../profile-history";
import { invoiceChecks } from "../tax-overview";
import { finance } from "../ledger-validation";
import { adjustmentSchema, prepareAdjustment } from "../invoice-adjustment";
import { deliveryEditSchema, validDeliveryChange } from "../invoice-delivery";
import { deliveryState, emailStatus, replyEditSchema, validReply, type EmailAttempt } from "../invoice-send";
import { emptyLedger, invoiceBalances } from "../ledger";
import { berlinDay } from "../invoice-number";
import { issuedSchema, prepareDocument, reviewSchema } from "../invoice-issue";
import { z } from "zod";
import {
  invoiceSchema,
  parseWorkspaceBackup,
  type WorkspaceBackup,
} from "../workspace-backup";
import { effectiveRate, type CurrencyCode } from "../billing";
import {
  calculateLine,
  draftSchema,
  invoiceTotals,
  INVOICES_PER_PAGE,
  MAX_INVOICE_ENTRIES,
  type DraftInput,
  type SourceEntry,
} from "../invoices";
import { calculateVat, vatRateInput } from "../vat";
import { idSchema, invalid, nowISO } from "./workspace";

type StoredInvoice = WorkspaceBackup["invoices"][number];

/**
 * Select invoice details, source time or the invoice list from the unlocked snapshot.
 * Source selection is bounded so preparing a draft cannot silently drop excess
 * entries.
 */
export function invoicesRead(data: WorkspaceBackup, params: URLSearchParams) {
  const { balance } = invoiceBalances(data.ledger);
  if (params.get("id")) {
    const invoice = data.invoices.find(
      (i) => i.id === idSchema.parse(params.get("id")),
    );
    if (!invoice) invalid("Invoice not found", 404);
    return {
      invoice: invoice.issued
        ? {
            ...invoice,
            ...balance(invoice.id, invoice.totalMinor!),
            pdfs: data.invoicePdfs?.filter((pdf) => pdf.invoiceId === invoice.id),
            deliveries: data.invoiceDeliveries?.filter(
              (delivery) => delivery.invoiceId === invoice.id,
            ),
            emails: data.invoiceEmails?.filter(
              (email) => email.invoiceId === invoice.id,
            ),
            adjustments: data.ledger?.adjustments?.filter(
              (a) => a.originalId === invoice.id,
            ),
            replacementId: data.invoices.find(
              (i) => i.replacementOf === invoice.id,
            )?.id,
          }
        : invoice,
      context: {
        ...(invoice.issued ? { finance: finance(data) } : {}),
        profile: data.businessProfile && profileOn(data.businessProfile),
        customer: data.clients.find((c) => c.id === invoice.clientId),
      },
    };
  }
  if (params.get("view") === "entries") {
    const clientId = idSchema.parse(params.get("client"));
    const client = data.clients.find((c) => c.id === clientId);
    if (!client) invalid("Client not found.", 404);
    let from: string | undefined, to: string | undefined;
    if (params.has("from") || params.has("to")) {
      from = z.iso.datetime().parse(params.get("from"));
      to = z.iso.datetime().parse(params.get("to"));
      if (Date.parse(from) >= Date.parse(to))
        invalid("Choose a valid date range.");
    }
    const selected = new Set(params.getAll("entry"));
    const entries = data.entries
      .filter(
        (e) =>
          data.projects.find((p) => p.id === e.projectId)?.clientId ===
            clientId &&
          (!selected.size || selected.has(e.id)) &&
          e.status === "UNBILLED" &&
          e.endedAt &&
          (!from || Date.parse(e.startedAt) >= Date.parse(from)) &&
          (!to || Date.parse(e.startedAt) < Date.parse(to)),
      )
      .sort(
        (a, b) =>
          a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id),
      );
    if (entries.length > MAX_INVOICE_ENTRIES)
      invalid("More than 500 entries match. Narrow the date range.");
    return {
      entries: entries.map((e) => {
        const p = data.projects.find((p) => p.id === e.projectId)!;
        const profile = data.businessProfile;
        const currencyCode = p.currencyCode as CurrencyCode;
        const rate = effectiveRate(currencyCode, {
          project: p.hourlyRateMinor,
          client: {
            amount: client.hourlyRateMinor,
            currency: client.billingCurrency as CurrencyCode,
          },
          business: profile
            ? {
                amount: profile.defaultHourlyRateMinor,
                currency: profile.currencyCode as CurrencyCode,
              }
            : undefined,
        });
        return {
          id: e.id,
          updatedAt: e.updatedAt,
          description: e.description,
          projectId: p.id,
          projectName: p.name,
          startedAt: e.startedAt,
          durationSeconds: e.durationSeconds,
          currencyCode,
          hourlyRateMinor: rate?.amount ?? null,
          rateSource: rate?.source ?? null,
          invoiceId:
            data.invoices.find((i) =>
              i.lines.some((l) => l.id === e.invoiceLineId),
            )?.id ?? null,
        };
      }),
    };
  }
  const page = z.coerce
    .number()
    .int()
    .min(1)
    .max(100000)
    .parse(params.get("page") || 1);
  const q = params.get("q")?.trim().toLowerCase(),
    filter = params.get("status");
  const today = berlinDay();
  const checks =
    filter === "tax"
      ? new Set(invoiceChecks(finance(data)).map((i) => i.id))
      : undefined;
  // The list describes the original document. Sends of a separately numbered
  // correction or cancellation appear only beside that document in the detail.
  const latest = new Map(
    data.invoiceDeliveries?.map((delivery) => [delivery.number, delivery]),
  );
  const pdfs = new Map(data.invoicePdfs?.map((pdf) => [pdf.number, pdf]));
  const emails = new Map<string, EmailAttempt[]>();
  for (const email of data.invoiceEmails ?? []) {
    const attempts = emails.get(email.number) ?? [];
    attempts.push(email);
    emails.set(email.number, attempts);
  }
  const matches = data.invoices.filter((invoice) => {
    const doc = invoice.issued;
    if (
      q && ![invoice.clientName, doc?.number, doc?.buyer.name].some(
        (value) => value?.toLowerCase().includes(q),
      )
    ) return false;
    if (!filter) return true;
    if (checks) return checks.has(invoice.id);
    if (["sent", "unrecorded", "email", "pending", "delayed", "delivered", "bounced", "acknowledged"].includes(filter)) {
      if (!doc) return false;
      const manual = !!latest.get(doc.number)?.sentOn;
      const { latest: last, sent } = emailStatus(emails.get(doc.number) ?? []);
      if (filter === "sent") return manual;
      if (filter === "email") return !!sent;
      if (filter === "acknowledged")
        return !!latest.get(doc.number)?.acknowledgedOn || !!sent?.replies?.at(-1)?.receivedOn;
      const pending = last?.result.state === "pending";
      if (filter === "pending") return pending;
      if (filter === "unrecorded") return !manual && !sent && !pending;
      return sent && deliveryState(sent.result) === filter;
    }
    if (filter === "past")
      return doc && doc.due < today && balance(invoice.id, invoice.totalMinor!).outstanding > 0;
    return filter === "issued" ? !!doc : !doc;
  });
  return {
    invoices: matches
      .sort(
        (a, b) =>
          b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
      )
      .slice((page - 1) * INVOICES_PER_PAGE, page * INVOICES_PER_PAGE)
      .map((invoice) => {
        if (!invoice.issued) return invoice;
        const delivery = latest.get(invoice.issued.number);
        const pdf = pdfs.get(invoice.issued.number);
        return {
          ...invoice,
          ...balance(invoice.id, invoice.totalMinor!),
          pdfs: pdf ? [pdf] : [],
          emails: emails.get(invoice.issued.number),
          deliveries: delivery ? [delivery] : [],
        };
      }),
    count: matches.length,
  };
}

/** A reply is a private sender observation. It never sets an SES outcome. */
function recordReply(data: WorkspaceBackup, request: unknown) {
  const parsed = replyEditSchema.safeParse(request);
  if (!parsed.success) invalid("Check the acknowledgement date.");
  const { attemptId, invoiceId, number, previousId, receivedOn } = parsed.data;
  const attempt = data.invoiceEmails?.find((item) =>
    item.id === attemptId && item.invoiceId === invoiceId && item.number === number,
  );
  const previous = attempt?.replies?.at(-1);
  if (attempt?.result.state !== "accepted" || attempt.result.local || previousId !== (previous?.id ?? null))
    invalid("Reload the invoice and check its send record.", 409);

  const reply = { id: crypto.randomUUID(), recordedAt: nowISO(), previousId, receivedOn };
  if (!validReply(reply, previous, attempt.result.acceptedAt)) invalid("Check the acknowledgement date.");
  (attempt.replies ??= []).push(reply);
  return invoicesRead(data, new URLSearchParams({ id: invoiceId }));
}

/**
 * A send can be corrected without changing the invoice version used by
 * adjustments. Compare the last send ID instead, including a retracted mark,
 * so a retry or stale tab cannot recreate a mark that was cleared.
 */
function recordDelivery(data: WorkspaceBackup, request: unknown) {
  const parsed = deliveryEditSchema.safeParse(request);
  if (!parsed.success) invalid("Check the send date, recipient and any reply date.");
  const { action, ...change } = parsed.data;
  const invoice = data.invoices.find((item) => item.id === change.invoiceId);
  if (!invoice?.issued) invalid("Only issued documents can be marked as sent.", 409);
  const document = invoice.issued.number === change.number
    ? invoice.issued
    : data.ledger?.adjustments?.find(
        (item) => item.originalId === invoice.id && item.number === change.number,
      );
  const previous = data.invoiceDeliveries?.findLast(
    (item) => item.number === change.number,
  );
  if (!document || change.previousId !== (previous?.id ?? null))
    invalid("Reload the invoice and check its send record.", 409);

  const delivery = { ...change, id: crypto.randomUUID(), recordedAt: nowISO() };
  if (!validDeliveryChange(delivery, previous, document.date))
    invalid("Check the send date, recipient and any reply date.");
  (data.invoiceDeliveries ??= []).push(delivery);
  return invoicesRead(data, new URLSearchParams({ id: invoice.id }));
}

/**
 * Apply the normal pricing and reservation checks on a disposable copy. Returning
 * to the editor or downloading the preview leaves the unlocked snapshot untouched.
 */
export function previewInvoice(snapshot: WorkspaceBackup, draft: unknown) {
  const data = structuredClone(snapshot);
  const { invoice } = saveDraft(data, draftSchema.parse(draft), nowISO());
  return invoicesRead(
    parseWorkspaceBackup(data),
    new URLSearchParams({ id: invoice.id }),
  );
}

/**
 * The issued header omits the lines, totals and notes shown in the PDF. Compare
 * those too, ignoring only timestamps and IDs generated for unsaved records.
 */
function reviewValues(invoice: StoredInvoice, input: DraftInput) {
  return {
    ...invoice,
    id: input.id ? invoice.id : undefined,
    createdAt: undefined,
    updatedAt: undefined,
    lines: invoice.lines.map((line, index) => ({
      ...line,
      id: input.lines[index]?.id ? line.id : undefined,
    })),
  };
}

/** Rebuild the preview from current records. Never persist prices or links from the approval. */
function reviewedDraft(
  data: WorkspaceBackup,
  request: Record<string, unknown>,
  timestamp: string,
): StoredInvoice {
  const input = draftSchema.parse(request.draft);
  const { invoice } = saveDraft(data, input, timestamp);
  const approved = invoiceSchema.safeParse(request.preview);
  if (
    !approved.success ||
    JSON.stringify(reviewValues(approved.data, input)) !==
      JSON.stringify(reviewValues(invoiceSchema.parse(invoice), input))
  )
    invalid("The invoice details changed. Reload and review them again.", 409);
  return invoice;
}

/**
 * Apply a draft, issue, delivery or adjustment command. Issuing rechecks the approved
 * document and consumes its number together with the time links.
 * @throws DataError on stale approvals or incompatible source entries. The caller
 * must discard the whole candidate on failure.
 */
export function invoicesWrite(data: WorkspaceBackup, body: unknown) {
  const request = z.record(z.string(), z.unknown()).parse(body);
  const action = z
    .enum(["save", "delete", "issue", "issue-preview", "adjust", "delivery", "acknowledge"])
    .parse(request.action);
  if (action === "delivery") return recordDelivery(data, request);
  if (action === "acknowledge") return recordReply(data, request);
  const timestamp = nowISO();
  const target = action === "issue-preview"
    ? reviewedDraft(data, request, timestamp)
    : data.invoices.find((i) => i.id === request.id);
  if (action === "adjust") {
    const profile = data.businessProfile;
    const b = (data.ledger ??= emptyLedger());
    const history = (b.adjustments ??= []);
    // A payment can change the balance without changing the issued document. Reject
    // an adjustment reviewed against an earlier amount received.
    if (
      !target?.issued ||
      !profile?.numbering ||
      request.confirmed !== true ||
      request.format !== "pdf" ||
      request.received !==
        invoiceBalances(b).balance(target.id, target.totalMinor!).received
    )
      invalid("Reload the invoice and check the number and date.", 409);
    const input = adjustmentSchema.parse(request.document);
    const doc = prepareAdjustment(
      target,
      profile.numbering,
      history.filter((a) => a.originalId === target.id),
      input,
    );
    // Both adjustments passed through their schema, including the numbering fields.
    if (JSON.stringify(input) !== JSON.stringify(doc))
      invalid("Reload the invoice and check the number and date.", 409);
    if (doc.kind === "replace") {
      if (
        target.lines.some((l) => l.sourceEntries.length) &&
        request.reuse !== true
      )
        invalid("Confirm reuse of the billed hours.");
      const { issued, ...base } = target;
      // Copy the work snapshots into a new draft with fresh line IDs.
      // Moving the Billed entries would break the original's reservation.
      data.invoices.push({
        ...base,
        id: crypto.randomUUID(),
        replacementOf: target.id,
        version: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        lines: base.lines.map((l) => ({ ...l, id: crypto.randomUUID() })),
      });
    }
    if (data.version < 7) data.version = 7;
    data.bankAccounts ??= [];
    data.transactions ??= [];
    history.push(doc);
    b.revision++;
    profile.numbering = { ...doc.numbering, next: doc.numbering.next + 1 };
    profile.updatedAt = timestamp;
    return invoicesRead(data, new URLSearchParams({ id: target.id }));
  }
  if (target?.issued)
    invalid("Issued invoices cannot be changed or deleted.", 409);
  if (action === "save") return saveDraft(data, draftSchema.parse(body), timestamp);
  if (action === "issue" || action === "issue-preview") {
    if (
      !target ||
      (action === "issue" && target.version !== request.version) ||
      request.confirmed !== true
    )
      invalid("Reload the draft and confirm the review before issuing.", 409);
    const review = reviewSchema.parse(request.review);
    const profile = data.businessProfile;
    if (!profile || review.date !== berlinDay())
      invalid("Reload the draft and confirm the review before issuing.", 409);
    const customer = data.clients.find((c) => c.id === target.clientId)!;
    // The draft version cannot detect a changed address or a number taken
    // by another invoice. Rebuild the document the user approved before issue.
    const issued = prepareDocument(target, { profile, customer }, review);
    // prepareDocument already applied this strict schema. Parse both sides in
    // field order, preserving the position of each line's notice. A malformed
    // approval must produce the same conflict as a stale one.
    const approved = issuedSchema.safeParse(request.document);
    if (
      !approved.success ||
      JSON.stringify(issued) !== JSON.stringify(approved.data) ||
      data.invoices.some((i) => i.issued?.number === issued.number)
    )
      invalid(
        "The invoice details changed. Reload and review them again.",
        409,
      );
    const ids = new Set(target.lines.map((l) => l.id));
    // Replacement lines refer back to time already billed on the original. The entry
    // may still carry the original line ID.
    const reused = new Set(
      target.replacementOf
        ? target.lines.flatMap((l) => l.sourceEntries.map((s) => s.id))
        : [],
    );
    for (const entry of data.entries) {
      if (
        !entry.invoiceLineId ||
        (!ids.has(entry.invoiceLineId) && !reused.has(entry.id))
      )
        continue;
      // The end is exclusive. Work stopping exactly at Berlin midnight
      // belongs to the preceding service day.
      if (
        !entry.endedAt ||
        Date.parse(entry.endedAt) > Date.parse(timestamp) ||
        berlinDay(new Date(entry.startedAt)) < review.from ||
        berlinDay(new Date(Date.parse(entry.endedAt) - 1)) > review.to
      )
        invalid(
          "The service period must cover all linked work and the work must have ended.",
        );
      if (entry.status === "BILLED") continue;
      entry.status = "BILLED";
      entry.updatedAt = timestamp;
    }
    target.issued = issued;
    target.updatedAt = timestamp;
    target.version++;
    if (data.version === 1) data.version = 2;
    // Invoice and counter live in the same encrypted save. A competing
    // tab that loses the revision check must review the new number.
    profile.numbering = {
      ...issued.numbering,
      next: issued.numbering.next + 1,
    };
    profile.updatedAt = timestamp;
    return { invoice: target };
  }

  if (action !== "delete") invalid("Invalid request.");
  const id = idSchema.parse(request.id),
    version = z.number().int().positive().parse(request.version);
  if (!target || target.version !== version)
    invalid(
      "This draft changed or is no longer available. Reload the draft list.",
      409,
    );
  releaseLines(data, target.lines.map((line) => line.id), timestamp);
  data.invoices = data.invoices.filter((invoice) => invoice.id !== id);
  return { ok: true };
}

function releaseLines(data: WorkspaceBackup, lineIds: string[], timestamp: string) {
  data.entries.forEach((entry) => {
    if (entry.invoiceLineId && lineIds.includes(entry.invoiceLineId)) {
      entry.invoiceLineId = null;
      entry.updatedAt = timestamp;
    }
  });
}

/** Price the draft and reserve its source time on the caller's private copy. */
function saveDraft(data: WorkspaceBackup, input: DraftInput, timestamp: string) {
  const entryIds = input.lines.flatMap((l) => l.entries.map((e) => e.id));
  if (entryIds.length > MAX_INVOICE_ENTRIES)
    invalid("Use at most 500 time entries in one draft.");
  if (new Set(entryIds).size !== entryIds.length)
    invalid("A time entry can only appear once in a draft.");
  const lineIds = input.lines.flatMap((l) => (l.id ? [l.id] : []));
  if (new Set(lineIds).size !== lineIds.length)
    invalid("A line can only appear once in a draft.");
  const client = data.clients.find((c) => c.id === input.clientId);
  if (!client) invalid("Choose a client from your workspace.");
  const existing = data.invoices.find((i) => i.id === input.id);
  if (existing?.issued) invalid("Issued invoices cannot be changed or deleted.", 409);
  if (input.id && !existing) invalid("Draft not found.", 404);
  if (existing) {
    if (
      existing.clientId !== input.clientId ||
      existing.currencyCode !== input.currencyCode
    )
      invalid(
        "The client and currency of a saved draft cannot be changed. Create a new draft instead.",
      );
    if (input.version === undefined)
      invalid("Reload the draft before saving.", 409);
    if (input.version !== existing.version)
      invalid(
        "This draft changed in another window. Reload it before saving again.",
        409,
      );
  } else if (lineIds.length) invalid("New drafts cannot reuse saved line IDs.");
  const oldLines = new Map((existing?.lines ?? []).map((l) => [l.id, l]));
  for (const id of lineIds)
    if (!oldLines.has(id)) invalid("Select lines from this draft.");
  releaseLines(
    data,
    (existing?.lines ?? [])
      .filter((l) => !lineIds.includes(l.id))
      .map((l) => l.id),
    timestamp,
  );
  const lines = input.lines.map((line, position) => {
    const old = line.id ? oldLines.get(line.id) : undefined;
    let sourceEntries: SourceEntry[];
    if (old) {
      // A saved line owns its source snapshots. Requiring remove and
      // re-add for a different selection goes through releaseLines and the
      // same stale-entry checks used by a brand new line.
      sourceEntries = old.sourceEntries;
      if (
        sourceEntries.length !== line.entries.length ||
        sourceEntries.some((s) => !line.entries.some((e) => e.id === s.id))
      )
        invalid(
          "Remove the line and add the desired time entries again to change its linked work.",
        );
    } else {
      sourceEntries = line.entries.map((source) => {
        const entry = data.entries.find((e) => e.id === source.id);
        const project =
          entry && data.projects.find((p) => p.id === entry.projectId);
        if (!entry || !project || project.clientId !== client.id)
          invalid(
            "Select time entries belonging to this client and workspace.",
          );
        if (entry.invoiceLineId)
          invalid(
            "Some selected time is already in another draft. Refresh the available entries.",
            409,
          );
        if (
          !entry.endedAt ||
          entry.status !== "UNBILLED" ||
          !entry.durationSeconds
        )
          invalid("Only completed Billable entries can be added.");
        if (project.currencyCode !== input.currencyCode)
          invalid(
            "All selected work must use the invoice currency. Currency conversion is not applied.",
          );
        if (source.updatedAt !== entry.updatedAt)
          invalid(
            "Some selected time changed. Refresh the entries and add them again.",
            409,
          );
        return {
          id: entry.id,
          updatedAt: entry.updatedAt,
          description: entry.description,
          projectId: project.id,
          projectName: project.name,
          startedAt: entry.startedAt,
          durationSeconds: entry.durationSeconds,
        };
      });
    }
    if (sourceEntries.length && line.unit !== "HOUR")
      invalid("Tracked work must use hours.");
    const net = calculateLine({ ...line, sourceEntries }, input.currencyCode);
    const vat = calculateVat(net.amountMinor, {
      vatRate: line.vatRate ?? vatRateInput(old?.vatRateBasisPoints ?? null),
      vatReason: line.vatReason ?? old?.vatReasonCode ?? "",
      vatReasonText: line.vatReasonText ?? old?.vatReasonText ?? "",
    });
    const id = old?.id ?? crypto.randomUUID();
    if (!old)
      sourceEntries.forEach((s) => {
        const entry = data.entries.find((e) => e.id === s.id)!;
        entry.invoiceLineId = id;
        entry.updatedAt = timestamp;
      });
    return {
      id,
      position,
      description: line.description,
      quantity: line.quantity.replace(",", "."),
      unit: line.unit,
      ...net,
      ...vat,
      sourceEntries,
    };
  });
  const invoice = {
    ...(existing?.replacementOf
      ? { replacementOf: existing.replacementOf }
      : {}),
    id: existing?.id ?? crypto.randomUUID(),
    clientId: client.id,
    clientName: existing?.clientName ?? client.name,
    title: existing?.clientName ?? client.name,
    currencyCode: input.currencyCode,
    notes: input.notes,
    periodFrom: input.periodFrom ?? existing?.periodFrom ?? null,
    periodTo: input.periodTo ?? existing?.periodTo ?? null,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
    version: (existing?.version ?? 0) + 1,
    lines,
    ...invoiceTotals(lines),
  };
  if (existing) data.invoices[data.invoices.indexOf(existing)] = invoice;
  else data.invoices.push(invoice);
  return { invoice };
}
