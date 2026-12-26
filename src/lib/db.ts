/**
 * @file Prisma connection for server-side accounts, sessions and encrypted workspace
 * storage. See prisma/schema.prisma for the metadata that remains visible to the
 * server.
 */

import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "@/generated/prisma/client";

const globalDb = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Parse the MySQL connection settings at module load. Fail immediately if the
 * configured URL uses a different protocol.
 */
function createClient() {
  const url = new URL(process.env.DATABASE_URL!);
  if (url.protocol !== "mysql:") {
    throw new Error("DATABASE_URL must use mysql://");
  }
  return new PrismaClient({
    // Prisma's MariaDB driver adapter supports MySQL 8 as well.
    adapter: new PrismaMariaDb({
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.slice(1)),
      connectionLimit: 5,
      // DATETIME has no timezone; all application timestamps use UTC.
      timezone: "+00:00",
    }),
  });
}

/**
 * Reuse the development client across hot reloads to avoid accumulating connection
 * pools.
 */
export const db = globalDb.prisma ?? createClient();
if (process.env.NODE_ENV !== "production") globalDb.prisma = db;
