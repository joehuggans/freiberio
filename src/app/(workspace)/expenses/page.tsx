/**
 * @file Select the Expenses view. WorkspacePage checks the session before the browser
 * can open the ledger and receipt editor.
 */

import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Page() {
  return <WorkspacePage section="expenses" />;
}
