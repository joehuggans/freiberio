/**
 * @file Server-side owner lookup shared by the vault endpoints. The authenticated
 * session determines which workspace can be accessed. See docs/encryption.md.
 */

import { auth } from "./auth";
import { db } from "./db";

/**
 * Return null without a session. The first authenticated lookup may create the
 * owner's workspace row so the browser has a stable ID before encryption setup.
 */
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
