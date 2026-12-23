import { TaxWorkspacePage } from "@/components/workspace-page";
export const dynamic = "force-dynamic";
export default function Page({ searchParams }: PageProps<"/taxes/review">) {
  return <TaxWorkspacePage review searchParams={searchParams} />;
}
