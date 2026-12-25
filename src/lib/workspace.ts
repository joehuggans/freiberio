import { auth } from "./auth";
import { db } from "./db";
export async function getWorkspace(headers: Headers) {
  const session = await auth.api.getSession({ headers });
  if (!session) return null;
  // Even the first status read needs a stable ID for browser encryption.
  // Resolve it from the signed-in owner before comparing any submitted ID.
  const workspace = await db.workspace.upsert({
    where: { ownerId: session.user.id },
    create: { ownerId: session.user.id },
    update: {},
  });
  return { userId: session.user.id, workspaceId: workspace.id };
}
