/**
 * @file Bootstrap an empty local DDEV database from the current Prisma schema.
 * Existing installations use a separate migration workflow. See docs/development.md.
 */

import { execFileSync } from "node:child_process";
import { loadEnvConfig } from "@next/env";
import { translator, type Message } from "../src/lib/i18n";

const t = translator(process.argv.includes("--lang=de") ? "de" : "en");

function fail(message: Message) {
  console.error(t(message));
  process.exitCode = 1;
}

/**
 * Check the environment and target before invoking MySQL. Refuse an occupied database
 * and generate the initial SQL relative to an empty schema.
 */
function initialize() {
  loadEnvConfig(process.cwd(), true);
  const env = process.env;
  const target = /^mysql:\/\/db:db@db:3306\/(db|freiberio[a-z0-9]{1,48})$/.exec(
    env.DATABASE_URL ?? "",
  );
  if (
    env.IS_DDEV_PROJECT !== "true" ||
    env.NODE_ENV === "production" ||
    !target ||
    !env.DDEV_PRIMARY_URL?.endsWith(".ddev.site") ||
    env.BETTER_AUTH_URL !== env.DDEV_PRIMARY_URL
  ) {
    return fail("Setup requires a local DDEV database and matching app URL. See docs/development.md.");
  }

  // Check and apply through the same local client, ignoring user connection defaults.
  const mysql = (input: string) =>
    execFileSync("mysql", [
      "--no-defaults", "--host=db", "--port=3306", "--user=db",
      "--batch", "--skip-column-names", target[1],
    ], {
      env: { ...env, MYSQL_PWD: "db" },
      input,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });

  if (mysql("SHOW TABLES").trim()) {
    return fail("Setup stopped because the database already contains tables. No tables were changed.");
  }

  // A baseline from the empty schema cannot plan drops against live tables.
  const baseline = execFileSync("prisma", [
    "migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script",
  ], { encoding: "utf8" });
  mysql(baseline);
  console.log(t("Development tables created. Restart DDEV to start the app."));
}

try {
  initialize();
} catch {
  fail("Database setup failed. Check DDEV and inspect the local schema before retrying.");
}
