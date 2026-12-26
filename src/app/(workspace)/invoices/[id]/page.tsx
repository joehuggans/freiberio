/**
 * @file Pass the route ID through WorkspacePage for sign-in and selection. The
 * browser resolves it against the unlocked invoices.
 */

import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <WorkspacePage section="invoices" invoiceId={id} />;
}
