/**
 * @file Read and edit invoice drafts, reserve time and issue frozen documents inside
 * a private workspace copy. See docs/development.md for source-entry and numbering
 * invariants.
 */

import { profileOn } from "../profile-history";
import { invoiceChecks } from "../tax-overview";
import { finance } from "../ledger-validation";
import { adjustmentSchema, prepareAdjustment } from "../invoice-adjustment";
import { emptyLedger, invoiceBalances } from "../ledger";
import { berlinDay } from "../invoice-number";
import { prepareDocument, reviewSchema } from "../invoice-issue";
import { z } from "zod";
import { type WorkspaceBackup } from "../workspace-backup";
import { effectiveRate, type CurrencyCode } from "../billing";
import {
  calculateLine,
  draftSchema,
  invoiceTotals,
  MAX_INVOICE_ENTRIES,
  type SourceEntry,
} from "../invoices";
import { calculateVat, vatRateInput } from "../vat";
import { idSchema, invalid, nowISO } from "./workspace";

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
  const matches = data.invoices.filter(
    (i) =>
      (!q ||
        [i.clientName, i.issued?.number, i.issued?.buyer.name].some((v) =>
          v?.toLowerCase().includes(q),
        )) &&
      (!filter ||
        (checks
          ? checks.has(i.id)
          : filter === "past"
            ? i.issued &&
              balance(i.id, i.totalMinor!).outstanding > 0 &&
              i.issued.due < today
            : filter === "issued"
              ? !!i.issued
              : !i.issued)),
  );
  return {
    invoices: matches
      .sort(
        (a, b) =>
          b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
      )
      .slice((page - 1) * 25, page * 25)
      .map((i) => (i.issued ? { ...i, ...balance(i.id, i.totalMinor!) } : i)),
    count: matches.length,
  };
}

/**
 * Apply a draft, issue or adjustment command in place. Issuing rechecks the approved
 * document and consumes its number together with the time links.
 * @throws DataError on stale approvals or incompatible source entries. The caller
 * must discard the whole candidate on failure.
 */
export function invoicesWrite(data: WorkspaceBackup, body: unknown) {
  const request = z.record(z.string(), z.unknown()).parse(body);
  const action = z
    .enum(["save", "delete", "issue", "adjust"])
    .parse(request.action);
  const timestamp = nowISO();
  const target = data.invoices.find((i) => i.id === request.id);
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
    // Both adjustments passed through their schema. Issuing below instead
    // compares the submitted document as received from the review screen.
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
  if (action === "issue") {
    if (
      !target ||
      target.version !== request.version ||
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
    // Keep the submitted JSON order, including per-line notices. An absent
    // optional logo serializes like undefined. See docs/architecture.md#comparing-saved-records.
    const issued = prepareDocument(target, { profile, customer }, review);
    if (
      JSON.stringify(issued) !== JSON.stringify(request.document) ||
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
  function release(lineIds: string[]) {
    data.entries.forEach((e) => {
      if (e.invoiceLineId && lineIds.includes(e.invoiceLineId)) {
        e.invoiceLineId = null;
        e.updatedAt = timestamp;
      }
    });
  }
  if (action === "delete") {
    const id = idSchema.parse(request.id),
      version = z.number().int().positive().parse(request.version);
    const invoice = data.invoices.find(
      (i) => i.id === id && i.version === version,
    );
    if (!invoice)
      invalid(
        "This draft changed or is no longer available. Reload the draft list.",
        409,
      );
    release(invoice.lines.map((l) => l.id));
    data.invoices = data.invoices.filter((i) => i.id !== id);
    return { ok: true };
  }
  const input = draftSchema.parse(body);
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
  release(
    (existing?.lines ?? [])
      .filter((l) => !lineIds.includes(l.id))
      .map((l) => l.id),
  );
  const lines = input.lines.map((line, position) => {
    const old = line.id ? oldLines.get(line.id) : undefined;
    let sourceEntries: SourceEntry[];
    if (old) {
      // A saved line owns its source snapshots. Requiring remove and
      // re-add for a different selection goes through release() and the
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
