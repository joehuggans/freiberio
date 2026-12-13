import { cookies, headers } from "next/headers";
import { localeCookie, resolveLocale } from "./i18n";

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
