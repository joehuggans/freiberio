/**
 * @file Open WorkspaceBackups through WorkspacePage. Export and restore run after
 * browser unlock. See docs/backups.md.
 */

import { WorkspacePage } from "@/components/workspace-page";

export default function Page() {
  return <WorkspacePage section="backups" />;
}
