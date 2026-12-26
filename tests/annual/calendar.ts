/**
 * @file Calendar rules shared by annual scenario validation and replay. Financial
 * expectations come from the separate journal.
 */

import type { Activity, Scenario } from "./scenario";

/**
 * Return one-based inclusive month ranges keyed by the application's VAT period IDs.
 * Annual-only profiles have no interim periods.
 */
export function periodsFor(frequency: Scenario["business"]["vatFrequency"]) {
  if (frequency === "yearly") return [];
  const size = frequency === "monthly" ? 1 : 3;
  return Array.from({ length: 12 / size }, (_, i) => ({
    id: size === 1 ? String(i + 1).padStart(2, "0") : "Q" + (i + 1),
    start: i * size + 1, end: (i + 1) * size,
  }));
}

/**
 * A transfer between business accounts appears on both statements. The private
 * account is outside the books, so it never produces a second row.
 */
export function transferLegs(step: Extract<Activity, { action: "transfer" }>) {
  const { from, to, reference, amount } = step;
  if (from === "private") return [{ account: to, reference, amount, kind: "personal" as const }];
  if (to === "private") return [{ account: from, reference, amount: -amount, kind: "personal" as const }];
  return [
    { account: from, reference: reference + "-out", amount: -amount, kind: "transfer" as const },
    { account: to, reference: reference + "-in", amount, kind: "transfer" as const },
  ];
}
