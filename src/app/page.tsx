/**
 * @file Home delegates session checks and vault access to WorkspacePage.
 * HomeDashboard reads the unlocked browser state.
 */

import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Home() {
  return <WorkspacePage section="home" />;
}
