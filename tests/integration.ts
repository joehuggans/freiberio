// Creates isolated temporary users and removes only its own records in finally.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { db } from "../src/lib/db";
import { effectiveRate } from "../src/lib/billing";
import { PROJECT_COLORS } from "../src/lib/project-colors";
import type { Data } from "../src/lib/types";
async function main() {
  const origin = process.env.BETTER_AUTH_URL!;
  const base = "http://127.0.0.1:3000";
  const password = "Freiberio-QA-only-2026!";
  const marker = "integration-" + randomUUID();
  const foreignId = randomUUID();
  const primaryId = randomUUID();
  const account = await db.user.create({
    data: {
      id: primaryId,
      name: "Integration review",
      email: primaryId + "@example.test",
      accounts: {
        create: {
          id: randomUUID(),
          accountId: primaryId,
          providerId: "credential",
          password: await hashPassword(password),
        },
      },
    },
  });
  async function request(
    path: string,
    body?: unknown,
    cookie = "",
    requestOrigin = origin,
  ) {
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Origin: requestOrigin,
        Host: new URL(origin).host,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return res;
  }
  async function login(email: string) {
    const res = await request("/api/auth/sign-in/email", { email, password });
    assert.equal(res.status, 200, await res.clone().text());
    return res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  }
  let clientId: string | undefined;
  try {
    const cookie = await login(account.email);
    assert.equal((await request("/api/workspace")).status, 401);
    assert.equal(
      (
        await request(
          "/api/workspace",
          { action: "save-client", name: "Blocked" },
          cookie,
          "https://untrusted.invalid",
        )
      ).status,
      403,
    );
    const closed = await request("/api/auth/sign-up/email", {
      email: "must-not-register@example.test",
      name: "Blocked",
      password,
    });
    assert.equal(closed.status, 403, await closed.text());
    console.log(
      "PASS authentication, closed registration and origin protection",
    );
    const own = await (
      await request("/api/workspace", undefined, cookie)
    ).json();
    const workspaceId = (
      await db.workspace.findUniqueOrThrow({ where: { ownerId: account.id } })
    ).id;
    await db.user.create({
      data: {
        id: foreignId,
        name: "Isolated test user",
        email: foreignId + "@example.test",
        accounts: {
          create: {
            id: randomUUID(),
            accountId: foreignId,
            providerId: "credential",
            password: await hashPassword(password),
          },
        },
        workspace: {
          create: { clients: { create: { name: "PRIVATE " + marker } } },
        },
      },
    });
    const foreignWorkspace = await db.workspace.findUniqueOrThrow({
      where: { ownerId: foreignId },
      include: { clients: true },
    });
    const foreignProject = await db.project.create({
      data: {
        workspaceId: foreignWorkspace.id,
        clientId: foreignWorkspace.clients[0].id,
        name: "PRIVATE project",
      },
    });
    const foreignEntry = await db.timeEntry.create({
      data: {
        workspaceId: foreignWorkspace.id,
        userId: foreignId,
        projectId: foreignProject.id,
        description: "PRIVATE work",
        status: "UNBILLED",
        startedAt: new Date("2026-12-10T09:00:00Z"),
        endedAt: new Date("2026-12-10T10:00:00Z"),
        durationSeconds: 3600,
      },
    });
    const foreignCookie = await login(foreignId + "@example.test");
    const other = await (
      await request("/api/workspace", undefined, foreignCookie)
    ).json();
    assert.equal(other.entries.length, 1);
    assert.equal(other.entries[0].id, foreignEntry.id);
    assert.equal(other.clients.length, 1);
    assert.ok(!JSON.stringify(own).includes(foreignId));
    assert.equal(
      (
        await (
          await request(
            "/api/workspace?project=" + foreignProject.id,
            undefined,
            cookie,
          )
        ).json()
      ).count,
      0,
    );
    assert.equal(
      (
        await request(
          "/api/workspace",
          { action: "delete-entry", id: foreignEntry.id },
          cookie,
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await request(
          "/api/workspace",
          { action: "set-status", ids: [foreignEntry.id], status: "BILLED" },
          cookie,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await request(
          "/api/workspace",
          {
            action: "start",
            projectId: foreignProject.id,
            description: "No access",
            status: "UNBILLED",
          },
          cookie,
        )
      ).status,
      400,
    );
    assert.equal(
      (await db.timeEntry.findUniqueOrThrow({ where: { id: foreignEntry.id } }))
        .status,
      "UNBILLED",
    );
    console.log("PASS cross-workspace read/write isolation");
    const profileBody = {
      legalName: "Example Freelancer",
      tradingName: "Example Design",
      email: "billing@example.test",
      phone: "",
      addressLine1: "Example street 1",
      addressLine2: "",
      postalCode: "10115",
      city: "Berlin",
      // Business country is assigned by the server, not a form selector.
      taxNumber: "",
      vatId: "",
      vatStatus: "NOT_SET",
      accountHolder: "Example Freelancer",
      iban: "",
      bic: "",
      currencyCode: "GBP",
      defaultHourlyRate: "85.25",
      paymentTermsDays: 14,
    };
    assert.equal((await request("/api/business-profile")).status, 401);
    assert.equal(
      (await request("/api/business-profile", profileBody)).status,
      401,
    );
    assert.equal(
      (
        await request(
          "/api/business-profile",
          profileBody,
          cookie,
          "https://untrusted.invalid",
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request(
          "/api/business-profile",
          { ...profileBody, workspaceId: foreignWorkspace.id },
          cookie,
        )
      ).status,
      200,
    );
    const ownProfile = await (
      await request(
        "/api/business-profile?workspaceId=" + foreignWorkspace.id,
        undefined,
        cookie,
      )
    ).json();
    assert.equal(ownProfile.profile.workspaceId, workspaceId);
    assert.equal(ownProfile.profile.defaultHourlyRateMinor, 8525);
    assert.equal(ownProfile.profile.countryCode, "DE");
    assert.equal(
      (
        await request(
          "/api/business-profile",
          { ...profileBody, countryCode: "GB" },
          cookie,
        )
      ).status,
      400,
    );
    const foreignProfile = await (
      await request(
        "/api/business-profile?workspaceId=" + workspaceId,
        undefined,
        foreignCookie,
      )
    ).json();
    assert.equal(foreignProfile.profile, null);
    assert.equal(
      (
        await request(
          "/api/business-profile",
          { ...profileBody, defaultHourlyRate: "1.234" },
          cookie,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await request(
          "/api/business-profile",
          { ...profileBody, defaultHourlyRate: "0" },
          cookie,
        )
      ).status,
      200,
    );
    assert.equal(
      (await (await request("/api/business-profile", undefined, cookie)).json())
        .profile.defaultHourlyRateMinor,
      0,
    );
    assert.equal(
      (await request("/api/business-profile", profileBody, cookie)).status,
      200,
    );
    const workspaceWithDefaults = await (
      await request("/api/workspace", undefined, cookie)
    ).json();
    assert.equal(workspaceWithDefaults.defaultCurrencyCode, "GBP");
    assert.equal(workspaceWithDefaults.defaultHourlyRateMinor, 8525);
    assert.ok(
      !JSON.stringify(workspaceWithDefaults).includes("Example street 1"),
    );
    console.log(
      "PASS business profile persistence, authentication, origin and ownership isolation",
    );
    async function post(body: unknown, expected = 200) {
      const r = await request("/api/workspace", body, cookie);
      assert.equal(r.status, expected, await r.clone().text());
      return r;
    }
    await post({
      action: "save-client",
      name: marker,
      notes: "n".repeat(2000),
    });
    const client = await db.client.findUniqueOrThrow({
      where: { workspaceId_name: { workspaceId, name: marker } },
    });
    clientId = client.id;
    assert.equal(client.notes.length, 2000);
    const clientUpdate = {
      action: "save-client",
      id: client.id,
      name: marker,
      email: "billing@example.test",
      notes: "n".repeat(2000),
    };
    await post({
      ...clientUpdate,
      billingName: "Example Studio Ltd",
      addressLine1: "10 Example Road",
      addressLine2: "Suite 2",
      postalCode: "SW1A 1AA",
      city: "London",
      countryCode: "GB",
      billingCurrency: "GBP",
      hourlyRate: "95.50",
      vatId: "",
    });
    await post(clientUpdate);
    const savedClient = await db.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    assert.equal(savedClient.billingName, "Example Studio Ltd");
    assert.equal(savedClient.countryCode, "GB");
    assert.equal(savedClient.billingCurrency, "GBP");
    assert.equal(savedClient.hourlyRateMinor, 9550);
    await post({ ...clientUpdate, billingCurrency: "EUR" }, 400);
    await post(
      { ...clientUpdate, billingCurrency: "GBP", hourlyRate: "-1" },
      400,
    );
    await post(
      { ...clientUpdate, billingCurrency: "JPY", hourlyRate: "1.5" },
      400,
    );
    await post({ ...clientUpdate, hourlyRate: "100" }, 400);
    assert.equal(
      (await db.client.findUniqueOrThrow({ where: { id: client.id } }))
        .hourlyRateMinor,
      9550,
    );
    assert.equal(
      (
        await request(
          "/api/workspace",
          {
            ...clientUpdate,
            billingName: "Tampered",
            billingCurrency: "GBP",
            hourlyRate: "0",
          },
          foreignCookie,
        )
      ).status,
      404,
    );
    await post({
      action: "save-project",
      name: "Test project",
      clientId: client.id,
      billable: true,
    });
    const project = await db.project.findUniqueOrThrow({
      where: { clientId_name: { clientId: client.id, name: "Test project" } },
    });
    assert.equal(project.currencyCode, "GBP");
    assert.equal(project.hourlyRateMinor, null);
    assert.equal(project.color, PROJECT_COLORS[0].value);
    const colorUpdate = {
      action: "save-project",
      id: project.id,
      name: project.name,
      clientId: client.id,
      billable: true,
    };
    await post({ ...colorUpdate, color: "#xyzxyz" }, 400);
    await post({ ...colorUpdate, color: "red" }, 400);
    await post({ ...colorUpdate, color: "#12ABCD" });
    await post(colorUpdate);
    assert.equal(
      (await db.project.findUniqueOrThrow({ where: { id: project.id } })).color,
      "#12abcd",
    );
    const lastPreset = PROJECT_COLORS[PROJECT_COLORS.length - 1].value;
    await post({ ...colorUpdate, color: lastPreset.toUpperCase() });
    await post(colorUpdate);
    assert.equal(
      (await db.project.findUniqueOrThrow({ where: { id: project.id } })).color,
      lastPreset,
    );
    assert.equal(
      (await request(
        "/api/workspace",
        { ...colorUpdate, color: PROJECT_COLORS[1].value },
        foreignCookie,
      )).status,
      400,
    );
    await post({ ...colorUpdate, color: PROJECT_COLORS[0].value });
    await post({ action: "archive-project", id: project.id, archived: true });
    // Concurrent creates must allocate different unused colours. Supplying an
    // allowed colour on create cannot override automatic allocation.
    for (let offset = 0; offset < PROJECT_COLORS.length - 1; offset += 4) {
      await Promise.all(
        Array.from({ length: Math.min(4, PROJECT_COLORS.length - 1 - offset) }, (_, index) => post({
          action: "save-project",
          name: `Palette ${offset + index}`,
          clientId: client.id,
          billable: true,
          color: PROJECT_COLORS[0].value,
        })),
      );
    }
    const paletteProjects = await db.project.findMany({ where: { workspaceId } });
    assert.equal(paletteProjects.length, 12);
    assert.deepEqual(
      new Set(paletteProjects.map((p) => p.color)),
      new Set(PROJECT_COLORS.map((c) => c.value)),
    );
    for (let index = 0; index < 2; index++) {
      const name = `Palette overflow ${index}`;
      await post({
        action: "save-project", name, clientId: client.id, billable: true,
      });
      const overflow = await db.project.findUniqueOrThrow({
        where: { clientId_name: { clientId: client.id, name } },
      });
      assert.equal(overflow.color, PROJECT_COLORS[index].value);
    }
    await db.project.deleteMany({ where: { workspaceId, id: { not: project.id } } });
    await post({ action: "archive-project", id: project.id, archived: false });
    console.log(
      "PASS project palette validation, editing, concurrent allocation, workspace isolation, archived colours and exhaustion",
    );
    async function inheritedProjectRate() {
      const data: Data = await (
        await request("/api/workspace", undefined, cookie)
      ).json();
      const p = data.projects.find((item) => item.id === project.id)!;
      return effectiveRate(p.currencyCode, {
        project: p.hourlyRateMinor,
        client: {
          amount: p.client.hourlyRateMinor,
          currency: p.client.billingCurrency,
        },
        business: {
          amount: data.defaultHourlyRateMinor,
          currency: data.defaultCurrencyCode,
        },
      });
    }
    assert.deepEqual(await inheritedProjectRate(), {
      amount: 9550,
      source: "client",
    });
    const projectUpdate = {
      action: "save-project",
      id: project.id,
      name: project.name,
      clientId: client.id,
      color: project.color,
      billable: true,
    };
    await post({ ...projectUpdate, currencyCode: "GBP", hourlyRate: "92.50" });
    assert.equal(
      (await db.project.findUniqueOrThrow({ where: { id: project.id } }))
        .hourlyRateMinor,
      9250,
    );
    assert.deepEqual(await inheritedProjectRate(), {
      amount: 9250,
      source: "project",
    });
    await post({ ...projectUpdate, currencyCode: "EUR" }, 400);
    await post(
      { ...projectUpdate, currencyCode: "JPY", hourlyRate: "1.5" },
      400,
    );
    await post({ ...projectUpdate, currencyCode: "GBP", hourlyRate: "0" });
    assert.equal(
      (await db.project.findUniqueOrThrow({ where: { id: project.id } }))
        .hourlyRateMinor,
      0,
    );
    assert.deepEqual(await inheritedProjectRate(), {
      amount: 0,
      source: "project",
    });
    await post({ ...projectUpdate, currencyCode: "GBP", hourlyRate: "" });
    assert.equal(
      (await db.project.findUniqueOrThrow({ where: { id: project.id } }))
        .hourlyRateMinor,
      null,
    );
    assert.deepEqual(await inheritedProjectRate(), {
      amount: 9550,
      source: "client",
    });
    await post({ ...clientUpdate, billingCurrency: "GBP", hourlyRate: "0" });
    assert.deepEqual(await inheritedProjectRate(), {
      amount: 0,
      source: "client",
    });
    await post({ ...clientUpdate, billingCurrency: "GBP", hourlyRate: "" });
    assert.deepEqual(await inheritedProjectRate(), {
      amount: 8525,
      source: "business",
    });
    await post({ ...clientUpdate, billingCurrency: "EUR", hourlyRate: "100" });
    assert.deepEqual(await inheritedProjectRate(), {
      amount: 8525,
      source: "business",
    });
    assert.equal(
      (await db.project.findUniqueOrThrow({ where: { id: project.id } }))
        .currencyCode,
      "GBP",
    );
    console.log(
      "PASS project → client → business rate inheritance, zero rates, currency protection and client billing persistence",
    );
    const entry = {
      projectId: project.id,
      description: "x".repeat(1998) + "🧶",
      status: "UNBILLED",
    };
    await post({ ...entry, action: "start", description: " " }, 400);
    const starts = await Promise.all([
      request(
        "/api/workspace",
        { ...entry, action: "start", status: "BILLED" },
        cookie,
      ),
      request(
        "/api/workspace",
        { ...entry, action: "start", status: "BILLED" },
        cookie,
      ),
    ]);
    assert.deepEqual(starts.map((r) => r.status).sort(), [200, 409]);
    const running = await db.timeEntry.findFirstOrThrow({
      where: { projectId: project.id, endedAt: null },
    });
    const activeTracker = await (
      await request("/api/workspace?completed=true", undefined, cookie)
    ).json();
    assert.equal(activeTracker.running.id, running.id);
    assert.equal(activeTracker.running.status, "BILLED");
    assert.equal(activeTracker.entries.length, 0);
    assert.equal(activeTracker.count, 0);
    const activeReport = await (
      await request("/api/workspace", undefined, cookie)
    ).json();
    assert.equal(activeReport.entries[0].id, running.id);
    for (const status of ["NON_BILLABLE", "UNBILLED", "BILLED"]) {
      await post({ action: "set-status", ids: [running.id], status });
      const current = await db.timeEntry.findUniqueOrThrow({
        where: { id: running.id },
      });
      assert.equal(current.status, status);
      assert.equal(current.endedAt, null);
      assert.equal(current.durationSeconds, null);
      assert.equal(current.startedAt.getTime(), running.startedAt.getTime());
    }
    await post({
      ...entry,
      action: "edit-entry",
      id: running.id,
      status: "BILLED",
      startedAt: running.startedAt.toISOString(),
      endedAt: null,
    });
    await post(
      { action: "archive-project", id: project.id, archived: true },
      400,
    );
    await post({ action: "stop", id: running.id });
    await post({ action: "stop", id: running.id }, 400);
    const stoppedTracker = await (
      await request("/api/workspace?completed=true", undefined, cookie)
    ).json();
    assert.equal(stoppedTracker.running, null);
    assert.equal(stoppedTracker.count, 1);
    assert.equal(stoppedTracker.entries.length, 1);
    assert.equal(stoppedTracker.entries[0].id, running.id);
    assert.equal(stoppedTracker.entries[0].status, "BILLED");
    assert.ok(stoppedTracker.entries[0].endedAt);
    console.log("PASS tracker lists and counts timers only after stopping");
    console.log("PASS timer concurrency and idempotent stop protection");
    console.log(
      "PASS all three timer billing statuses and preservation after stop",
    );
    await post(
      {
        ...entry,
        action: "manual",
        startedAt: "2026-12-10T11:00:00Z",
        endedAt: "2026-12-10T10:00:00Z",
      },
      400,
    );
    await post({
      ...entry,
      action: "manual",
      startedAt: "2026-12-10T23:30:00Z",
      endedAt: "2026-12-11T00:15:00Z",
      status: "BILLED",
    });
    const manual = await db.timeEntry.findFirstOrThrow({
      where: {
        projectId: project.id,
        startedAt: new Date("2026-12-10T23:30:00Z"),
      },
    });
    assert.equal(manual.durationSeconds, 2700);
    assert.equal(manual.description, entry.description);
    assert.equal(manual.status, "BILLED");
    const invalidInterval = {
      workspaceId,
      userId: primaryId,
      projectId: project.id,
      description: "Constraint check",
      startedAt: new Date("2026-12-10T09:00:00Z"),
    };
    await assert.rejects(
      db.timeEntry.create({ data: { ...invalidInterval, durationSeconds: 1 } }),
    );
    await assert.rejects(
      db.timeEntry.create({
        data: {
          ...invalidInterval,
          endedAt: new Date("2026-12-10T08:00:00Z"),
          durationSeconds: 1,
        },
      }),
    );
    console.log(
      "PASS long Unicode descriptions/notes and database interval constraints",
    );
    await post({
      ...entry,
      action: "edit-entry",
      id: manual.id,
      description: "=SUM(1,2)",
      status: "BILLED",
      startedAt: "2026-12-10T23:30:00Z",
      endedAt: "2026-12-11T00:30:00Z",
    });
    await post({ action: "set-status", ids: [manual.id], status: "UNBILLED" });
    const filter = `project=${project.id}&client=${client.id}&from=2026-12-10T00:00:00.000Z&to=2026-12-11T00:00:00.000Z&status=UNBILLED&q=sum`;
    const report = await (
      await request("/api/workspace?" + filter, undefined, cookie)
    ).json();
    assert.equal(report.count, 1);
    assert.equal(report.groups[0]._sum.durationSeconds, 3600);
    const csv = await (
      await request(
        "/api/workspace?" + filter + "&export=csv",
        undefined,
        cookie,
      )
    ).text();
    assert.ok(csv.includes('"\'=SUM(1,2)"'));
    assert.ok(csv.includes("2026-12-10T23:30:00.000Z"));
    assert.ok(!csv.includes("PRIVATE"));
    await post({ action: "archive-project", id: project.id, archived: true });
    await post({ ...entry, action: "start" }, 400);
    await post({ action: "archive-project", id: project.id, archived: false });
    await post({ action: "delete-entry", id: manual.id });
    assert.equal(
      await db.timeEntry.findUnique({ where: { id: manual.id } }),
      null,
    );
    console.log(
      "PASS manual time, editing, date/client/project/search/billing filters, CSV, archiving and deletion",
    );
    const out = await request("/api/auth/sign-out", {}, foreignCookie);
    assert.equal(out.status, 200);
    assert.equal(
      (await request("/api/workspace", undefined, foreignCookie)).status,
      401,
    );
    console.log("PASS session revocation after sign-out");
  } finally {
    if (clientId) {
      await db.timeEntry.deleteMany({ where: { project: { clientId } } });
      await db.project.deleteMany({ where: { clientId } });
      await db.client.delete({ where: { id: clientId } });
    }
    await db.timeEntry.deleteMany({ where: { userId: foreignId } });
    await db.project.deleteMany({
      where: { workspace: { ownerId: foreignId } },
    });
    await db.client.deleteMany({
      where: { workspace: { ownerId: foreignId } },
    });
    await db.user.deleteMany({ where: { id: foreignId } });
    await db.user.deleteMany({ where: { id: primaryId } });
    await db.$disconnect();
  }
}
main().catch(async (error) => {
  console.error(error);
  await db.$disconnect();
  process.exitCode = 1;
});
