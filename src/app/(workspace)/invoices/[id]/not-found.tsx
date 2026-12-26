/**
 * @file Invoice route fallback with a localised path back to the list. Keep invoice
 * contents out of the server error page.
 */

import { translator } from "@/lib/i18n";
import { getLocale } from "@/lib/locale-server";
import Link from "next/link";

export default async function NotFound() {
  const t = translator(await getLocale());
  return (
    <main className="route-message">
      <h1>{t("Invoice not found")}</h1>
      <p>{t("This draft is no longer available.")}</p>
      <Link className="button secondary" href="/invoices">
        {t("Back to invoices")}
      </Link>
    </main>
  );
}
