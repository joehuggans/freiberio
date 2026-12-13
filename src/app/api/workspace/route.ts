import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { db } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { statusLabels } from "@/lib/types";
import { Prisma } from "@/generated/prisma/client";
import { monetaryRateSchema } from "@/lib/billing-validation";
import { nextProjectColor } from "@/lib/project-colors";
import {
  clientSchema,
  projectSchema,
  entrySchema,
  manualSchema,
  editSchema,
  statusSchema,
  idsSchema,
  duration,
  csvCell,
} from "@/lib/validation";
import { getLocale } from "@/lib/locale-server";
import { translator } from "@/lib/i18n";
export const dynamic = "force-dynamic";
const include = {
  project: { include: { client: true } },
  invoiceLine: { select: { invoiceId: true } },
} as const;
function fail(error: unknown) {
  if (error instanceof ZodError)
    return NextResponse.json(
      { error: error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002")
      return NextResponse.json(
        {
          error:
            "That name already exists, or you already have a timer running.",
        },
        { status: 409 },
      );
    if (error.code === "P2025")
      return NextResponse.json(
        { error: "This item no longer exists." },
        { status: 404 },
      );
    console.error("Database operation failed:", error.code);
    return NextResponse.json(
      { error: "Could not save your changes. Please try again." },
      { status: 500 },
    );
  }
  if (error instanceof Error && error.name === "InputError")
    return NextResponse.json({ error: error.message }, { status: 400 });
  console.error("Workspace request failed:", error);
  return NextResponse.json(
    { error: "Something went wrong. Please try again." },
    { status: 500 },
  );
}
function invalid(message: string): never {
  const e = new Error(message);
  e.name = "InputError";
  throw e;
}
function entryDuration(a: string | Date, b: string | Date) {
  try {
    return duration(a, b);
  } catch (e) {
    invalid((e as Error).message);
  }
}
export async function GET(req: NextRequest) {
  try {
    const ctx = await getWorkspace(req.headers);
    if (!ctx)
      return NextResponse.json({ error: "Please sign in." }, { status: 401 });
    const s = req.nextUrl.searchParams;
    const date = (key: string) =>
      s.get(key) ? new Date(z.iso.datetime().parse(s.get(key))) : undefined;
    const from = date("from"),
      to = date("to"),
      today = date("today"),
      week = date("week");
    if (from && to && from >= to) invalid("Choose a valid date range.");
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(100000)
      .parse(s.get("page") || 1);
    const status = s.get("status")
      ? statusSchema.parse(s.get("status"))
      : undefined;
    const billable = s.get("billable");
    const where: Prisma.TimeEntryWhereInput = {
      workspaceId: ctx.workspaceId,
      ...(s.get("completed") === "true" ? { endedAt: { not: null } } : {}),
      ...(s.get("project") ? { projectId: s.get("project")! } : {}),
      ...(s.get("client") ? { project: { clientId: s.get("client")! } } : {}),
      ...(s.get("q")
        ? {
            description: {
              contains: s.get("q")!.slice(0, 200),
            },
          }
        : {}),
      ...(status
        ? { status }
        : billable === "yes"
          ? { status: { in: ["UNBILLED", "BILLED"] } }
          : billable === "no"
            ? { status: "NON_BILLABLE" }
            : {}),
      ...(from || to ? { startedAt: { gte: from, lt: to } } : {}),
    };
    if (s.get("export") === "csv") {
      const entries = await db.timeEntry.findMany({
        where,
        include,
        orderBy: { startedAt: "desc" },
        take: 100001,
      });
      if (entries.length > 100000)
        invalid("Narrow the date range to export fewer than 100,000 entries.");
      const t = translator(await getLocale());
      const rows = [
        [
          t("Description"),
          t("Client"),
          t("Project"),
          t("Billing status"),
          t("Start (UTC)"),
          t("End (UTC)"),
          t("Duration (seconds)"),
        ],
        ...entries.map((e) => [
          e.description,
          e.project.client.name,
          e.project.name,
          t(statusLabels[e.status]),
          e.startedAt.toISOString(),
          e.endedAt?.toISOString() ?? "",
          e.durationSeconds ?? "",
        ]),
      ];
      return new NextResponse(
        "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n"),
        {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition":
              'attachment; filename="freiberio-report.csv"',
            "Cache-Control": "no-store",
          },
        },
      );
    }
    const scope = { workspaceId: ctx.workspaceId };
    const [
      entries,
      count,
      clients,
      projects,
      running,
      groups,
      projectTotals,
      todayTotal,
      weekTotal,
      billingDefaults,
    ] = await Promise.all([
      db.timeEntry.findMany({
        where,
        include,
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * 50,
        take: 50,
      }),
      db.timeEntry.count({ where }),
      db.client.findMany({
        where: scope,
        orderBy: { name: "asc" },
        include: { _count: { select: { projects: true } } },
      }),
      db.project.findMany({
        where: scope,
        include: { client: true, _count: { select: { entries: true } } },
        orderBy: { name: "asc" },
      }),
      db.timeEntry.findFirst({
        where: { ...scope, userId: ctx.userId, endedAt: null },
        include,
      }),
      db.timeEntry.groupBy({
        by: ["status"],
        where: { ...where, endedAt: { not: null } },
        _sum: { durationSeconds: true },
        _count: true,
      }),
      db.timeEntry.groupBy({
        by: ["projectId"],
        where: { ...where, endedAt: { not: null } },
        _sum: { durationSeconds: true },
        orderBy: { _sum: { durationSeconds: "desc" } },
      }),
      db.timeEntry.aggregate({
        where: {
          ...scope,
          startedAt: {
            gte: today ?? new Date(new Date().setUTCHours(0, 0, 0, 0)),
          },
          endedAt: { not: null },
        },
        _sum: { durationSeconds: true },
      }),
      db.timeEntry.aggregate({
        where: {
          ...scope,
          startedAt: { gte: week ?? new Date(Date.now() - 7 * 86400_000) },
          endedAt: { not: null },
        },
        _sum: { durationSeconds: true },
      }),
      db.businessProfile.findUnique({
        where: { workspaceId: ctx.workspaceId },
        select: { defaultHourlyRateMinor: true, currencyCode: true },
      }),
    ]);
    return NextResponse.json(
      {
        entries,
        count,
        clients,
        projects,
        running,
        groups,
        projectTotals,
        todaySeconds: todayTotal._sum.durationSeconds ?? 0,
        weekSeconds: weekTotal._sum.durationSeconds ?? 0,
        defaultHourlyRateMinor: billingDefaults?.defaultHourlyRateMinor ?? null,
        defaultCurrencyCode: billingDefaults?.currencyCode ?? "GBP",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return fail(e);
  }
}
export async function POST(req: NextRequest) {
  try {
    if (
      req.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin
    )
      return NextResponse.json(
        { error: "Invalid request origin." },
        { status: 403 },
      );
    const ctx = await getWorkspace(req.headers);
    if (!ctx)
      return NextResponse.json({ error: "Please sign in." }, { status: 401 });
    const body = await req.json();
    const scope = { workspaceId: ctx.workspaceId };
    const id = () => z.string().min(1).max(100).parse(body.id);
    async function project(projectId: string, allowArchived = false) {
      const p = await db.project.findFirst({
        where: { id: projectId, ...scope },
        include: { client: true },
      });
      if (!p) invalid("Choose a project from your workspace.");
      if (!allowArchived && (p.archived || p.client.archived))
        invalid("Choose an active project and client.");
      return p;
    }
    switch (body.action) {
      case "save-client": {
        const {
          id: clientId,
          hourlyRate,
          ...fields
        } = clientSchema.parse(body);
        // Confirm or clear the rate whenever currency is supplied, so stored
        // amounts cannot be silently relabelled in a different currency.
        if (fields.billingCurrency !== undefined && hourlyRate === undefined)
          invalid("Confirm the hourly rate when changing currency.");
        const rate =
          hourlyRate !== undefined
            ? monetaryRateSchema.parse({
                hourlyRate,
                currencyCode: fields.billingCurrency,
              })
            : null;
        const data = {
          ...fields,
          ...(rate ? { hourlyRateMinor: rate.hourlyRateMinor } : {}),
        };
        if (clientId)
          await db.client.update({ where: { id: clientId, ...scope }, data });
        else {
          const defaults =
            data.billingCurrency === undefined
              ? await db.businessProfile.findUnique({
                  where: { workspaceId: ctx.workspaceId },
                  select: { currencyCode: true },
                })
              : null;
          await db.client.create({
            data: {
              ...scope,
              ...data,
              billingCurrency:
                data.billingCurrency ?? defaults?.currencyCode ?? "GBP",
            },
          });
        }
        break;
      }
      case "save-project": {
        const {
          id: projectId,
          hourlyRate,
          currencyCode,
          color,
          ...fields
        } = projectSchema.parse(body);
        // A currency change must include a newly confirmed rate (or an explicit blank).
        if (currencyCode !== undefined && hourlyRate === undefined)
          invalid("Confirm the hourly rate when changing currency.");
        const rate =
          hourlyRate !== undefined
            ? monetaryRateSchema.parse({ hourlyRate, currencyCode })
            : {};
        const data = { ...fields, ...rate };
        const client = await db.client.findFirst({
          where: { id: data.clientId, ...scope },
        });
        if (!client) invalid("Choose a client from your workspace.");
        if (projectId) {
          const existing = await db.project.findFirst({
            where: { id: projectId, ...scope },
            include: { _count: { select: { entries: true } } },
          });
          if (!existing) invalid("Project not found.");
          if (existing.clientId !== data.clientId && existing._count.entries)
            invalid(
              "A project with time entries cannot be moved to another client.",
            );
          await db.$transaction(async (tx) => {
            // Serialize colour changes and creation within this workspace.
            await tx.$queryRaw`SELECT id FROM Workspace WHERE id = ${ctx.workspaceId} FOR UPDATE`;
            await tx.project.update({
              where: { id: projectId, ...scope },
              data: { ...data, ...(color === undefined ? {} : { color }) },
            });
          });
        } else {
          if (client.archived) invalid("Choose an active client.");
          await db.$transaction(async (tx) => {
            // Allocate on the server while holding a workspace lock so simultaneous
            // creates cannot both choose the same unused colour.
            await tx.$queryRaw`SELECT id FROM Workspace WHERE id = ${ctx.workspaceId} FOR UPDATE`;
            const projects = await tx.project.findMany({
              where: scope,
              select: { color: true },
            });
            await tx.project.create({
              data: {
                ...scope,
                currencyCode: client.billingCurrency,
                ...data,
                color: nextProjectColor(
                  projects.map((project) => project.color),
                ),
              },
            });
          });
        }
        break;
      }
      case "archive-client":
      case "archive-project": {
        const archived = z.boolean().parse(body.archived);
        const itemId = id();
        const runningWhere =
          body.action === "archive-client"
            ? { project: { clientId: itemId } }
            : { projectId: itemId };
        if (
          archived &&
          (await db.timeEntry.count({
            where: { ...scope, ...runningWhere, endedAt: null },
          }))
        )
          invalid("Stop the running timer before archiving.");
        if (body.action === "archive-client")
          await db.client.update({
            where: { id: itemId, ...scope },
            data: { archived },
          });
        else
          await db.project.update({
            where: { id: itemId, ...scope },
            data: { archived },
          });
        break;
      }
      case "start": {
        const data = entrySchema.parse(body);
        await project(data.projectId);
        await db.timeEntry.create({
          data: {
            ...scope,
            userId: ctx.userId,
            ...data,
            startedAt: new Date(),
          },
        });
        break;
      }
      case "stop": {
        // Conditional update ensures another tab cannot stop the same timer twice.
        const entry = await db.timeEntry.findFirst({
          where: { id: id(), ...scope, userId: ctx.userId, endedAt: null },
        });
        if (!entry) invalid("This timer has already been stopped.");
        const endedAt = new Date(
          Math.max(Date.now(), entry.startedAt.getTime() + 1000),
        );
        const result = await db.timeEntry.updateMany({
          where: { id: entry.id, ...scope, endedAt: null },
          data: {
            endedAt,
            durationSeconds: Math.max(
              1,
              Math.floor(
                (endedAt.getTime() - entry.startedAt.getTime()) / 1000,
              ),
            ),
          },
        });
        if (!result.count) invalid("This timer has already been stopped.");
        break;
      }
      case "manual": {
        const data = manualSchema.parse(body);
        await project(data.projectId);
        const durationSeconds = entryDuration(data.startedAt, data.endedAt);
        await db.timeEntry.create({
          data: { ...scope, userId: ctx.userId, ...data, durationSeconds },
        });
        break;
      }
      case "edit-entry": {
        const { id: entryId, ...data } = editSchema.parse(body);
        const existing = await db.timeEntry.findFirst({
          where: { id: entryId, ...scope },
        });
        if (!existing) invalid("Time entry not found.");
        if (existing.invoiceLineId)
          invalid("Remove this time from its invoice draft before editing it.");
        await project(data.projectId, data.projectId === existing.projectId);
        if (!data.endedAt && existing.endedAt)
          invalid("Use the play button to start a new timer.");
        if (!data.endedAt && new Date(data.startedAt) > new Date())
          invalid("A running timer must start in the past.");
        const durationSeconds = data.endedAt
          ? entryDuration(data.startedAt, data.endedAt)
          : null;
        await db.timeEntry.update({
          where: {
            id: entryId,
            ...scope,
            updatedAt: existing.updatedAt,
            invoiceLineId: null,
          },
          data: { ...data, durationSeconds },
        });
        break;
      }
      case "delete-entry": {
        const entry = await db.timeEntry.findFirst({
          where: { id: id(), ...scope },
          select: { id: true, invoiceLineId: true },
        });
        if (!entry)
          return NextResponse.json(
            { error: "Time entry not found." },
            { status: 404 },
          );
        if (entry.invoiceLineId)
          invalid(
            "Remove this time from its invoice draft before deleting it.",
          );
        await db.timeEntry.delete({
          where: { id: entry.id, ...scope, invoiceLineId: null },
        });
        break;
      }
      case "set-status": {
        const ids = idsSchema.parse(body.ids),
          status = statusSchema.parse(body.status);
        await db.$transaction(async (tx) => {
          const count = await tx.timeEntry.count({
            where: { ...scope, id: { in: ids } },
          });
          if (count !== new Set(ids).size)
            invalid("Select entries from your workspace.");
          const result = await tx.timeEntry.updateMany({
            where: { ...scope, id: { in: ids }, invoiceLineId: null },
            data: { status },
          });
          if (result.count !== new Set(ids).size)
            invalid(
              "Remove linked invoice draft lines before changing the billing status of those entries.",
            );
        });
        break;
      }
      default:
        invalid("Unknown action.");
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
