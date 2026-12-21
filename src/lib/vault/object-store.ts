import "server-only";
import { mkdir, readFile, writeFile, rm, realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

interface ObjectStore {
  put(id: string, bytes: Uint8Array): Promise<void>;
  read(id: string): Promise<Uint8Array>;
  remove(id: string): Promise<void>;
}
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
