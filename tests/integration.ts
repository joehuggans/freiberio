// Creates isolated temporary users and removes only its own records in finally.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { db } from "../src/lib/db";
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
    await post({
      action: "save-project",
      name: "Test project",
      clientId: client.id,
      color: "#b7ec73",
      billable: true,
    });
    const project = await db.project.findUniqueOrThrow({
      where: { clientId_name: { clientId: client.id, name: "Test project" } },
    });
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
    console.log("PASS all three timer billing statuses and preservation after stop");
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
