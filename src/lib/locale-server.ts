/**
 * @file Request-scoped language lookup for Next.js server rendering. Keep cookies and
 * headers here so i18n.ts remains usable in the browser.
 */

import { cookies, headers } from "next/headers";
import { localeCookie, resolveLocale } from "./i18n";

/**
 * Read the language cookie and Accept-Language together. Use the same priority order
 * as authentication mail.
 */
export async function getLocale() {
  const [cookieStore, requestHeaders] = await Promise.all([
    cookies(),
    headers(),
  ]);
  return resolveLocale(
    cookieStore.get(localeCookie)?.value,
    requestHeaders.get("accept-language") ?? "",
  );
}
