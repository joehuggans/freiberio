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
// Sign-in return URLs are restricted to actual workspace routes, never arbitrary URLs.
export function safeReturnPath(value: unknown): string {
  if (typeof value !== "string") return workspacePaths.home;
  if (value === "/account" || isProfilePath(value)) return value;
  if ((Object.values(workspacePaths) as string[]).includes(value)) return value;
  if (/^\/invoices\/[A-Za-z0-9_-]{1,100}$/.test(value)) return value;
  return workspacePaths.home;
}
