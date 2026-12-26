/**
 * @file Release check for package and lockfile version agreement. With RELEASE_TAG
 * set, also require the corresponding v-prefixed tag.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));

assert.equal(lock.version, pkg.version, "Package and lockfile versions must match.");
assert.equal(lock.packages[""].version, pkg.version, "The lockfile root version must match.");

const tag = process.env.RELEASE_TAG;
if (tag) {
  assert.equal(tag, `v${pkg.version}`, "The release tag must match the package version.");
}

console.log(`Version ${pkg.version} verified${tag ? ` for ${tag}` : ""}.`);
