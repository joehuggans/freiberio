/**
 * @file Open the invoice list through WorkspacePage. The new and ID routes reuse this
 * section with different editor state.
 */

import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Page() {
  return <WorkspacePage section="invoices" />;
}
