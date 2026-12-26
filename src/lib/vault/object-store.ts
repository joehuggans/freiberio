/**
 * @file Server filesystem adapter for encrypted originals outside the application
 * tree. The vault objects route checks ownership, upload state and size before using
 * this adapter. See docs/encryption.md.
 */

import "server-only";
import { mkdir, readFile, writeFile, rm, realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/**
 * Storage keys are opaque server-issued object IDs. Original filenames belong inside
 * the encrypted workspace.
 */
interface ObjectStore {
  /** Create an object once. An existing ID must never be overwritten. */
  put(id: string, bytes: Uint8Array): Promise<void>;

  /** Return stored ciphertext for the authorized object. */
  read(id: string): Promise<Uint8Array>;

  /** Discard an abandoned upload. A missing file is already clean. */
  remove(id: string): Promise<void>;
}

/**
 * Resolve the private directory before the containment check so a symlink cannot make
 * an application subdirectory look external. Accept UUIDs as filenames.
 */
async function location(id: string) {
  const dir = process.env.FREIBERIO_OBJECT_DIR;
  if (!dir || !path.isAbsolute(dir))
    throw new Error("Private file storage is unavailable.");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const root = await realpath(dir);
  const relative = path.relative(process.cwd(), root);
  if (relative !== ".." && !relative.startsWith(".." + path.sep))
    throw new Error("Private file storage is unavailable.");
  return path.join(root, z.uuid().parse(id));
}

export const store: ObjectStore = {
  async put(id, bytes) {
    await writeFile(await location(id), bytes, { flag: "wx", mode: 0o600 });
  },
  async read(id) {
    return readFile(await location(id));
  },
  async remove(id) {
    await rm(await location(id), { force: true });
  },
};
