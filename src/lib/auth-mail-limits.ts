/**
 * @file Database-backed delivery limits for account email. Separate requests and
 * server processes share the same counters. See docs/smtp.md and auth-mail.ts.
 */

import { createHmac } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";

type Settings = Record<string, string | undefined>;

const hour = 3_600_000;
const day = 24 * hour;
const positiveInt = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().positive());
const limits = z.object({
  SMTP_RECIPIENT_COOLDOWN_SECONDS: positiveInt.pipe(z.number().max(day / 1000)).default(60),
  SMTP_RECIPIENT_HOURLY_LIMIT: positiveInt.default(5),
  SMTP_HOURLY_LIMIT: positiveInt.default(20),
  SMTP_DAILY_LIMIT: positiveInt.default(50),
  BETTER_AUTH_SECRET: z.string().min(32),
});

/**
 * Check the production limits and secret without sending mail or reserving a slot.
 */
export function validMailLimits(env: Settings) {
  return limits.safeParse(env).success;
}

/**
 * Reserve before SMTP and count even timeouts. A relay may have accepted the message
 * before the connection failed. Never hold a DB lock during network I/O.
 * @returns False on invalid input or exhausted quota. A true result has already
 * consumed one attempt.
 */
export async function reserveAuthEmail(db: PrismaClient, to: string, env: Settings) {
  const parsed = limits.safeParse(env);
  if (!parsed.success || !z.email().safeParse(to).success) return false;
  const config = parsed.data;
  // The keyed digest lets the limiter group attempts without storing a second copy of
  // the mailbox address.
  const recipientHash = createHmac("sha256", config.BETTER_AUTH_SECRET)
    .update("freiberio:auth-mail:v1\0").update(to.toLowerCase()).digest("hex");

  return db.$transaction(async tx => {
    // MySQL takes an exclusive row lock on both insert and duplicate update.
    // This also initializes the lock safely on the first concurrent requests.
    await tx.$executeRaw`INSERT INTO AuthMailAttempt (id, recipientHash, attemptedAt)
      VALUES ('lock', '', UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE attemptedAt = UTC_TIMESTAMP(3)`;
    const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT UTC_TIMESTAMP(3) AS now`;
    const since = (ms: number) => new Date(now.getTime() - ms);
    await tx.authMailAttempt.deleteMany({ where: { id: { not: "lock" }, attemptedAt: { lte: since(day) } } });

    const attempts = await tx.authMailAttempt.findMany({
      where: { id: { not: "lock" } }, select: { recipientHash: true, attemptedAt: true },
    });
    const lastHour = since(hour);
    const cooldown = since(config.SMTP_RECIPIENT_COOLDOWN_SECONDS * 1000);
    const recent = attempts.filter(a => a.attemptedAt > lastHour);
    if (attempts.length >= config.SMTP_DAILY_LIMIT ||
        recent.length >= config.SMTP_HOURLY_LIMIT ||
        recent.filter(a => a.recipientHash === recipientHash).length >= config.SMTP_RECIPIENT_HOURLY_LIMIT ||
        attempts.some(a => a.recipientHash === recipientHash && a.attemptedAt > cooldown)) return false;

    await tx.authMailAttempt.create({ data: { recipientHash, attemptedAt: now } });
    return true;
  });
}
