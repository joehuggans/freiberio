/**
 * @file Route statement import and reconciliation through WorkspacePage. The unlocked
 * Bank component owns the statement preview.
 */

import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Page() {
  return <WorkspacePage section="bank" />;
}
