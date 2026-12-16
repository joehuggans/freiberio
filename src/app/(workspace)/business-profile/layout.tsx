import { WorkspacePage } from "@/components/workspace-page";

export const dynamic = "force-dynamic";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <WorkspacePage section="business">{children}</WorkspacePage>;
}
