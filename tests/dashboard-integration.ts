// Fictional fixtures in the existing local DDEV database, removed in finally.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { db } from "../src/lib/db";
import type { DashboardData } from "../src/lib/dashboard";
import { nextTaxReminders } from "../src/lib/tax-reminders";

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
    assert.equal(initial.vatFrequency, "NOT_SET");
    assert.equal(initial.taxReminders.length, 1);
    assert.ok(!initial.taxReminders[0].id.startsWith("vat-"));

    await db.businessProfile.create({
      data: { workspaceId: foreignId, vatFrequency: "YEARLY" },
    });
    const profile = {
      legalName: "Dashboard example",
      tradingName: "",
      email: "",
      phone: "",
      addressLine1: "",
      addressLine2: "",
      postalCode: "",
      city: "",
      countryCode: "DE",
      taxNumber: "",
      vatId: "",
      vatStatus: "NOT_SET",
      accountHolder: "",
      iban: "",
      bic: "",
      currencyCode: "GBP",
      defaultHourlyRate: "",
      paymentTermsDays: 14,
    };
    const saveProfile = (data: object, authCookie = cookie) =>
      fetch(`${base}/api/business-profile`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          Host: new URL(origin).host,
          Cookie: authCookie,
        },
        body: JSON.stringify(data),
      });
    assert.equal(
      (await saveProfile({ ...profile, vatFrequency: "MONTHLY" }, "")).status,
      401,
    );
    for (const vatFrequency of [
      "MONTHLY", "QUARTERLY", "YEARLY", "NOT_SET",
    ] as const) {
      const saved = await saveProfile({
        ...profile, vatFrequency, workspaceId: foreignId,
      });
      assert.equal(saved.status, 200);
      assert.equal((await saved.json()).profile.vatFrequency, vatFrequency);
      const reread = await fetch(`${base}/api/business-profile`, {
        headers: { Host: new URL(origin).host, Cookie: cookie },
      });
      assert.equal((await reread.json()).profile.vatFrequency, vatFrequency);
      const dashboard: DashboardData = await (
        await read(params.toString(), cookie)
      ).json();
      assert.equal(dashboard.vatFrequency, vatFrequency);
      assert.equal(
        dashboard.taxReminders.length,
        vatFrequency === "NOT_SET" ? 1 : 2,
      );
      assert.equal(
        dashboard.taxReminders.filter(
          (reminder) => !reminder.id.startsWith("vat-"),
        ).length,
        1,
      );
      assert.equal(
        dashboard.taxReminders.filter(
          (reminder) => reminder.id.startsWith("vat-"),
        ).length,
        vatFrequency === "NOT_SET" ? 0 : 1,
      );
      assert.deepEqual(
        dashboard.taxReminders,
        nextTaxReminders(new Date(), vatFrequency),
      );
    }
    assert.equal(
      (await saveProfile({ ...profile, vatFrequency: "WEEKLY" })).status,
      400,
    );
    assert.equal(
      (await saveProfile({ ...profile, vatFrequency: "QUARTERLY" })).status,
      200,
    );
    // Saving an older form must not clear the frequency, and a submitted workspace ID is ignored.
    assert.equal((await saveProfile(profile)).status, 200);
    assert.equal(
      (await db.businessProfile.findUniqueOrThrow({
        where: { workspaceId: id },
      })).vatFrequency,
      "QUARTERLY",
    );
    assert.equal(
      (await db.businessProfile.findUniqueOrThrow({
        where: { workspaceId: foreignId },
      })).vatFrequency,
      "YEARLY",
    );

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
      "PASS dashboard authorization, aggregates, currency separation, missing rates, draft reservations, date boundaries, VAT frequency persistence and workspace isolation",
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
