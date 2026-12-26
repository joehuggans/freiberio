/**
 * @file Explain why a future end is allowed by src/lib/validation.ts. The tracker
 * counts the whole saved interval immediately.
 */

import { TriangleAlert } from "lucide-react";
import { useLanguage } from "./language-provider";

export function FutureEndWarning({ end }: { end?: string }) {
  const { t } = useLanguage();
  if (!end || !(Date.parse(end) > Date.now())) return null;
  return (
    <p className="future-end-warning" role="status">
      <TriangleAlert size={18} aria-hidden="true" />
      {t(
        "This entry ends in the future. If you save it now, the full duration will count as completed time.",
      )}
    </p>
  );
}
