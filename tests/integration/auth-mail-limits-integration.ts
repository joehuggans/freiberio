/**
 * @file Exercise concurrent reservations and rolling limits on an isolated copy of
 * the DDEV table schema. No SMTP connection is made. See docs/smtp.md.
 */

import "dotenv/config";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../../src/generated/prisma/client";
import { reserveAuthEmail } from "../../src/lib/auth-mail-limits";

async function main() {
  if (process.env.IS_DDEV_PROJECT !== "true" || new URL(process.env.DATABASE_URL!).hostname !== "db" ||
      !new URL(process.env.BETTER_AUTH_URL!).hostname.endsWith(".ddev.site")) throw new Error("Local DDEV only");
  const name = "mailqa" + randomBytes(12).toString("hex");
  // Use DDEV's bundled client for fixture administration only.
  const sql = (query: string) => execFileSync("mysql", ["--host=db", "--user=root", "--execute", query],
    { env: { ...process.env, MYSQL_PWD: "root" } });
  const client = () => new PrismaClient({
    adapter: new PrismaMariaDb({ host: "db", user: "db", password: "db", database: name, timezone: "+00:00", connectionLimit: 5 }),
  });
  const db = client();
  const peer = client();
  const env = { BETTER_AUTH_SECRET: randomBytes(32).toString("hex") };
  const first = "first@example.test";
  const send = (to: string, worker = db, settings = {}) => reserveAuthEmail(worker, to, { ...env, ...settings });
  const age = (seconds: number) => db.$executeRaw`UPDATE AuthMailAttempt
    SET attemptedAt = TIMESTAMPADD(SECOND, ${-seconds}, attemptedAt) WHERE id <> 'lock'`;
  sql("CREATE DATABASE " + name);
  let granted = false;
  try {
    sql(`CREATE TABLE ${name}.AuthMailAttempt LIKE db.AuthMailAttempt`);
    sql(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${name}.* TO 'db'@'%'`);
    granted = true;
    assert.equal(await send("a@example.test,b@example.test"), false);
    const same = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      send(i % 2 ? first.toUpperCase() : first, i % 2 ? db : peer)));
    assert.equal(same.filter(Boolean).length, 1);
    const row = await db.authMailAttempt.findFirstOrThrow({ where: { id: { not: "lock" } } });
    assert.match(row.recipientHash, /^[a-f0-9]{64}$/);
    assert.equal(await send(first), false);
    for (let i = 1; i < 5; i++) {
      await age(61);
      assert.ok(await send(first));
    }
    await age(61);
    assert.equal(await send(first), false);
    await age(3601);
    assert.ok(await send(first));

    const batch = (group: number) => Promise.all(Array.from({ length: 24 }, (_, i) =>
      send(`user${group}-${i}@example.test`, i % 2 ? db : peer)));
    assert.equal((await batch(1)).filter(Boolean).length, 19);
    await age(3601);
    assert.equal((await batch(2)).filter(Boolean).length, 20);
    await age(3601);
    assert.equal((await batch(3)).filter(Boolean).length, 5);
    assert.equal(await send("last@example.test"), false);
    await age(86401);
    assert.ok(await send(first));
    assert.equal(await db.authMailAttempt.count(), 2); // one reservation and the lock
    assert.equal(await send("other@example.test", peer, { SMTP_DAILY_LIMIT: "1" }), false);
    console.log("PASS concurrent workers, normalized recipients, cooldown, rolling limits, expiry and cleanup");
  } finally {
    await Promise.all([db.$disconnect(), peer.$disconnect()]);
    if (granted) sql(`REVOKE SELECT, INSERT, UPDATE, DELETE ON ${name}.* FROM 'db'@'%'`);
    sql("DROP DATABASE " + name);
  }
}

void main();
