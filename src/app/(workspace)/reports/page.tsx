/**
 * @file Open the time reports section of WorkspaceApp. Financial worksheets have
 * separate routes under taxes/.
 */

import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Page() {
  return <WorkspacePage section="reports" />;
}
