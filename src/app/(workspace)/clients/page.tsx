/**
 * @file Open the client directory through WorkspacePage. The browser loads client
 * records after unlock.
 */

import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Page() {
  return <WorkspacePage section="clients" />;
}
