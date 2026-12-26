/**
 * @file Palette selection and contrast adjustments for project views. A preset’s
 * light hex value is its stable identifier. Custom colours keep the chosen hex across
 * themes.
 */

export const PROJECT_COLORS = [
  { name: "Blue", value: "#1d4ed8", dark: "#93c5fd" },
  { name: "Green", value: "#137638", dark: "#86efac" },
  { name: "Purple", value: "#6d28d9", dark: "#c4b5fd" },
  { name: "Orange", value: "#b83c0a", dark: "#fdba74" },
  { name: "Red", value: "#b91c1c", dark: "#fca5a5" },
  { name: "Cyan", value: "#0e7490", dark: "#67e8f9" },
  { name: "Yellow", value: "#854d0e", dark: "#fde047" },
  { name: "Pink", value: "#be185d", dark: "#f9a8d4" },
  { name: "Teal", value: "#0f766e", dark: "#5eead4" },
  { name: "Lime", value: "#47730d", dark: "#bef264" },
  { name: "Brown", value: "#795548", dark: "#bcaaa4" },
  { name: "Slate", value: "#475569", dark: "#cbd5e1" },
] as const;

export function isProjectColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

function luminance(rgb: number[]): number {
  const linear = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function readableShade(value: string, dark: boolean): string {
  const rgb = [1, 3, 5].map((offset) =>
    parseInt(value.slice(offset, offset + 2), 16),
  );
  // These bounds provide at least 4.5:1 on every theme surface, including raised
  // panels. Mix toward white/black only when needed; persist the original colour.
  for (let step = 0; step <= 100; step++) {
    const mixed = rgb.map((channel) =>
      Math.round(channel + (((dark ? 255 : 0) - channel) * step) / 100),
    );
    const brightness = luminance(mixed);
    if (dark ? brightness >= 0.36 : brightness <= 0.14)
      return (
        "#" + mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")
      );
  }
  return dark ? "#ffffff" : "#000000";
}

/**
 * Use the paired preset shades when available. Derive readable variants for custom
 * colours without changing the saved value.
 */
export function projectColorShades(value: string): { light: string; dark: string } {
  const normalized = value.toLowerCase();
  const preset = PROJECT_COLORS.find((color) => color.value === normalized);
  if (preset) return { light: preset.value, dark: preset.dark };
  if (!isProjectColor(normalized))
    return projectColorShades(PROJECT_COLORS[0].value);
  return {
    light: readableShade(normalized, false),
    dark: readableShade(normalized, true),
  };
}

export function projectColorCss(value: string): string {
  const shades = projectColorShades(value);
  return `light-dark(${shades.light}, ${shades.dark})`;
}

/**
 * Choose the first unused colour, then the least used once the palette is exhausted.
 * Include archived projects so restoring one does not unexpectedly reuse its colour.
 */
export function nextProjectColor(usedColors: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const color of usedColors) {
    const key = color.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return PROJECT_COLORS.reduce((best, color) =>
    (counts.get(color.value) ?? 0) < (counts.get(best.value) ?? 0)
      ? color
      : best,
  ).value;
}
