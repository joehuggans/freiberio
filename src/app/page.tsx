import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { WorkspaceApp } from "@/components/workspace-app";
export const dynamic = "force-dynamic";
export default async function Home() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/signin");
  return (
    <WorkspaceApp
      user={{ name: session.user.name, email: session.user.email }}
    />
  );
}
