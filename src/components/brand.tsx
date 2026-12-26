/**
 * @file Home link for the workspace shell. Use WorkspaceLink so the brand obeys the
 * same unsaved-change checks as other navigation.
 */

"use client";

import { WorkspaceLink } from "./navigation";
import { useLanguage } from "./language-provider";

export function Brand({ small = false }: { small?: boolean }) {
  const { t } = useLanguage();
  return (
    <WorkspaceLink
      href="/"
      className={`brand ${small ? "brand-small" : ""}`}
      aria-label={`Freiberio · ${t("Home")}`}
    >
      <span className="brand-mark" aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
          <path
            d="M7 20V4h11M7 11h9"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span>Freiberio</span>
    </WorkspaceLink>
  );
}
