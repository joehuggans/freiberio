/**
 * @file Open the reporting view. TaxWorkspacePage preserves supported period filters
 * across sign-in while calculations run in the browser.
 */

import { TaxWorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Page({ searchParams }: PageProps<"/taxes">) {
  return <TaxWorkspacePage searchParams={searchParams} />;
}
