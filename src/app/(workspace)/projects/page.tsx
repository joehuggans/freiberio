/**
 * @file Select project management in the unlocked workspace. The shared shell
 * supplies clients and billing defaults.
 */

import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Page() {
  return <WorkspacePage section="projects" />;
}
