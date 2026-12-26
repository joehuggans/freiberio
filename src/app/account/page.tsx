/**
 * @file Authenticated account settings outside the vault gate. A user can manage
 * sign-in methods while business data stays locked. See docs/authentication.md.
 */

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { safeReturnPath } from "@/lib/routes";
import { authMailConfigured } from "@/lib/auth-mail";
import { AccountAccess } from "@/components/account-access";

export const dynamic = "force-dynamic";

/**
 * Redirect anonymous requests. Supply AccountAccess with credential presence and
 * passkey metadata, keeping password hashes and credential material on the server.
 */
export default async function AccountPage({ searchParams }: {
  searchParams: Promise<{ next?: string | string[]; error?: string }>;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/signin?next=%2Faccount");
  const query = await searchParams;
  const user = await db.user.findUniqueOrThrow({
    where: { id: session.user.id },
    select: {
      email: true, emailVerified: true,
      passkeys: { orderBy: { createdAt: "asc" }, select: { id: true, name: true, createdAt: true } },
    },
  });
  const hasPassword = await db.account.count({where: {userId: session.user.id, providerId: "credential", password: {not: null}}}) > 0;
  const next = safeReturnPath(query.next);
  return <AccountAccess email={user.email} verified={user.emailVerified}
    passkeys={user.passkeys.map(p => ({ ...p, createdAt: p.createdAt.toISOString() }))}
    emailAvailable={authMailConfigured()} hasPassword={hasPassword}
    returnTo={next === "/account" ? "/" : next} linkError={!!query.error} />;
}
