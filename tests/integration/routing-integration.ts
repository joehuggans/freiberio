/**
 * @file Verify sign-in destinations and the locked response on direct workspace
 * requests, including checks that the fictional workspace’s business details stay out
 * of server HTML.
 */

import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createFictionalSession } from "../fixtures/auth-session";
import { db } from "../../src/lib/db";
import {
  encryptWorkspace,
  importRecoveryKey,
  generateRecoveryKey,
} from "../../src/lib/vault/crypto";
import { exampleBackup } from "../fixtures/workspace-backup";

async function main() {
  if (
    new URL(process.env.DATABASE_URL!).hostname !== "db" ||
    !new URL(process.env.BETTER_AUTH_URL!).hostname.endsWith(".ddev.site")
  )
    throw new Error("Local DDEV only");
  const id = randomUUID(),
    foreignId = randomUUID();
  const origin = process.env.BETTER_AUTH_URL!;
  const base = "http://127.0.0.1:3000";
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
          workspace: { create: { id: userId } },
        },
      });
    const cookie = await createFictionalSession(id);
    const draftId = randomUUID(),
      foreignDraftId = randomUUID();
    for (const [workspaceId, invoiceId] of [
      [id, draftId],
      [foreignId, foreignDraftId],
    ]) {
      const backup = exampleBackup();
      backup.clients[0].name = "Private routing client";
      backup.invoices[0].id = invoiceId;
      const envelope = await encryptWorkspace(
        await importRecoveryKey(generateRecoveryKey()),
        backup,
        { workspaceId, keyId: randomUUID(), revision: 1 },
      );
      await db.encryptedWorkspace.create({
        data: {
          workspaceId,
          keyId: envelope.keyId,
          revision: 1,
          payload: JSON.stringify(envelope),
        },
      });
    }
    const before = await db.encryptedWorkspace.findUniqueOrThrow({
      where: { workspaceId: id },
    });
    const pages = [
      "/",
      "/tracker",
      "/reports",
      "/clients",
      "/projects",
      "/business-profile",
      "/business-profile/billing",
      "/business-profile/tax",
      "/business-profile/payment",
      "/backups",
      "/bank",
      "/taxes",
      "/expenses",
      "/invoices",
      "/invoices/new",
      `/invoices/${draftId}`,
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
      assert.match(html, /Loading workspace…/, path);
      assert.doesNotMatch(
        html,
        /Set up workspace encryption|Unlock your workspace|Generate recovery key/,
        path,
      );
      assert.ok(!html.includes("Private routing client"), path);
      assert.ok(!html.includes('href="#invoices"'), path);
    }
    const home = await read("/", cookie);
    assert.equal((await read("/business-profile/other", cookie)).status, 404);
    assert.equal(
      (await read("/signin?next=%2Fbusiness-profile%2Ftax", cookie)).headers.get("location"),
      "/business-profile/tax",
    );
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Loading workspace…/);
    assert.equal((await read("/signin", cookie)).headers.get("location"), "/");
    assert.equal(
      (
        await read(
          `/signin?next=${encodeURIComponent(`/invoices/${draftId}`)}`,
          cookie,
        )
      ).headers.get("location"),
      `/invoices/${draftId}`,
    );
    assert.equal(
      (
        await read("/signin?next=https%3A%2F%2Fevil.example", cookie)
      ).headers.get("location"),
      "/",
    );
    for (const path of [
      `/invoices/${foreignDraftId}`,
      "/invoices/missing-draft",
      "/missing-workspace-page",
    ]) {
      const response = await read(path, cookie);
      assert.equal(
        response.status,
        path === "/missing-workspace-page" ? 404 : 200,
        path,
      );
      assert.ok(!(await response.text()).includes("Private routing client"));
    }
    assert.equal(
      (await db.encryptedWorkspace.findUniqueOrThrow({
        where: { workspaceId: id },
      })).payload,
      before.payload,
    );
    console.log(
      "PASS mandatory encryption gate on direct routes, sign-in return URLs, unknown-route 404 and no plaintext server rendering",
    );
  } finally {
    await db.user.deleteMany({ where: { id: { in: [id, foreignId] } } });
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
