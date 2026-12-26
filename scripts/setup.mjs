/**
 * @file Initialise the local DDEV environment only when .env is absent. Generate a
 * per-installation authentication secret and leave existing configuration untouched.
 */

import { existsSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

if (!existsSync(".env")) {
  writeFileSync(
    ".env",
    `DATABASE_URL="mysql://db:db@db:3306/db"\nBETTER_AUTH_URL="https://freiberio.ddev.site"\nBETTER_AUTH_SECRET="${randomBytes(48).toString("base64url")}"\nALLOW_SIGNUP="false"\n`,
    { mode: 0o600 },
  );
  console.log(
    "Created local configuration with a unique authentication secret.",
  );
}
