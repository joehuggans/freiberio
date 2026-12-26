/**
 * @file Reject calls to the retired invoice API. Drafts and issue operations belong
 * in src/lib/vault/invoices.ts.
 */

import { retired } from "@/lib/vault/server";

export const dynamic = "force-dynamic";
export const GET = retired;
export const POST = retired;
