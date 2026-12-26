/**
 * @file Browser counterpart to auth.ts. The account screens use this client for
 * session, passkey and email-link requests. Vault keys stay with vault/client.ts.
 */

"use client";

import { createAuthClient } from "better-auth/react";
import { passkeyClient } from "@better-auth/passkey/client";
import { magicLinkClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  plugins: [passkeyClient(), magicLinkClient()],
});
