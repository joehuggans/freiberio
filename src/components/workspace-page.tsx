/**
 * @file Server entry for workspace routes. Resolve the session once per render and
 * pass the owner to EncryptionGate. Business records are loaded after browser unlock.
 * See docs/architecture.md.
 */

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
  taxViewPath,
  type WorkspaceSection,
} from "@/lib/routes";
import { WorkspaceApp } from "./workspace-app";
import { BusinessProfileFields } from "./business-profile";

const getSession = cache(async () =>
  auth.api.getSession({ headers: await headers() }),
);

/** Each page checks the session even when Next reuses the profile layout. */
export async function ProfilePage({ section }: { section: ProfileSection }) {
  const session = await getSession();
  if (!session)
    redirect(`/signin?next=${encodeURIComponent(profilePaths[section])}`);
  return <BusinessProfileFields section={section} owner={session.user.id} />;
}

/**
 * Keep recognised tax filters in the sign-in destination. Ignore repeated query
 * values so they cannot become a different return URL.
 */
export async function TaxWorkspacePage({
  review = false, searchParams,
}: {
  review?: boolean;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { year, period, scope } = await searchParams;
  const returnTo = taxViewPath(review, typeof year === "string" ? year : null,
    typeof period === "string" ? period : null, scope === "all");
  return <WorkspacePage section="taxes" taxReview={review} returnTo={returnTo} />;
}

/**
 * Redirect unauthenticated visitors, letting profile children handle tab-specific
 * returns. Key the unlocked shell by destination to reset page state on navigation.
 */
export async function WorkspacePage({
  section,
  children,
  invoiceId,
  newInvoice = false,
  taxReview = false,
  returnTo,
}: {
  section: WorkspaceSection;
  children?: ReactNode;
  invoiceId?: string;
  newInvoice?: boolean;
  taxReview?: boolean;
  returnTo?: string;
}) {
  const path = invoiceId
    ? invoicePath(invoiceId)
    : newInvoice
      ? "/invoices/new"
      : workspacePaths[section];
  const session = await getSession();
  // The profile page knows the exact return path, including the selected tab.
  if (!session && section === "business" && children) return children;
  if (!session) redirect(`/signin?next=${encodeURIComponent(returnTo ?? path)}`);
  return (
    <EncryptionGate owner={session.user.id}>
      <WorkspaceApp
        key={taxReview ? taxViewPath(true) : path}
        taxReview={taxReview}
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
