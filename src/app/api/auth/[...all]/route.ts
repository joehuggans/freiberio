/**
 * @file Expose Better Auth's HTTP handlers. Registration checks, session policy and
 * account plugins live in src/lib/auth.ts.
 */

import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";

export const { GET, POST } = toNextJsHandler(auth);
