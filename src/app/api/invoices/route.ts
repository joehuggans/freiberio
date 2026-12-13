import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { db } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { Prisma } from "@/generated/prisma/client";
import { effectiveRate, type CurrencyCode } from "@/lib/billing";
import {
  calculateLine,
  draftSchema,
  invoiceTotals,
  MAX_INVOICE_ENTRIES,
  type SourceEntry,
} from "@/lib/invoices";

import { calculateVat, vatRateInput } from "@/lib/vat";

export const dynamic = "force-dynamic";
const idSchema = z.string().min(1).max(100);
const details = { lines: { orderBy: { position: "asc" as const } } };
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
class InvoiceError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
function invalid(message: string, status = 400): never {
  throw new InvoiceError(message, status);
}
function failure(error: unknown) {
  if (error instanceof InvoiceError)
    return json({ error: error.message }, error.status);
  if (error instanceof ZodError)
    return json(
      { error: error.issues[0]?.message || "Check the draft details." },
      400,
    );
  if (error instanceof SyntaxError)
    return json({ error: "Invalid request." }, 400);
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    ["P2002", "P2025", "P2034"].includes(error.code)
  )
    return json(
      {
        error:
          "This work or draft changed in another window. Reload it before saving again.",
      },
      409,
    );
  console.error(
    "Invoice request failed",
    error instanceof Prisma.PrismaClientKnownRequestError
      ? error.code
      : "unexpected error",
  );
  return json(
    { error: "Could not save or load the invoice draft. Please try again." },
    500,
  );
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await getWorkspace(req.headers);
    if (!ctx) return json({ error: "Please sign in." }, 401);
    const scope = { workspaceId: ctx.workspaceId };
    const params = req.nextUrl.searchParams;
    if (params.get("id")) {
      const invoice = await db.draftInvoice.findFirst({
        where: { ...scope, id: idSchema.parse(params.get("id")) },
        include: details,
      });
      if (!invoice) invalid("Draft not found.", 404);
      return json({ invoice });
    }
    if (params.get("view") === "entries") {
      const clientId = idSchema.parse(params.get("client"));
      let startedAt: { gte: Date; lt: Date } | undefined;
      if (params.has("from") || params.has("to")) {
        const from = new Date(z.iso.datetime().parse(params.get("from")));
        const to = new Date(z.iso.datetime().parse(params.get("to")));
        if (from >= to) invalid("Choose a valid date range.");
        startedAt = { gte: from, lt: to };
      }
      const client = await db.client.findFirst({
        where: { id: clientId, ...scope },
      });
      if (!client) invalid("Client not found.", 404);
      const [entries, profile] = await Promise.all([
        db.timeEntry.findMany({
          where: {
            ...scope,
            project: { clientId },
            status: "UNBILLED",
            endedAt: { not: null },
            startedAt,
          },
          include: {
            project: true,
            invoiceLine: { select: { invoiceId: true } },
          },
          orderBy: [{ startedAt: "asc" }, { id: "asc" }],
          take: MAX_INVOICE_ENTRIES + 1,
        }),
        db.businessProfile.findUnique({
          where: scope,
          select: { defaultHourlyRateMinor: true, currencyCode: true },
        }),
      ]);
      if (entries.length > MAX_INVOICE_ENTRIES)
        invalid("More than 500 entries match. Narrow the date range.");
      return json({
        entries: entries.map((entry) => {
          const currencyCode = entry.project.currencyCode as CurrencyCode;
          const rate = effectiveRate(currencyCode, {
            project: entry.project.hourlyRateMinor,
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
            id: entry.id,
            updatedAt: entry.updatedAt,
            description: entry.description,
            projectId: entry.projectId,
            projectName: entry.project.name,
            startedAt: entry.startedAt,
            durationSeconds: entry.durationSeconds,
            currencyCode,
            hourlyRateMinor: rate?.amount ?? null,
            rateSource: rate?.source ?? null,
            invoiceId: entry.invoiceLine?.invoiceId ?? null,
          };
        }),
      });
    }
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(100000)
      .parse(params.get("page") || 1);
    const [invoices, count] = await Promise.all([
      db.draftInvoice.findMany({
        where: scope,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * 25,
        take: 25,
      }),
      db.draftInvoice.count({ where: scope }),
    ]);
    return json({ invoices, count });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    if (
      req.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin
    )
      return json({ error: "Invalid request origin." }, 403);
    const ctx = await getWorkspace(req.headers);
    if (!ctx) return json({ error: "Please sign in." }, 401);
    const body = await req.json();
    const action = z.enum(["save", "delete"]).parse(body.action);
    const scope = { workspaceId: ctx.workspaceId };
    if (action === "delete") {
      const id = idSchema.parse(body.id);
      const version = z.number().int().positive().parse(body.version);
      const result = await db.draftInvoice.deleteMany({
        where: { id, version, ...scope },
      });
      if (!result.count)
        invalid(
          "This draft changed or is no longer available. Reload the draft list.",
          409,
        );
      // Cascading line deletion releases linked time, without changing its billing status.
      return json({ ok: true });
    }
    const input = draftSchema.parse(body);
    const entryIds = input.lines.flatMap((line) =>
      line.entries.map((entry) => entry.id),
    );
    if (entryIds.length > MAX_INVOICE_ENTRIES)
      invalid("Use at most 500 time entries in one draft.");
    if (new Set(entryIds).size !== entryIds.length)
      invalid("A time entry can only appear once in a draft.");
    const lineIds = input.lines.flatMap((line) => (line.id ? [line.id] : []));
    if (new Set(lineIds).size !== lineIds.length)
      invalid("A line can only appear once in a draft.");
    const invoice = await db.$transaction(
      async (tx) => {
        const client = await tx.client.findFirst({
          where: { id: input.clientId, ...scope },
        });
        if (!client) invalid("Choose a client from your workspace.");
        let existing = input.id
          ? await tx.draftInvoice.findFirst({
              where: { id: input.id, ...scope },
              include: details,
            })
          : null;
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
          const locked = await tx.draftInvoice.updateMany({
            where: { ...scope, id: existing.id, version: input.version },
            data: { version: { increment: 1 } },
          });
          if (!locked.count)
            invalid(
              "This draft changed in another window. Reload it before saving again.",
              409,
            );
          // Read after acquiring the version lock, so the line snapshot is current.
          existing = await tx.draftInvoice.findFirstOrThrow({
            where: { id: existing.id, ...scope },
            include: details,
          });
        } else if (lineIds.length)
          invalid("New drafts cannot reuse saved line IDs.");
        const existingLines = new Map(
          (existing?.lines || []).map((line) => [line.id, line]),
        );
        for (const id of lineIds)
          if (!existingLines.has(id)) invalid("Select lines from this draft.");
        const header = {
          title: existing?.clientName ?? client.name,
          notes: input.notes,
          periodFrom: input.periodFrom ?? existing?.periodFrom ?? null,
          periodTo: input.periodTo ?? existing?.periodTo ?? null,
        };
        const draft =
          existing ||
          (await tx.draftInvoice.create({
            data: {
              ...scope,
              ...header,
              clientId: client.id,
              clientName: client.name,
              currencyCode: input.currencyCode,
            },
          }));
        if (existing)
          await tx.invoiceLine.deleteMany({
            where: { invoiceId: draft.id, id: { notIn: lineIds } },
          });
        const amounts: {
          amountMinor: number;
          vatAmountMinor: number | null;
        }[] = [];
        for (const [position, line] of input.lines.entries()) {
          const old = line.id ? existingLines.get(line.id) : null;
          let sourceEntries: SourceEntry[];
          if (old) {
            sourceEntries = old.sourceEntries as unknown as SourceEntry[];
            if (
              sourceEntries.length !== line.entries.length ||
              sourceEntries.some(
                (source) =>
                  !line.entries.some((entry) => entry.id === source.id),
              )
            )
              invalid(
                "Remove the line and add the desired time entries again to change its linked work.",
              );
          } else {
            const entries = line.entries.length
              ? await tx.timeEntry.findMany({
                  where: {
                    ...scope,
                    id: { in: line.entries.map((entry) => entry.id) },
                    project: { clientId: client.id },
                  },
                  include: { project: true },
                })
              : [];
            if (entries.length !== line.entries.length)
              invalid(
                "Select time entries belonging to this client and workspace.",
              );
            sourceEntries = entries.map((entry) => {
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
              if (entry.project.currencyCode !== input.currencyCode)
                invalid(
                  "All selected work must use the invoice currency. Currency conversion is not applied.",
                );
              if (
                line.entries.find((source) => source.id === entry.id)
                  ?.updatedAt !== entry.updatedAt.toISOString()
              )
                invalid(
                  "Some selected time changed. Refresh the entries and add them again.",
                  409,
                );
              return {
                id: entry.id,
                updatedAt: entry.updatedAt.toISOString(),
                description: entry.description,
                projectId: entry.projectId,
                projectName: entry.project.name,
                startedAt: entry.startedAt.toISOString(),
                durationSeconds: entry.durationSeconds,
              };
            });
          }
          if (sourceEntries.length && line.unit !== "HOUR")
            invalid("Tracked work must use hours.");
          let calculated;
          try {
            const net = calculateLine(
              { ...line, sourceEntries },
              input.currencyCode,
            );
            calculated = {
              ...net,
              ...calculateVat(net.amountMinor, {
                vatRate:
                  line.vatRate ?? vatRateInput(old?.vatRateBasisPoints ?? null),
                vatReason: line.vatReason ?? old?.vatReasonCode ?? "",
                vatReasonText: line.vatReasonText ?? old?.vatReasonText ?? "",
              }),
            };
          } catch (error) {
            invalid((error as Error).message);
          }
          amounts.push(calculated);
          const values = {
            position,
            description: line.description,
            quantity: line.quantity.replace(",", "."),
            unit: line.unit,
            ...calculated,
          };
          if (old)
            await tx.invoiceLine.update({
              where: { id: old.id },
              data: values,
            });
          else {
            const created = await tx.invoiceLine.create({
              data: {
                invoiceId: draft.id,
                ...values,
                sourceEntries:
                  sourceEntries as unknown as Prisma.InputJsonValue,
              },
            });
            for (const entry of sourceEntries) {
              // The conditional row update arbitrates competing drafts and time edits.
              const reserved = await tx.timeEntry.updateMany({
                where: {
                  id: entry.id,
                  ...scope,
                  invoiceLineId: null,
                  status: "UNBILLED",
                  endedAt: { not: null },
                  updatedAt: new Date(entry.updatedAt),
                },
                data: { invoiceLineId: created.id },
              });
              if (!reserved.count)
                invalid(
                  "Some selected time changed or was added to another draft. Refresh the available entries.",
                  409,
                );
            }
          }
        }
        let totals;
        try {
          totals = invoiceTotals(amounts);
        } catch (error) {
          invalid((error as Error).message);
        }
        return tx.draftInvoice.update({
          where: { id: draft.id },
          data: { ...header, ...totals },
          include: details,
        });
      },
      { timeout: 30000 },
    );
    return json({ invoice });
  } catch (error) {
    return failure(error);
  }
}
