/**
 * @file Retired profile endpoint. vault/server.ts rejects legacy calls so the server
 * never has to parse profile fields.
 */

import { retired } from "@/lib/vault/server";

export const dynamic = "force-dynamic";
export const GET = retired;
export const POST = retired;
