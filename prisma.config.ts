/**
 * @file Prisma CLI schema, migration history and database target. The runtime adapter
 * is configured separately in src/lib/db.ts.
 */

import "dotenv/config";
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: env("DATABASE_URL") },
});
