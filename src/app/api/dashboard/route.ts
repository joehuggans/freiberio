/**
 * @file Reject legacy dashboard requests through vault/server.ts. Home now summarises
 * the unlocked workspace in the browser.
 */

import { retired } from "@/lib/vault/server";

export const dynamic = "force-dynamic";
export const GET = retired;
export const POST = retired;
