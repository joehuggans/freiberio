export const workspacePaths = {
  home: "/",
  tracker: "/tracker",
  reports: "/reports",
  invoices: "/invoices",
  projects: "/projects",
  clients: "/clients",
  business: "/business-profile",
  backups: "/backups",
} as const;
export type WorkspaceSection = keyof typeof workspacePaths;
export function invoicePath(id: string) {
  return `/invoices/${encodeURIComponent(id)}`;
}
// Sign-in return URLs are restricted to actual workspace routes, never arbitrary URLs.
export function safeReturnPath(value: unknown): string {
  if (typeof value !== "string") return workspacePaths.home;
  if (value === "/account") return value;
  if ((Object.values(workspacePaths) as string[]).includes(value)) return value;
  if (/^\/invoices\/[A-Za-z0-9_-]{1,100}$/.test(value)) return value;
  return workspacePaths.home;
}
