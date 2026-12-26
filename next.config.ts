/**
 * @file Next.js development origin and request logging policy. Keep authentication
 * links out of local logs. Deployment logging is configured separately. See
 * docs/authentication.md.
 */

import type { NextConfig } from "next";

const config: NextConfig = {
  allowedDevOrigins: ["freiberio.ddev.site"],
  poweredByHeader: false,
  devIndicators: false,
  // Email authentication URLs contain bearer tokens. Do not print them in
  // development request logs; production proxy logging needs its own policy.
  logging: { incomingRequests: { ignore: [/\/api\/auth\//] } },
};

export default config;
