/**
 * @file DDEV-side setup and cleanup for tests/browser/passkeys-browser.ts. Scope
 * every operation to the run’s two fictional accounts. Keep generated sessions inside
 * the test process.
 */

import "dotenv/config";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { db } from "../../src/lib/db";
import { encryptWorkspace, generateRecoveryKey, importRecoveryKey } from "../../src/lib/vault/crypto";
import { exampleBackup } from "./workspace-backup";
import { createFictionalSession } from "./auth-session";

/**
 * Dispatch fixture operations only after checking the environment and run ID. The two
 * accounts make it possible to assert ownership separately from session validity.
 */
async function main() {
  const [operation, run] = process.argv.slice(2);
  if (!/^[a-f0-9-]{36}$/.test(run ?? "") || process.env.IS_DDEV_PROJECT !== "true" ||
      new URL(process.env.DATABASE_URL!).hostname !== "db" ||
      !new URL(process.env.BETTER_AUTH_URL!).hostname.endsWith(".ddev.site"))
    throw new Error("Local fictional fixtures only");
  const ids = [`passkey-qa-${run}`, `passkey-foreign-${run}`];
  if (operation === "create") {
    for (const [index, id] of ids.entries()) {
      await db.user.create({ data: {
        id, email: `${id}@example.test`, name: "Fictional passkey test", emailVerified: index === 1,
        workspace: { create: { id } },
      } });
      const envelope = await encryptWorkspace(await importRecoveryKey(generateRecoveryKey()), exampleBackup(), {
        workspaceId: id, keyId: crypto.randomUUID(), revision: 1,
      });
      await db.encryptedWorkspace.create({data: { workspaceId: id, keyId: envelope.keyId, revision: 1, payload: JSON.stringify(envelope) }});
    }
  } else if (operation === "session-primary" || operation === "session-foreign") {
    // Consumed only in memory by the browser runner, never emitted to test logs.
    console.log(await createFictionalSession(ids[operation === "session-primary" ? 0 : 1]));
  } else if (operation === "add-password-canary") {
    await db.account.create({data: {id: ids[0], accountId: ids[0], userId: ids[0], providerId: "credential",
      password: await hashPassword("Fictional-passkey-test-only-2026!")}});
  } else if (operation === "remove-password-canary") {
    await db.account.deleteMany({where: {id: ids[0], userId: ids[0], providerId: "credential"}});
  } else if (operation === "inspect") {
    const result = [];
    for (const id of ids) {
      const user = await db.user.findUniqueOrThrow({where: {id}, select: {emailVerified: true}});
      const vault = await db.encryptedWorkspace.findUniqueOrThrow({where: {workspaceId: id}});
      result.push({ verified: user.emailVerified,
        resetTokens: await db.verification.count({where: {value: id}}),
        plainResetTokens: await db.verification.count({where: {value: id, identifier: {startsWith: "reset-password:"}}}),
        passwordCount: await db.account.count({where: {userId: id, providerId: "credential", password: {not: null}}}),
        passkeys: await db.passkey.findMany({where: {userId: id}, select: {id: true, name: true}}),
        sessions: await db.session.count({where: {userId: id}}),
        digest: createHash("sha256").update(vault.payload).digest("hex"),
      });
    }
    console.log(JSON.stringify(result));
  } else if (operation === "expire-links") {
    await db.verification.updateMany({where: {identifier: {startsWith: "magic-link:"}, value: {contains: ids[0]}}, data: {expiresAt: new Date(Date.now() - 1000)}});
  } else if (operation === "expire-password-resets") {
    await db.verification.updateMany({where: {value: ids[0]}, data: {expiresAt: new Date(Date.now() - 1000)}});
  } else if (operation === "age-sessions") {
    await db.session.updateMany({where: {userId: ids[0]}, data: {createdAt: new Date(Date.now() - 700_000)}});
  } else if (operation === "cleanup") {
    const challenges: string[] = JSON.parse(readFileSync(0, "utf8") || "[]");
    if (!Array.isArray(challenges) || challenges.some(id => !/^[A-Za-z0-9_-]{20,100}$/.test(id)))
      throw new Error("Invalid challenge identifiers");
    await db.user.deleteMany({where: {id: {in: ids}, email: {endsWith: "@example.test"}}});
    await db.verification.deleteMany({where: {OR: [{value: {contains: run}}, ...(challenges.length ? [{identifier: {in: challenges}}] : [])]}});
  } else throw new Error("Unknown fixture operation");
}

main().catch(() => { console.error("Passkey fixture operation failed."); process.exitCode = 1; }).finally(() => db.$disconnect());
