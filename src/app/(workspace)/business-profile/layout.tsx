/**
 * @file Keep the business profile shell mounted across section routes. ProfilePage
 * checks the session again for each tab and knows its exact sign-in return path.
 */

import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <WorkspacePage section="business">{children}</WorkspacePage>;
}
