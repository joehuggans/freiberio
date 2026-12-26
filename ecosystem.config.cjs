/**
 * @file Production PM2 entry for a prebuilt Next.js application. Bind the single
 * process to loopback for the front-end proxy. See docs/development.md.
 */

module.exports = {
  apps: [
    {
      name: "freiberio",
      cwd: __dirname,
      script: "node_modules/next/dist/bin/next",
      args: "start --hostname 127.0.0.1 --port 3000",
      instances: 1,
      exec_mode: "fork",
      env: { NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
    },
  ],
};
