// Isolated fictional workspaces; finally removes only the users created here.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { db } from "../src/lib/db";
import {
  linesFromEntries,
  type Candidate,
  type DraftInvoice,
} from "../src/lib/invoices";
import { rateInput } from "../src/lib/billing";

async function main() {
  const origin = process.env.BETTER_AUTH_URL!;
  const ownerId = randomUUID(),
    foreignId = randomUUID();
  const ownerIds = [ownerId, foreignId];
  const password = "Draft-invoice-tests-only-2026!";
  async function request(
    path: string,
    body?: unknown,
    cookie = "",
    requestOrigin = origin,
  ) {
    return fetch("http://127.0.0.1:3000" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Origin: requestOrigin,
        Host: new URL(origin).host,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }
  async function expect(
    path: string,
    body: unknown,
    cookie: string,
    status = 200,
  ) {
    const result = await request(path, body, cookie);
    assert.equal(result.status, status, await result.clone().text());
    return result.json();
  }
  function editPayload(invoice: DraftInvoice) {
    return {
      action: "save",
      id: invoice.id,
      version: invoice.version,
      clientId: invoice.clientId,
      currencyCode: invoice.currencyCode,
      periodFrom: invoice.periodFrom,
      periodTo: invoice.periodTo,
      notes: invoice.notes,
      lines: invoice.lines.map((line) => ({
        id: line.id,
        description: line.description,
        quantity: line.quantity,
        unit: line.unit,
        unitRate: rateInput(line.unitRateMinor, invoice.currencyCode),
        entries: line.sourceEntries.map(({ id, updatedAt }) => ({
          id,
          updatedAt,
        })),
      })),
    };
  }
  try {
    const cookies: string[] = [];
    for (const id of ownerIds) {
      await db.user.create({
        data: {
          id,
          name: "Draft invoice test",
          email: id + "@example.test",
          accounts: {
            create: {
              id: randomUUID(),
              accountId: id,
              providerId: "credential",
              password: await hashPassword(password),
            },
          },
          workspace: { create: { id } },
        },
      });
      const login = await request("/api/auth/sign-in/email", {
        email: id + "@example.test",
        password,
      });
      assert.equal(login.status, 200);
      cookies.push(
        login.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";")[0])
          .join("; "),
      );
    }
    const [cookie, foreignCookie] = cookies;
    const client = await db.client.create({
      data: {
        workspaceId: ownerId,
        name: "Example UK client",
        hourlyRateMinor: 9000,
      },
    });
    const otherClient = await db.client.create({
      data: { workspaceId: ownerId, name: "Other client" },
    });
    const foreignClient = await db.client.create({
      data: { workspaceId: foreignId, name: "PRIVATE client" },
    });
    await db.businessProfile.create({
      data: {
        workspaceId: ownerId,
        legalName: "Example freelancer",
        defaultHourlyRateMinor: 8500,
      },
    });
    const project = await db.project.create({
      data: {
        workspaceId: ownerId,
        clientId: client.id,
        name: "Website",
        hourlyRateMinor: 10000,
      },
    });
    const usdProject = await db.project.create({
      data: {
        workspaceId: ownerId,
        clientId: client.id,
        name: "USD project",
        currencyCode: "USD",
        hourlyRateMinor: 9000,
      },
    });
    async function entry(
      description: string,
      seconds: number | null,
      projectId = project.id,
      status: "UNBILLED" | "NON_BILLABLE" | "BILLED" = "UNBILLED",
    ) {
      const start = new Date("2026-12-10T10:00:00Z");
      return db.timeEntry.create({
        data: {
          workspaceId: ownerId,
          userId: ownerId,
          projectId,
          description,
          status,
          startedAt: start,
          endedAt:
            seconds == null ? null : new Date(start.getTime() + seconds * 1000),
          durationSeconds: seconds,
        },
      });
    }
    const first = await entry("Design work", 3600),
      second = await entry("Development work", 1800);
    const dollar = await entry("Foreign currency work", 3600, usdProject.id);
    const spare = await entry("Additional work", 3600);
    await entry("Non-billable work", 300, project.id, "NON_BILLABLE");
    await entry("Already billed", 300, project.id, "BILLED");
    await entry("Running timer", null);
    const query =
      "?" +
      new URLSearchParams({
        view: "entries",
        client: client.id,
        from: "2026-12-01T00:00:00Z",
        to: "2027-01-01T00:00:00Z",
      });
    const candidates = async (): Promise<Candidate[]> =>
      (await expect("/api/invoices" + query, undefined, cookie)).entries;
    const work = (await candidates()).filter((value) =>
      [first.id, second.id].includes(value.id),
    );
    assert.equal(work.length, 2);
    assert.equal((await candidates()).length, 4);
    assert.equal(work[0].hourlyRateMinor, 10000);
    const allTimeQuery = "/api/invoices?" + new URLSearchParams({ view: "entries", client: client.id });
    assert.equal((await expect(allTimeQuery, undefined, cookie)).entries.length, 4);
    assert.equal((await expect(allTimeQuery + "&from=2026-12-11T00:00:00Z&to=2026-12-12T00:00:00Z", undefined, cookie)).entries.length, 0);
    await expect(allTimeQuery + "&from=2026-12-01T00:00:00Z", undefined, cookie, 400);
    await expect(allTimeQuery + "&from=2026-12-12T00:00:00Z&to=2026-12-11T00:00:00Z", undefined, cookie, 400);
    await expect(allTimeQuery.replace(client.id, foreignClient.id), undefined, cookie, 404);
    console.log("PASS optional billable-time period filtering, invalid ranges and workspace isolation");
    const base = {
      action: "save",
      clientId: client.id,
      currencyCode: "GBP",
      notes: "Draft notes",
      lines: linesFromEntries(work, "PROJECT"),
    };
    await expect("/api/invoices", undefined, "", 401);
    await expect("/api/invoices", base, "", 401);
    assert.equal(
      (
        await request(
          "/api/invoices",
          base,
          cookie,
          "https://untrusted.invalid",
        )
      ).status,
      403,
    );
    await expect(
      "/api/invoices" + query.replace(client.id, foreignClient.id),
      undefined,
      cookie,
      404,
    );
    await expect(
      "/api/invoices" + query.replace("2026-12-01T00%3A00%3A00Z", "invalid"),
      undefined,
      cookie,
      400,
    );
    await expect(
      "/api/invoices",
      { ...base, clientId: foreignClient.id },
      cookie,
      400,
    );
    await expect(
      "/api/invoices",
      { ...base, clientId: otherClient.id },
      cookie,
      400,
    );
    await expect(
      "/api/invoices",
      { ...base, lines: [...base.lines, ...base.lines] },
      cookie,
      400,
    );
    await expect(
      "/api/invoices",
      { ...base, lines: [{ ...base.lines[0], unitRate: "" }] },
      cookie,
      400,
    );
    await expect(
      "/api/invoices",
      { ...base, lines: [{ ...base.lines[0], quantity: "0" }] },
      cookie,
      400,
    );
    await expect(
      "/api/invoices",
      {
        ...base,
        lines: [
          {
            ...base.lines[0],
            entries: base.lines[0].entries.map((value) => ({
              ...value,
              updatedAt: "2020-01-01T00:00:00.000Z",
            })),
          },
        ],
      },
      cookie,
      409,
    );
    await expect(
      "/api/invoices",
      {
        ...base,
        lines: linesFromEntries(
          (await candidates()).filter((value) => value.id === dollar.id),
          "ENTRY",
        ),
      },
      cookie,
      400,
    );
    assert.equal(
      await db.draftInvoice.count({ where: { workspaceId: ownerId } }),
      0,
    );
    assert.equal(
      (await db.timeEntry.findUniqueOrThrow({ where: { id: first.id } }))
        .invoiceLineId,
      null,
    );
    console.log(
      "PASS invoice authentication, origin, ownership, dates, currency and rollback validation",
    );

    const manual = {
      description: "Small adjustment",
      quantity: "0.5",
      unit: "ITEM",
      unitRate: "0.01",
      entries: [],
    };
    const saved: DraftInvoice = (
      await expect(
        "/api/invoices",
        {
          ...base,
          workspaceId: foreignId,
          subtotalMinor: 0,
          lines: [...base.lines, { ...manual, amountMinor: 0 }],
        },
        cookie,
      )
    ).invoice;
    assert.equal(saved.periodFrom, null);
    assert.equal(saved.periodTo, null);
    assert.equal(saved.subtotalMinor, 15001);
    assert.equal(saved.vatMinor, null);
    assert.equal(saved.totalMinor, null);
    assert.equal(saved.lines[0].unitRateMinor, 10000);
    assert.equal(saved.lines[0].trackedSeconds, 5400);
    assert.equal(saved.lines[0].sourceEntries.length, 2);
    assert.equal(saved.lines[1].amountMinor, 1);
    assert.equal(
      (await db.timeEntry.findUniqueOrThrow({ where: { id: first.id } }))
        .status,
      "UNBILLED",
    );
    assert.equal(
      (await candidates()).find((value) => value.id === first.id)?.invoiceId,
      saved.id,
    );
    const workspace = await expect("/api/workspace", undefined, cookie);
    assert.equal(
      workspace.entries.find((value: { id: string }) => value.id === first.id)
        .invoiceLine.invoiceId,
      saved.id,
    );
    await expect("/api/invoices", base, cookie, 409);
    await expect("/api/invoices?id=" + saved.id, undefined, foreignCookie, 404);
    await expect("/api/invoices", editPayload(saved), foreignCookie, 400);
    await expect(
      "/api/invoices",
      { ...editPayload(saved), clientId: foreignClient.id },
      foreignCookie,
      404,
    );
    await expect(
      "/api/invoices",
      { action: "delete", id: saved.id, version: saved.version },
      foreignCookie,
      409,
    );
    assert.equal(
      (await expect("/api/invoices", undefined, foreignCookie)).count,
      0,
    );
    await db.project.update({
      where: { id: project.id },
      data: { hourlyRateMinor: 20000 },
    });
    await db.client.update({
      where: { id: client.id },
      data: { hourlyRateMinor: 15000 },
    });
    assert.equal(
      (await expect("/api/invoices?id=" + saved.id, undefined, cookie)).invoice
        .subtotalMinor,
      15001,
    );
    await expect(
      "/api/workspace",
      {
        action: "edit-entry",
        id: first.id,
        description: "Changed",
        projectId: project.id,
        status: "UNBILLED",
        startedAt: first.startedAt.toISOString(),
        endedAt: first.endedAt!.toISOString(),
      },
      cookie,
      400,
    );
    await expect(
      "/api/workspace",
      { action: "delete-entry", id: first.id },
      cookie,
      400,
    );
    await expect(
      "/api/workspace",
      { action: "set-status", ids: [spare.id, first.id], status: "BILLED" },
      cookie,
      400,
    );
    assert.equal(
      (await db.timeEntry.findUniqueOrThrow({ where: { id: spare.id } }))
        .status,
      "UNBILLED",
    );
    console.log(
      "PASS saved amounts, rate snapshots, draft flags and protection of linked Billable time",
    );

    const update = editPayload(saved);
    update.lines[0].description = "Website work in December";
    update.lines[1].quantity = "2";
    update.lines[1].unitRate = "3.25";
    let updated: DraftInvoice = (await expect("/api/invoices", update, cookie))
      .invoice;
    assert.equal(updated.version, 2);
    assert.equal(updated.subtotalMinor, 15650);
    assert.equal(updated.lines[0].unitRateMinor, 10000);
    await expect(
      "/api/invoices",
      { ...update, notes: "Stale overwrite" },
      cookie,
      409,
    );
    await expect(
      "/api/invoices",
      { ...editPayload(updated), clientId: otherClient.id },
      cookie,
      400,
    );
    await expect(
      "/api/invoices",
      { ...editPayload(updated), currencyCode: "EUR" },
      cookie,
      400,
    );
    const vatPayload = editPayload(updated);
    const withVat = {
      ...vatPayload,
      lines: vatPayload.lines.map((line, index) => ({
        ...line,
        vatRate: index === 0 ? "0" : "19",
        vatReason: index === 0 ? "OUTSIDE_GERMANY" : "",
        vatReasonText: "",
      })),
    };
    await expect(
      "/api/invoices",
      {
        ...withVat,
        lines: withVat.lines.map((line) => ({
          ...line,
          vatRate: "0",
          vatReason: "",
        })),
      },
      cookie,
      400,
    );
    await expect(
      "/api/invoices",
      {
        ...withVat,
        lines: withVat.lines.map((line) => ({
          ...line,
          vatRate: "0",
          vatReason: "OTHER",
        })),
      },
      cookie,
      400,
    );
    updated = (await expect("/api/invoices", withVat, cookie)).invoice;
    assert.equal(updated.vatMinor, 124);
    assert.equal(updated.totalMinor, 15774);
    assert.equal(updated.lines[0].vatReasonCode, "OUTSIDE_GERMANY");
    assert.equal(
      updated.lines[0].vatReasonText,
      "This is an export outside of the EU.",
    );
    assert.equal(updated.lines[1].vatRateBasisPoints, 1900);
    // Omitted VAT fields preserve saved rates and reasons during other edits.
    updated = (
      await expect(
        "/api/invoices",
        { ...editPayload(updated), notes: "Saved VAT remains unchanged" },
        cookie,
      )
    ).invoice;
    assert.equal(updated.lines[1].vatRateBasisPoints, 1900);
    assert.equal(updated.vatMinor, 124);
    const custom = editPayload(updated);
    updated = (
      await expect(
        "/api/invoices",
        {
          ...custom,
          lines: custom.lines.map((line, index) =>
            index === 1 ? { ...line, vatRate: "16" } : line,
          ),
        },
        cookie,
      )
    ).invoice;
    assert.equal(updated.lines[1].vatRateBasisPoints, 1600);
    assert.equal(updated.vatMinor, 104);
    assert.equal(updated.totalMinor, 15754);
    console.log(
      "PASS per-line VAT, mandatory 0% reasons, preserved tax snapshots and custom rates",
    );
    const removed: DraftInvoice = (
      await expect(
        "/api/invoices",
        { ...editPayload(updated), lines: editPayload(updated).lines.slice(1) },
        cookie,
      )
    ).invoice;
    assert.equal(removed.subtotalMinor, 650);
    assert.equal(
      (await candidates()).find((value) => value.id === first.id)?.invoiceId,
      null,
    );
    await expect(
      "/api/invoices",
      { action: "delete", id: removed.id, version: 1 },
      cookie,
      409,
    );
    await expect(
      "/api/invoices",
      { action: "delete", id: removed.id, version: removed.version },
      cookie,
    );
    assert.equal(
      await db.draftInvoice.findUnique({ where: { id: removed.id } }),
      null,
    );
    console.log(
      "PASS draft editing, stale-save protection and releasing time when a line is removed",
    );

    const fresh = (await candidates()).filter((value) => value.id === first.id);
    const competing = { ...base, lines: linesFromEntries(fresh, "ENTRY") };
    const results = await Promise.all([
      request("/api/invoices", { ...competing, notes: "Draft A" }, cookie),
      request("/api/invoices", { ...competing, notes: "Draft B" }, cookie),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    const winner: DraftInvoice = (
      await results.find((result) => result.status === 200)!.json()
    ).invoice;
    assert.equal(
      await db.draftInvoice.count({ where: { workspaceId: ownerId } }),
      1,
    );
    await expect(
      "/api/invoices",
      { action: "delete", id: winner.id, version: winner.version },
      cookie,
    );
    assert.equal(
      (await db.timeEntry.findUniqueOrThrow({ where: { id: first.id } }))
        .invoiceLineId,
      null,
    );
    assert.equal(
      (await db.timeEntry.findUniqueOrThrow({ where: { id: first.id } }))
        .status,
      "UNBILLED",
    );
    await expect(
      "/api/workspace",
      { action: "set-status", ids: [first.id], status: "BILLED" },
      cookie,
    );
    console.log(
      "PASS concurrent drafts cannot reserve the same time and deleting drafts releases it",
    );
  } finally {
    await db.draftInvoice.deleteMany({
      where: { workspaceId: { in: ownerIds } },
    });
    await db.timeEntry.deleteMany({ where: { userId: { in: ownerIds } } });
    await db.project.deleteMany({ where: { workspaceId: { in: ownerIds } } });
    await db.client.deleteMany({ where: { workspaceId: { in: ownerIds } } });
    await db.user.deleteMany({ where: { id: { in: ownerIds } } });
    await db.$disconnect();
  }
}
main().catch(async (error) => {
  console.error(error);
  await db.$disconnect();
  process.exitCode = 1;
});
