/**
 * @file Shared HTTP safeguards for vault routes and retired plaintext endpoints.
 * Session ownership comes from lib/workspace.ts. Payload parsing here never requires
 * a decryption key.
 */

import "server-only";
import { getWorkspace } from "../workspace";
import { MAX_VAULT_BYTES } from "./format";

export const vaultHeaders = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
};

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: vaultHeaders });

/**
 * Compare the browser origin with the configured application origin. Missing Origin
 * fails this check.
 */
export function sameOrigin(req: Request) {
  return (
    req.headers.get("origin") === new URL(process.env.BETTER_AUTH_URL!).origin
  );
}

/**
 * Read the body once, enforcing the chosen byte limit as chunks arrive. Callers
 * apply the route schema to the resulting untrusted value.
 */
export async function boundedJson(req: Request, limit = MAX_VAULT_BYTES) {
  const reader = req.body?.getReader();
  if (!reader) throw new Error("Invalid request.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new Error("Encrypted workspace exceeds the size limit.");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

/**
 * Distinguish oversized requests from invalid input without echoing parser details to
 * the client.
 */
export function inputFailure(error: unknown) {
  return json(
    {
      error:
        error instanceof Error &&
        error.message === "Encrypted workspace exceeds the size limit."
          ? error.message
          : "Invalid encrypted workspace.",
    },
    error instanceof Error &&
      error.message === "Encrypted workspace exceeds the size limit."
      ? 413
      : 400,
  );
}

/**
 * Reject writes from other origins, require an account session, then return 410 for
 * former business endpoints even before vault setup.
 */
export async function retired(req: Request) {
  if (req.method !== "GET" && !sameOrigin(req))
    return json({ error: "Invalid request origin." }, 403);
  if (!(await getWorkspace(req.headers)))
    return json({ error: "Please sign in." }, 401);
  return json({ error: "Unlock your encrypted workspace first." }, 410);
}
