/**
 * @file Retired plaintext backup endpoint. Authenticated requests receive 410. Use
 * the local workflow in docs/backups.md.
 */

import { retired } from "@/lib/vault/server";

export const dynamic = "force-dynamic";
export const GET = retired;
export const POST = retired;
