/**
 * @file Local expense picker search and suggestions. Restrict results to the caller's
 * allowed categories so editing history and entering new bills can use different
 * lists.
 */

import {
  categoryIds,
  isSelectableCategory,
  selectableCategoryIds,
  expenseCategories,
  type Category,
} from "./expense-categories";
import { translator } from "./i18n";
import type { Expense } from "./ledger";

const aliases: Partial<Record<Category, string>> = {
  software: "SaaS abo abonnement recurring apps",
  ai: "KI LLM GPT tokens artificial intelligence künstliche Intelligenz inference",
  licence: "license licenses lizenz kauf perpetual",
  hosting: "Webhosting web hosting VPS webspace virtual server",
  domain: "DNS URL internet address internetadresse registrar renewal",
  cloud: "IaaS PaaS compute instances cloud infrastructure rechenleistung",
  storage: "backup sicherung speicherplatz",
  email: "e-mail mail email inbox mailbox postfach",
  security: "VPN antivirus virenschutz firewall",
  maintenance: "IT support service wartung",
  computer: "PC notebook laptop rechner",
  monitor: "screen bildschirm display",
  peripherals: "keyboard mouse tastatur maus drucker scanner",
  phone: "smartphone handy mobiltelefon",
  furniture: "chair desk tisch stuhl",
  office: "paper papier pen stift büromaterial",
  telephone: "telefonvertrag tariff tarif mobilfunk SIM",
  internet: "wifi wlan DSL glasfaser",
  coworking: "co working shared office bürogemeinschaft",
  home: "homeoffice arbeitszimmer",
  freelance: "freelancer freie mitarbeiter",
  law: "lawyer anwalt",
  books: "accounting buchhaltung",
  course: "workshop seminar weiterbildung schulung",
  ads: "ads marketing anzeigen",
  rail: "train zug bahn ICE",
  transit: "metro bus tram ÖPNV",
  lodging: "hotel hostel übernachtung",
  fuel: "gas petrol benzin diesel tanken ladestrom",
  bank: "konto gebühr kontoführung",
  processing: "Stripe PayPal kartenzahlung",
  conversion: "FX exchange Wise wechselkurs devisen",
};

const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const de = translator("de");
const terms = categoryIds.map((id) => {
  const { label, group, description } = expenseCategories[id];
  return {
    id,
    label: normalize([label, de(label)].join(" ")),
    details: normalize(
      [description, de(description), group, de(group), aliases[id]].join(" "),
    ),
  };
});

/** Filters can still find retired categories in the current workspace. */
export function filterCategoryIds(expenses: Expense[]) {
  const used = new Set<Category>();
  for (const expense of expenses)
    for (const item of expense.items) used.add(item.category);
  return categoryIds.filter((id) => isSelectableCategory(id) || used.has(id));
}

/**
 * Require every word to match, ranking all-label matches above matches that need
 * descriptive text.
 */
export function searchCategories(query: string, choices = selectableCategoryIds) {
  const words = normalize(query).split(" ");
  return terms
    .filter(({ id }) => choices.includes(id))
    .filter(({ label, details }) =>
      words.every((w) => label.includes(w) || details.includes(w)),
    )
    .sort(
      (a, b) =>
        Number(words.every((w) => b.label.includes(w))) -
        Number(words.every((w) => a.label.includes(w))),
    )
    .map((t) => t.id);
}

/**
 * Expenses are appended on save, including edits. Use only this unlocked workspace
 * and never make an inferred choice on the user's behalf.
 */
export function categorySuggestions(expenses: Expense[], supplier: string) {
  const name = supplier.trim().toLowerCase();
  const recent = new Set<Category>();
  const related = new Set<Category>();
  const counts = new Map<Category, number>();
  for (let n = expenses.length - 1; n >= 0; n--) {
    const expense = expenses[n];
    const same = name && expense.supplier.trim().toLowerCase() === name;
    for (const { category } of expense.items) {
      if (category === "other" || !isSelectableCategory(category)) continue;
      if (same) related.add(category);
      recent.add(category);
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
  }
  const frequent = [...counts]
    .filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);
  return {
    related: [...related].slice(0, 3),
    recent: [...recent].slice(0, 3),
    frequent: frequent.slice(0, 3),
  };
}
