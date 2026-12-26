/**
 * @file Exercise the real local setup command in a temporary project and disposable
 * DDEV database. Check empty installation, repeated setup and refusal of a remote
 * target.
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (process.env.IS_DDEV_PROJECT !== "true") throw new Error("Local DDEV only");

// Use a clean project directory, with no .env files, migrations or generated client.
const cwd = mkdtempSync(join(tmpdir(), "freiberio-setup-"));
const name = "freiberio" + randomBytes(12).toString("hex");
const env = { ...process.env, DATABASE_URL: "mysql://db:db@db:3306/" + name };

const admin = (query: string) => execFileSync("mysql", [
  "--no-defaults", "--host=db", "--user=root", "--batch", "--skip-column-names", "--execute", query,
], { env: { ...process.env, MYSQL_PWD: "root" }, encoding: "utf8" }).trim();

try {
  for (const dir of ["scripts", "prisma", "src/lib/messages"])
    mkdirSync(join(cwd, dir), { recursive: true });
  for (const file of [
    "package.json", "prisma.config.ts", "prisma/schema.prisma", "scripts/setup.mjs",
    "scripts/init-dev-db.ts", "src/lib/i18n.ts", "src/lib/messages/de.json",
  ]) copyFileSync(file, join(cwd, file));
  symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "dir");

  admin("CREATE DATABASE " + name);
  try {
    admin("GRANT ALL ON " + name + ".* TO 'db'@'%'");
    try {
      execFileSync("npm", ["run", "setup"], { cwd, env, stdio: "inherit" });
      execFileSync("prisma", [
        "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code",
      ], { cwd, env, stdio: "inherit" });
      assert.equal(admin("SELECT COUNT(*) FROM " + name + ".User"), "0");
      admin("CREATE TABLE " + name + ".Canary (id INT PRIMARY KEY)");
      admin("INSERT INTO " + name + ".Canary VALUES (42)");
      const again = spawnSync("npm", ["run", "setup", "--", "--lang=de"], { cwd, env, encoding: "utf8" });
      assert.equal(again.status, 1);
      assert.match(again.stderr, /bereits Tabellen/);
      assert.equal(admin("SELECT id FROM " + name + ".Canary"), "42");

      const remote = spawnSync("node", ["--import", "tsx", "scripts/init-dev-db.ts"], {
        cwd, env: { ...env, DATABASE_URL: "mysql://db:db@example.invalid:3306/db" }, encoding: "utf8",
      });
      assert.equal(remote.status, 1);
      assert.match(remote.stderr, /requires a local DDEV database/);
      console.log("PASS empty database, schema match, repeat setup and remote refusal");
    } finally {
      admin("REVOKE ALL ON " + name + ".* FROM 'db'@'%'");
    }
  } finally {
    admin("DROP DATABASE " + name);
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
