import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { safeReturnPath } from "@/lib/routes";
import { SignIn } from "@/components/sign-in";
import { authMailConfigured } from "@/lib/auth-mail";
export const dynamic = "force-dynamic";
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; error?: string }>;
}) {
  const query = await searchParams;
  const returnTo = safeReturnPath(query.next);
  if (await auth.api.getSession({ headers: await headers() }))
    redirect(returnTo);
  const firstUser = (await db.user.count()) === 0;
  return (
    <SignIn
      firstUser={firstUser}
      returnTo={returnTo}
      allowSignup={firstUser || process.env.ALLOW_SIGNUP === "true"}
      emailAvailable={authMailConfigured()}
      linkError={!!query.error}
    />
  );
}
