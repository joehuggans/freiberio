/**
 * @file Canonical workspace destinations shared by server redirects, browser
 * navigation and sign-in. Extend safeReturnPath alongside any new route that must
 * survive authentication.
 */

export const workspacePaths = {
  home: "/",
  tracker: "/tracker",
  reports: "/reports",
  invoices: "/invoices",
  bank: "/bank",
  taxes: "/taxes",
  expenses: "/expenses",
  projects: "/projects",
  clients: "/clients",
  business: "/business-profile",
  backups: "/backups",
} as const;
export const taxReviewPath = "/taxes/review";

export function bankClassificationPath(year?: string | null) {
  return workspacePaths.bank + "?category=unfinished" +
    (year && /^\d{4}$/.test(year) ? "&year=" + year : "");
}

/**
 * Keep recognised year and period filters in a stable order. Only a year-specific
 * review can also request all years.
 */
export function taxViewPath(review: boolean, year?: string | null, period?: string | null, allYears = false) {
  const params = new URLSearchParams();
  if (year && /^\d{4}$/.test(year)) params.set("year", year);
  if (period && /^(?:0[1-9]|1[0-2]|Q[1-4])$/.test(period)) params.set("period", period);
  if (review && allYears && params.has("year")) params.set("scope", "all");
  const path = review ? taxReviewPath : workspacePaths.taxes;
  return params.size ? path + "?" + params.toString() : path;
}

export type WorkspaceSection = keyof typeof workspacePaths;

export const profilePaths = {
  details: workspacePaths.business,
  billing: "/business-profile/billing",
  tax: "/business-profile/tax",
  payment: "/business-profile/payment",
} as const;

export type ProfileSection = keyof typeof profilePaths;

export const isProfilePath = (path: string) =>
  Object.values(profilePaths).some((value) => value === path);

export function invoicePath(id: string) {
  return `/invoices/${encodeURIComponent(id)}`;
}

/**
 * Allow known workspace destinations and canonical filter combinations. Fall back to
 * Home for unrecognised input, including arbitrary redirect URLs.
 */
export function safeReturnPath(value: unknown): string {
  if (typeof value !== "string") return workspacePaths.home;
  if (value === taxReviewPath) return value;
  if (/^\/bank\?category=unfinished(?:&year=\d{4})?$/.test(value)) return value;
  if (value.startsWith("/taxes?") || value.startsWith(taxReviewPath + "?")) {
    const url = new URL(value, "https://local.invalid");
    const canonical = taxViewPath(url.pathname === taxReviewPath, url.searchParams.get("year"),
      url.searchParams.get("period"), url.searchParams.get("scope") === "all");
    if (canonical === value) return value;
  }
  if (value === "/account" || isProfilePath(value)) return value;
  if ((Object.values(workspacePaths) as string[]).includes(value)) return value;
  if (/^\/invoices\/[A-Za-z0-9_-]{1,100}$/.test(value)) return value;
  return workspacePaths.home;
}
