import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  invoicePath,
  workspacePaths,
  type WorkspaceSection,
} from "@/lib/routes";
import { WorkspaceApp } from "./workspace-app";

export async function WorkspacePage({
  section,
  invoiceId,
  newInvoice = false,
}: {
  section: WorkspaceSection;
  invoiceId?: string;
  newInvoice?: boolean;
}) {
  const path = invoiceId
    ? invoicePath(invoiceId)
    : newInvoice
      ? "/invoices/new"
      : workspacePaths[section];
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(`/signin?next=${encodeURIComponent(path)}`);
  if (invoiceId) {
    const invoice = await db.draftInvoice.findFirst({
      where: { id: invoiceId, workspace: { ownerId: session.user.id } },
      select: { id: true },
    });
    if (!invoice) notFound();
  }
  return (
    <WorkspaceApp
      key={path}
      user={{ name: session.user.name, email: session.user.email }}
      section={section}
      invoiceId={invoiceId}
      newInvoice={newInvoice}
    />
  );
}
