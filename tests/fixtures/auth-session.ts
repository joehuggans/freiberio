// Bootstrap only fictional local HTTP fixtures. Real sign-in is exercised by
// the WebAuthn/email browser suite; production code must not import this helper.
import { randomUUID } from "node:crypto";
import { getCookies } from "better-auth/cookies";
import { serializeSignedCookie } from "better-call";
import { db } from "../../src/lib/db";

export async function createFictionalSession(userId: string) {
  const origin = process.env.BETTER_AUTH_URL!;
  if (process.env.IS_DDEV_PROJECT !== "true" || new URL(process.env.DATABASE_URL!).hostname !== "db" ||
      !new URL(origin).hostname.endsWith(".ddev.site") ||
      !/^(?:passkey-(?:qa|foreign)-)?[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(userId))
    throw new Error("Fictional local sessions only");
  const user = await db.user.findUniqueOrThrow({where: {id: userId}, select: {email: true}});
  if (user.email !== `${userId}@example.test`) throw new Error("Fictional local sessions only");
  const token = randomUUID() + randomUUID();
  await db.session.create({data: {id: randomUUID(), userId, token, expiresAt: new Date(Date.now() + 3_600_000)}});
  const cookie = getCookies({baseURL: origin}).sessionToken;
  return (await serializeSignedCookie(cookie.name, token, process.env.BETTER_AUTH_SECRET!, cookie.attributes)).split(";")[0];
}
