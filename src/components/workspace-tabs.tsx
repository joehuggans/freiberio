/**
 * @file Shared route tabs using WorkspaceLink so navigation honours unsaved edits.
 * The asset register is a filtered Expenses route.
 */

"use client";

import type { Message } from "@/lib/i18n";
import { workspacePaths } from "@/lib/routes";
import { useLanguage } from "./language-provider";
import { WorkspaceLink } from "./navigation";

type SectionLink = { href: string; label: Message; count?: number };

export function WorkspaceTabs({ label, links, current }: {
  label: string;
  links: SectionLink[];
  current: string;
}) {
  const { t } = useLanguage();
  return (
    <nav className="workspace-tabs" aria-label={label}>
      {links.map(({ label, href, count }) => (
        <WorkspaceLink key={href} href={href} aria-current={href === current ? "page" : undefined}>
          {t(label)}
          {count !== undefined && <small className="count-badge">{count}</small>}
        </WorkspaceLink>
      ))}
    </nav>
  );
}

export const assetRegisterPath = workspacePaths.expenses + "?view=assets";

export function BookkeepingTabs({ current, expenses, assets }: {
  current: string;
  expenses: number;
  assets: number;
}) {
  const { t } = useLanguage();
  return (
    <WorkspaceTabs label={t("Bookkeeping")} current={current} links={[
      { label: "Bank", href: workspacePaths.bank },
      { label: "Expenses", href: workspacePaths.expenses, count: expenses },
      { label: "Assets", href: assetRegisterPath, count: assets },
    ]} />
  );
}
