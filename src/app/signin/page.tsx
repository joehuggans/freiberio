import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { SignIn } from "@/components/sign-in";
export const dynamic = "force-dynamic";
export default async function SignInPage() {
  if (await auth.api.getSession({ headers: await headers() })) redirect("/");
  const firstUser = (await db.user.count()) === 0;
  return (
    <SignIn
      firstUser={firstUser}
      allowSignup={firstUser || process.env.ALLOW_SIGNUP === "true"}
    />
  );
}
