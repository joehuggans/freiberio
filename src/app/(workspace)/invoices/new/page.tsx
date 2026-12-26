/**
 * @file Open the shared invoice editor in creation mode. Visiting this URL does not
 * allocate an invoice number.
 */

import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Page() {
  return <WorkspacePage section="invoices" newInvoice />;
}
