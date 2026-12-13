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
