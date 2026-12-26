/**
 * @file Server entry for registration and sign-in. These form choices reflect current
 * policy. src/lib/auth.ts enforces it at verification time.
 */

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { safeReturnPath } from "@/lib/routes";
import { SignIn } from "@/components/sign-in";
import { authMailConfigured } from "@/lib/auth-mail";
import { getLocale } from "@/lib/locale-server";
import { supportedAudience } from "@/lib/registration";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = translator(await getLocale());
  return {
    title: `${t("Sign in")} · Freiberio`,
    description: t(supportedAudience),
  };
}

export const dynamic = "force-dynamic";

/**
 * Redirect existing sessions to an allowed destination. Otherwise expose the
 * first-account exception and email availability to the form.
 */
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
