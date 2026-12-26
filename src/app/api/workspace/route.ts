/**
 * @file Retired business-data endpoint. The active server storage contract accepts
 * encrypted envelopes at /api/vault.
 */

import { retired } from "@/lib/vault/server";

export const dynamic = "force-dynamic";
export const GET = retired;
export const POST = retired;
