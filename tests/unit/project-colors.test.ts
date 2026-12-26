/**
 * @file Check project colour assignment and contrast against the application
 * surfaces. Include custom stored colours as well as presets.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  PROJECT_COLORS,
  nextProjectColor,
  projectColorShades,
} from "../../src/lib/project-colors";
import { projectSchema } from "../../src/lib/validation";

function luminance(hex: string) {
  const [r, g, b] = hex.slice(1).match(/../g)!.map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

function assertReadable(shades: { light: string; dark: string }) {
  const css = readFileSync(new URL("../../src/app/globals.css", import.meta.url), "utf8");
  for (const surface of ["bg", "panel", "raised"]) {
    const match = css.match(
      new RegExp(`--${surface}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`),
    )!;
    assert.ok(match, `${surface} theme colours`);
    for (const [ink, background] of [[shades.light, match[1]], [shades.dark, match[2]]]) {
      const a = luminance(ink), b = luminance(background);
      const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      assert.ok(contrast >= 4.5, `${ink} on ${background}: ${contrast.toFixed(2)}:1`);
    }
  }
}

test("all 12 project colours have readable contrast on both themes' surfaces", () => {
  assert.equal(PROJECT_COLORS.length, 12);
  assert.equal(new Set(PROJECT_COLORS.map((c) => c.value)).size, 12);
  for (const color of PROJECT_COLORS) assertReadable(projectColorShades(color.value));
});

test("custom colours stay readable across the RGB spectrum, including black and white", () => {
  for (const red of [0, 51, 102, 153, 204, 255]) {
    for (const green of [0, 51, 102, 153, 204, 255]) {
      for (const blue of [0, 51, 102, 153, 204, 255]) {
        const hex = "#" + [red, green, blue].map((c) => c.toString(16).padStart(2, "0")).join("");
        assertReadable(projectColorShades(hex));
      }
    }
  }
  assert.equal(projectColorShades("#123456").light, "#123456");
  assert.equal(projectColorShades("#aabbcc").dark, "#aabbcc");
});

test("allocation uses all unused colours before balancing reuse", () => {
  const used: string[] = [];
  for (let i = 0; i < PROJECT_COLORS.length; i++) {
    const next = nextProjectColor(used);
    assert.ok(!used.includes(next));
    used.push(next);
  }
  for (let i = 0; i < PROJECT_COLORS.length * 2; i++) used.push(nextProjectColor(used));
  for (const color of PROJECT_COLORS) assert.equal(used.filter((c) => c === color.value).length, 3);
  assert.equal(nextProjectColor([PROJECT_COLORS[0].value.toUpperCase()]), PROJECT_COLORS[1].value);
});

test("project validation accepts automatic assignment, presets and custom hex colours", () => {
  const project = { name: "Test", clientId: "client", billable: true };
  assert.ok(projectSchema.safeParse(project).success);
  for (const color of PROJECT_COLORS) {
    assert.equal(projectSchema.parse({ ...project, color: color.value.toUpperCase() }).color, color.value);
  }
  for (const color of ["#ffffff", "#000000", "#b7ec73", "#12ABCD"]) {
    assert.equal(projectSchema.parse({ ...project, color }).color, color.toLowerCase());
  }
  for (const color of ["#fff", "#gggggg", "red", "", "light-dark(red, blue)"]) {
    assert.equal(projectSchema.safeParse({ ...project, color }).success, false);
  }
});
