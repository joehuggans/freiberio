/**
 * @file Select the time tracker in WorkspacePage. Timer state and entry edits are
 * handled in the unlocked browser.
 */

import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Page() {
  return <WorkspacePage section="tracker" />;
}
