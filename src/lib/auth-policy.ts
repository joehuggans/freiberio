import { localeCookie, resolveLocale, type Locale } from "./i18n";
import { safeReturnPath } from "./routes";

export function authLocale(headers?: Headers): Locale {
  const saved = headers?.get("cookie")?.split(";")
    .map((value) => value.trim()).find((value) => value.startsWith(`${localeCookie}=`))
    ?.slice(localeCookie.length + 1);
  return resolveLocale(saved, headers?.get("accept-language") ?? "");
}

export function accountPath(returnTo: unknown = "/") {
  const next = safeReturnPath(returnTo);
  return next === "/account" ? "/account" : `/account?next=${encodeURIComponent(next)}`;
}

// Only verified existing addresses can recover account access. New accounts
// prove mailbox ownership before creation, subject to the registration gate.
export function canSendSignInEmail(
  existing: { emailVerified: boolean } | null,
  signupAllowed: boolean,
  confirmed: boolean,
) {
  return existing ? existing.emailVerified : signupAllowed && confirmed;
}
