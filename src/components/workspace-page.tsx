import { headers } from "next/headers";
import { cache, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { EncryptionGate } from "./encryption-gate";
import {
  invoicePath,
  profilePaths,
  type ProfileSection,
  workspacePaths,
  type WorkspaceSection,
} from "@/lib/routes";
import { WorkspaceApp } from "./workspace-app";
import { BusinessProfileFields } from "./business-profile";

const getSession = cache(async () =>
  auth.api.getSession({ headers: await headers() }),
);

// Each page checks the session even when Next reuses the profile layout.
export async function ProfilePage({ section }: { section: ProfileSection }) {
  const session = await getSession();
  if (!session)
    redirect(`/signin?next=${encodeURIComponent(profilePaths[section])}`);
  return <BusinessProfileFields section={section} owner={session.user.id} />;
}

export async function WorkspacePage({
  section,
  children,
  invoiceId,
  newInvoice = false,
}: {
  section: WorkspaceSection;
  children?: ReactNode;
  invoiceId?: string;
  newInvoice?: boolean;
}) {
  const path = invoiceId
    ? invoicePath(invoiceId)
    : newInvoice
      ? "/invoices/new"
      : workspacePaths[section];
  const session = await getSession();
  // The profile page knows the exact return path, including the selected tab.
  if (!session && section === "business" && children) return children;
  if (!session) redirect(`/signin?next=${encodeURIComponent(path)}`);
  return (
    <EncryptionGate owner={session.user.id}>
      <WorkspaceApp
        key={path}
        user={{ name: session.user.name, email: session.user.email }}
        section={section}
        invoiceId={invoiceId}
        newInvoice={newInvoice}
      >
        {children}
      </WorkspaceApp>
    </EncryptionGate>
  );
}
