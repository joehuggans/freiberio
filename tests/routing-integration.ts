// Isolated fictional workspace; no real user data is read or changed.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { db } from "../src/lib/db";

async function main() {
  const id = randomUUID(),
    foreignId = randomUUID();
  const origin = process.env.BETTER_AUTH_URL!;
  const base = "http://127.0.0.1:3000";
  const password = "Routing-QA-only-2026!";
  const read = (path: string, cookie = "") =>
    fetch(base + path, {
      redirect: "manual",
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
          name: "Routing example",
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
    const login = await fetch(base + "/api/auth/sign-in/email", {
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
    const client = await db.client.create({
      data: { workspaceId: id, name: "Routing client" },
    });
    const foreignClient = await db.client.create({
      data: { workspaceId: foreignId, name: "Private client" },
    });
    const draft = await db.draftInvoice.create({
      data: {
        workspaceId: id,
        clientId: client.id,
        clientName: client.name,
        title: client.name,
        currencyCode: "GBP",
      },
    });
    const foreignDraft = await db.draftInvoice.create({
      data: {
        workspaceId: foreignId,
        clientId: foreignClient.id,
        clientName: foreignClient.name,
        title: "Private draft",
        currencyCode: "EUR",
      },
    });
    const pages = [
      "/",
      "/tracker",
      "/reports",
      "/clients",
      "/projects",
      "/business-profile",
      "/invoices",
      "/invoices/new",
      `/invoices/${draft.id}`,
    ];
    for (const path of pages) {
      const anonymous = await read(path);
      assert.equal(anonymous.status, 307, path);
      const redirect = new URL(anonymous.headers.get("location")!, origin);
      assert.equal(redirect.pathname, "/signin");
      assert.equal(redirect.searchParams.get("next"), path);
      const response = await read(path, cookie);
      assert.equal(
        response.status,
        200,
        path + " " + (await response.clone().text()),
      );
      const html = await response.text();
      assert.ok(html.includes('href="/invoices"'), path);
      assert.ok(!html.includes('href="#invoices"'), path);
    }
    const home = await read("/", cookie);
    assert.equal(home.status, 200);
    assert.ok((await home.text()).includes("Welcome back, "));
    assert.equal((await read("/signin", cookie)).headers.get("location"), "/");
    assert.equal(
      (
        await read(
          `/signin?next=${encodeURIComponent(`/invoices/${draft.id}`)}`,
          cookie,
        )
      ).headers.get("location"),
      `/invoices/${draft.id}`,
    );
    assert.equal(
      (
        await read("/signin?next=https%3A%2F%2Fevil.example", cookie)
      ).headers.get("location"),
      "/",
    );
    for (const path of [
      `/invoices/${foreignDraft.id}`,
      "/invoices/missing-draft",
      "/missing-workspace-page",
    ]) {
      const response = await read(path, cookie);
      assert.equal(response.status, 404, path);
      assert.ok(!(await response.text()).includes("Private client"));
    }
    assert.equal(
      await db.draftInvoice.count({ where: { workspaceId: id } }),
      1,
    );
    console.log(
      "PASS direct workspace routes, invoice links, sign-in return URLs, 404s and workspace isolation",
    );
  } finally {
    await db.draftInvoice.deleteMany({
      where: { workspaceId: { in: [id, foreignId] } },
    });
    await db.client.deleteMany({
      where: { workspaceId: { in: [id, foreignId] } },
    });
    await db.user.deleteMany({ where: { id: { in: [id, foreignId] } } });
    await db.$disconnect();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
