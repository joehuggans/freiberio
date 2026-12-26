/**
 * @file Rebuild the application icons from the Brand SVG path and global CSS. Source
 * extraction depends on the shape of the markup and literal theme declarations.
 * Running this script overwrites generated assets.
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = await readFile(
  path.join(root, "src/components/brand.tsx"),
  "utf8",
);
const glyph = source.match(/<path\s+d="([^"]+)"/)?.[1];
if (!glyph) throw new Error("Could not find the logo glyph in brand.tsx.");
const stroke = Number(source.match(/strokeWidth="([^"]+)"/)?.[1]);
if (!stroke) throw new Error("Could not find the logo stroke width.");
const css = await readFile(path.join(root, "src/app/globals.css"), "utf8");
const brand = css.match(/\.brand-mark\s*\{([^}]+)\}/)?.[1] || "";
const width = Number(brand.match(/\bwidth:\s*(\d+)px/)?.[1]);
const height = Number(brand.match(/\bheight:\s*(\d+)px/)?.[1]);
const radius = Number(brand.match(/border-radius:\s*(\d+)px/)?.[1]);
if (!width || !height || !radius)
  throw new Error("Could not read the logo geometry.");

/**
 * Extract a literal hex value by custom property name. Fail on unfamiliar CSS so
 * generated icons cannot silently use a fallback colour.
 */
function themeColour(name) {
  const match = css.match(new RegExp(`--${name}:\\s*(#[\\da-f]+);`, "i"));
  if (!match) throw new Error(`Could not read the theme colour for --${name}.`);
  return match[1];
}

const fill = themeColour("brand");
const ink = themeColour("accent-ink");
const scale = 64 / height,
  x = (64 - width * scale) / 2;
const translateX = x + ((width - 24) / 2) * scale,
  translateY = ((height - 24) / 2) * scale;

/**
 * Build a centred vector mark for the requested output. Pinned tabs need only the
 * glyph, while square icons fill the canvas.
 */
function svg({ square = false, mask = false } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" fill="none">${mask ? "" : `<rect x="${square ? 0 : x}" width="${square ? 64 : width * scale}" height="64" rx="${square ? 0 : radius * scale}" fill="${fill}"/>`}<path d="${glyph}" transform="translate(${translateX} ${translateY}) scale(${scale})" stroke="${mask ? "#000" : ink}" stroke-width="${stroke}" stroke-linecap="round" fill="none"/></svg>\n`;
}

const iconDir = path.join(root, "public/icons");
await mkdir(iconDir, { recursive: true });
await writeFile(path.join(root, "src/app/icon.svg"), svg());
await writeFile(path.join(iconDir, "pinned-tab.svg"), svg({ mask: true }));
for (const [target, size, square] of [
  ["src/app/apple-icon.png", 180, true],
  ["public/icons/favicon-96.png", 96, false],
  ["public/icons/icon-192.png", 192, false],
  ["public/icons/icon-512.png", 512, false],
  ["public/icons/maskable-512.png", 512, true],
  ["public/icons/tile-144.png", 144, true],
  ["public/icons/tile-150.png", 150, true],
]) {
  await sharp(Buffer.from(svg({ square })))
    .resize(size, size)
    .png()
    .toFile(path.join(root, target));
}
// PNG frames in an ICO container support modern Windows and browser fallbacks.
const sizes = [16, 32, 48];
const frames = await Promise.all(
  sizes.map((size) =>
    sharp(Buffer.from(svg())).resize(size, size).png().toBuffer(),
  ),
);
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
frames.forEach((frame, index) => {
  const at = 6 + index * 16;
  header[at] = sizes[index];
  header[at + 1] = sizes[index];
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(frame.length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += frame.length;
});
await writeFile(
  path.join(root, "src/app/favicon.ico"),
  Buffer.concat([header, ...frames]),
);
console.log(
  "Generated browser, Apple, Android, maskable and Windows icons from the logo glyph.",
);
