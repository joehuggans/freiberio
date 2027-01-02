/**
 * @file Server-to-server SES delivery reports. The dedicated EventBridge
 * connection authenticates before body parsing. See docs/smtp.md.
 */

import { db } from "@/lib/db";
import { authorizedEvent, providerEventSchema, recordProviderEvent } from "@/lib/invoice-events";
import { boundedJson, vaultHeaders } from "@/lib/vault/server";

function empty(status: number) {
  return new Response(null, { status, headers: vaultHeaders });
}

/** Return the same empty success for new, duplicate and unrelated reports. */
export async function POST(req: Request) {
  if (!authorizedEvent(process.env, req.headers.get("x-freiberio-events-key"))) return empty(403);
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json") return empty(415);
  let event;
  try {
    event = providerEventSchema.parse(await boundedJson(req, 1024));
  } catch {
    return empty(400);
  }
  try {
    await recordProviderEvent(db, event);
    return empty(204);
  } catch {
    return empty(503);
  }
}
