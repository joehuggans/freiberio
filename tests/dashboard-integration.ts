// Fictional fixtures in the existing local DDEV database, removed in finally.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { db } from "../src/lib/db";
import type { DashboardData } from "../src/lib/dashboard";

async function main() {
  if (new URL(process.env.DATABASE_URL!).hostname !== "db") {
    throw new Error(
      "Dashboard integration checks require the local DDEV database.",
    );
  }
  const id = randomUUID(),
    foreignId = randomUUID();
  const origin = process.env.BETTER_AUTH_URL!;
  const base = "http://127.0.0.1:3000";
  const password = "Dashboard-QA-only-2026!";
  const params = new URLSearchParams({
    yearStart: "2026-01-01T00:00:00.000Z",
    monthStart: "2026-02-01T00:00:00.000Z",
    monthEnd: "2026-03-01T00:00:00.000Z",
  });
  const read = (query = params.toString(), cookie = "") =>
    fetch(`${base}/api/dashboard?${query}`, {
      headers: {
        Host: new URL(origin).host,
        ...(cookie ? { Cookie: cookie } : {}),
      },
    });
  try {
    for (const userId of [id, foreignId])
      await db.user.create({
        data: {
          id: userId,
          name: "Dashboard example",
          email: `${userId}@example.test`,
          accounts: {
            create: {
              id: randomUUID(),
              accountId: userId,
              providerId: "credential",
              password: await hashPassword(password),
            },
          },
          workspace: { create: { id: userId } },
        },
      });
    const login = await fetch(`${base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Host: new URL(origin).host,
      },
      body: JSON.stringify({ email: `${id}@example.test`, password }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    assert.equal((await read()).status, 401);
    assert.equal((await read("", cookie)).status, 400);
    assert.equal(
      (
        await read(
          new URLSearchParams({
            ...Object.fromEntries(params),
            monthEnd: "2025-01-01T00:00:00.000Z",
          }).toString(),
          cookie,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await read(
          new URLSearchParams({
            ...Object.fromEntries(params),
            yearStart: "2000-01-01T00:00:00.000Z",
          }).toString(),
          cookie,
        )
      ).status,
      400,
    );
    const empty = await read(params.toString(), cookie);
    assert.equal(empty.status, 200);
    assert.equal(empty.headers.get("cache-control"), "no-store");
    const initial: DashboardData = await empty.json();
    assert.equal(initial.month.trackedSeconds, 0);
    assert.deepEqual(initial.month.earnings, []);
    assert.equal(initial.draftCount, 0);

    const client = await db.client.create({
      data: {
        workspaceId: id,
        name: "Dashboard client",
        hourlyRateMinor: 6000,
        billingCurrency: "GBP",
      },
    });
    const projects = await Promise.all([
      db.project.create({
        data: {
          workspaceId: id,
          clientId: client.id,
          name: "GBP work",
          currencyCode: "GBP",
        },
      }),
      db.project.create({
        data: {
          workspaceId: id,
          clientId: client.id,
          name: "EUR work",
          currencyCode: "EUR",
          hourlyRateMinor: 12000,
        },
      }),
      db.project.create({
        data: {
          workspaceId: id,
          clientId: client.id,
          name: "No USD rate",
          currencyCode: "USD",
        },
      }),
    ]);
    const minuteEntries = Array.from({ length: 61 }, () => ({
      id: randomUUID(),
      workspaceId: id,
      userId: id,
      projectId: projects[0].id,
      description: "Fictional minute",
      status: "UNBILLED" as const,
      startedAt: new Date("2026-02-02T10:00:00Z"),
      endedAt: new Date("2026-02-02T10:01:00Z"),
      durationSeconds: 60,
    }));
    await db.timeEntry.createMany({ data: minuteEntries });
    for (const entry of [
      {
        projectId: projects[0].id,
        seconds: 3600,
        status: "BILLED" as const,
        date: "2026-02-03",
      },
      {
        projectId: projects[0].id,
        seconds: 600,
        status: "NON_BILLABLE" as const,
        date: "2026-02-03",
      },
      {
        projectId: projects[1].id,
        seconds: 1800,
        status: "UNBILLED" as const,
        date: "2026-02-03",
      },
      {
        projectId: projects[2].id,
        seconds: 1200,
        status: "UNBILLED" as const,
        date: "2026-02-03",
      },
      {
        projectId: projects[0].id,
        seconds: 3600,
        status: "BILLED" as const,
        date: "2026-01-03",
      },
      {
        projectId: projects[0].id,
        seconds: 3600,
        status: "BILLED" as const,
        date: "2025-12-03",
      },
      {
        projectId: projects[0].id,
        seconds: 3600,
        status: "BILLED" as const,
        date: "2026-03-01",
      },
    ])
      await db.timeEntry.create({
        data: {
          workspaceId: id,
          userId: id,
          projectId: entry.projectId,
          description: "Fictional work",
          status: entry.status,
          startedAt: new Date(`${entry.date}T00:00:00Z`),
          endedAt: new Date(
            new Date(`${entry.date}T00:00:00Z`).getTime() +
              entry.seconds * 1000,
          ),
          durationSeconds: entry.seconds,
        },
      });
    await db.timeEntry.create({
      data: {
        workspaceId: id,
        userId: id,
        projectId: projects[0].id,
        description: "Running timer",
        startedAt: new Date("2026-02-04T10:00:00Z"),
      },
    });
    for (let index = 0; index < 6; index++) {
      await db.draftInvoice.create({
        data: {
          workspaceId: id,
          clientId: client.id,
          clientName: `Draft ${index}`,
          title: "",
          currencyCode: index % 2 ? "EUR" : "GBP",
          subtotalMinor: 1000,
          updatedAt: new Date(`2026-02-${10 + index}T00:00:00Z`),
          ...(index === 0
            ? {
                lines: {
                  create: {
                    position: 0,
                    description: "Reserved minute",
                    quantity: "0.016667",
                    unit: "HOUR",
                    unitRateMinor: 6000,
                    amountMinor: 100,
                    trackedSeconds: 60,
                    sourceEntries: [],
                    entries: { connect: { id: minuteEntries[0].id } },
                  },
                },
              }
            : {}),
        },
      });
    }
    const foreignClient = await db.client.create({
      data: { workspaceId: foreignId, name: "Private foreign client" },
    });
    const foreignProject = await db.project.create({
      data: {
        workspaceId: foreignId,
        clientId: foreignClient.id,
        name: "Private foreign project",
        hourlyRateMinor: 99999,
      },
    });
    await db.timeEntry.create({
      data: {
        workspaceId: foreignId,
        userId: foreignId,
        projectId: foreignProject.id,
        description: "Private foreign work",
        startedAt: new Date("2026-02-02T10:00:00Z"),
        endedAt: new Date("2026-02-02T11:00:00Z"),
        durationSeconds: 3600,
      },
    });
    await db.draftInvoice.create({
      data: {
        workspaceId: foreignId,
        clientId: foreignClient.id,
        clientName: foreignClient.name,
        title: "",
        currencyCode: "GBP",
        subtotalMinor: 99999,
      },
    });

    const response = await read(params.toString(), cookie);
    assert.equal(response.status, 200);
    const result: DashboardData = await response.json();
    assert.equal(result.month.trackedSeconds, 10860);
    assert.equal(result.month.billableSeconds, 10260);
    assert.equal(result.month.entryCount, 65);
    assert.equal(result.month.missingRateSeconds, 1200);
    assert.deepEqual(result.month.earnings, [
      { currencyCode: "EUR", amountMinor: 6000 },
      { currencyCode: "GBP", amountMinor: 12100 },
    ]);
    assert.deepEqual(result.year.earnings, [
      { currencyCode: "EUR", amountMinor: 6000 },
      { currencyCode: "GBP", amountMinor: 18100 },
    ]);
    assert.deepEqual(result.readyToInvoice, { seconds: 6600, count: 62 });
    assert.equal(result.draftCount, 6);
    assert.equal(result.drafts.length, 5);
    assert.equal(result.drafts[0].clientName, "Draft 5");
    assert.deepEqual(result.draftTotals, [
      { currencyCode: "EUR", subtotalMinor: 3000 },
      { currencyCode: "GBP", subtotalMinor: 3000 },
    ]);
    assert.ok(!JSON.stringify(result).includes("Private foreign"));
    console.log(
      "PASS dashboard authorization, complete aggregates, currency separation, missing rates, draft reservations, date boundaries and workspace isolation",
    );
  } finally {
    const scope = { workspaceId: { in: [id, foreignId] } };
    await db.timeEntry.deleteMany({ where: scope });
    await db.draftInvoice.deleteMany({ where: scope });
    await db.project.deleteMany({ where: scope });
    await db.client.deleteMany({ where: scope });
    await db.user.deleteMany({ where: { id: { in: [id, foreignId] } } });
    await db.$disconnect();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
