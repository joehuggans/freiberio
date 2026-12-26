/**
 * @file Localised fallback for unknown routes. Invoice detail has a separate recovery
 * link under invoices/[id]/.
 */

import { translator } from "@/lib/i18n";
import { getLocale } from "@/lib/locale-server";
import Link from "next/link";

export default async function NotFound() {
  const t = translator(await getLocale());
  return (
    <main className="route-message">
      <h1>{t("Page not found")}</h1>
      <p>{t("This page is not available.")}</p>
      <Link className="button secondary" href="/">
        {t("Home")}
      </Link>
    </main>
  );
}
