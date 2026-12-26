/**
 * @file Catch missing German catalogue entries and inconsistent scope wording across
 * application messages. See docs/translations.md.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";
import german from "../../src/lib/messages/de.json";
import {
  errorMessage,
  resolveLocale,
  translator,
  type Message,
} from "../../src/lib/i18n";
import {
  formatRate,
  getCountryOptions,
  getCurrencyOptions,
  parseHourlyRate,
} from "../../src/lib/billing";
import { hours } from "../../src/lib/types";
import { nextTaxReminders } from "../../src/lib/tax-reminders";
import { profileSectionSchemas } from "../../src/lib/billing-validation";
import { audienceDescription, registrationConfirmation, supportedAudience } from "../../src/lib/registration";

test("both languages distinguish the professional scope from general self-employment", () => {
  const en = translator("en");
  const de = translator("de");
  for (const message of [audienceDescription, supportedAudience] as const) {
    assert.match(en(message), /Freiberufler in Germany.*EÜR/);
    assert.match(de(message), /Freiberufler in Deutschland.*EÜR/);
  }
  assert.match(en(supportedAudience), /Commercial activities .*corporations are not supported/);
  assert.match(de(supportedAudience), /Gewerbliche Tätigkeiten und Kapitalgesellschaften werden nicht unterstützt/);
  assert.match(en(registrationConfirmation), /I confirm.*Freiberufler in Germany.*EÜR/);
  assert.match(de(registrationConfirmation), /Ich bestätige.*Deutschland freiberuflich.*EÜR/);
});

test("a practice name cannot replace the professional's full name in either language", () => {
  const result = profileSectionSchemas.details.safeParse({
    legalName: " ", tradingName: "Example Studio", email: "", phone: "",
    addressLine1: "", addressLine2: "", postalCode: "", city: "", countryCode: "DE",
  });
  assert.ok(!result.success);
  const [issue] = result.error.issues;
  assert.deepEqual(issue.path, ["legalName"]);
  assert.equal(errorMessage("en", issue.message), "Enter your full legal name.");
  assert.equal(errorMessage("de", issue.message), "Gib deinen vollständigen Namen ein.");
});

test("language preference takes priority over supported browser languages", () => {
  assert.equal(resolveLocale("en", "de-DE,de;q=0.9"), "en");
  assert.equal(resolveLocale("de", "en-GB"), "de");
  assert.equal(resolveLocale(undefined, "de-AT,en;q=0.9"), "de");
  assert.equal(resolveLocale(undefined, "en;q=0.2,de-CH;q=0.8"), "de");
  assert.equal(resolveLocale("fr", "fr-FR,de;q=0.8"), "de");
  assert.equal(resolveLocale(undefined, "de;q=0,en;q=0.9"), "en");
  assert.equal(resolveLocale(undefined, "de;q=invalid,en"), "en");
  assert.equal(resolveLocale("<script>", "fr,es;q=0.5"), "en");
  assert.equal(resolveLocale(), "en");
});

test("every source message has a nonempty German translation with matching placeholders", () => {
  const placeholders = (value: string) =>
    [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  for (const [source, translation] of Object.entries(german)) {
    assert.ok(translation.trim(), source);
    assert.deepEqual(placeholders(translation), placeholders(source), source);
    assert.equal(translator("en")(source as Message), source);
    assert.equal(translator("de")(source as Message), translation);
  }
  assert.equal(
    translator("de")("Welcome back, {name}.", { name: "Home {currency}" }),
    "Willkommen zurück, Home {currency}.",
  );
});

test("display formatting changes without changing money parsing or stored units", () => {
  assert.match(formatRate(123456, "GBP", "en"), /GBP\s1,234\.56/);
  assert.match(formatRate(123456, "GBP", "de"), /1\.234,56\sGBP/);
  assert.equal(
    parseHourlyRate("1234,56", "GBP"),
    parseHourlyRate("1234.56", "GBP"),
  );
  assert.equal(
    getCountryOptions("en").find((option) => option.value === "DE")?.label,
    "Germany",
  );
  assert.equal(
    getCountryOptions("de").find((option) => option.value === "DE")?.label,
    "Deutschland",
  );
  assert.match(
    getCurrencyOptions("de").find((option) => option.value === "GBP")!.label,
    /Pfund/,
  );
  assert.equal(hours(3660, "en"), "1h 01m");
  assert.equal(hours(3660, "de"), "1 Std. 01 Min.");
});

test("errors are translated at display time, with localized validation and unknown-error fallbacks", () => {
  assert.equal(
    errorMessage("de", "Invalid email or password"),
    "Ungültige E-Mail-Adresse oder ungültiges Passwort",
  );
  assert.match(
    errorMessage(
      "de",
      "Enter a non-negative GBP rate with up to 2 decimal places.",
    ),
    /GBP.*2 Nachkommastellen/,
  );
  assert.equal(
    errorMessage("de", "Too big: expected string to have <=2000 characters"),
    "Verwende höchstens 2000 Zeichen.",
  );
  assert.equal(
    errorMessage("de", "Invalid option: expected one of MONTHLY|YEARLY"),
    "Wähle eine gültige Option.",
  );
  assert.equal(
    errorMessage("de", "Unexpected internal detail"),
    german["Something went wrong. Please check your input and try again."],
  );
});

test("German tax reminders preserve dates, selection and sources", () => {
  const date = new Date("2026-12-13T12:00:00Z");
  for (const frequency of [
    "NOT_SET",
    "MONTHLY",
    "QUARTERLY",
    "YEARLY",
  ] as const) {
    const english = nextTaxReminders(date, frequency, "en");
    const translated = nextTaxReminders(date, frequency, "de");
    assert.deepEqual(
      translated.map(({ id, date, source }) => ({ id, date, source })),
      english.map(({ id, date, source }) => ({ id, date, source })),
    );
    translated.forEach((reminder, index) => {
      assert.notEqual(reminder.title, english[index].title);
      assert.notEqual(reminder.detail, english[index].detail);
    });
  }
  assert.match(
    nextTaxReminders(date, "MONTHLY", "de")[0].detail,
    /Dezember 2026/,
  );
});

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(directory, entry.name))
      : [join(directory, entry.name)],
  );
}

test("UI text and accessible labels use the bilingual catalogue", () => {
  const literalExceptions = new Set([
    "Freiberio",
    "freiberio.de",
    "English",
    "Deutsch",
    "you@example.com",
    "client@example.com",
  ]);
  const failures: string[] = [];
  for (const file of [...files("src/components"), ...files("src/app")].filter(
    (file) => file.endsWith(".tsx"),
  )) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const check = (node: ts.Node) => {
      let text: string | undefined;
      if (ts.isJsxText(node)) text = node.text.replace(/\s+/g, " ").trim();
      if (
        ts.isJsxAttribute(node) &&
        [
          "aria-label",
          "title",
          "placeholder",
          "label",
          "text",
          "note",
        ].includes(node.name.getText(source)) &&
        node.initializer &&
        ts.isStringLiteral(node.initializer)
      )
        text = node.initializer.text;
      if (text && /[a-zA-Z]/.test(text) && !literalExceptions.has(text))
        failures.push(`${file}: ${text}`);
      ts.forEachChild(node, check);
    };
    check(source);
  }
  assert.deepEqual(
    failures,
    [],
    "Route new visible text through useLanguage().t() or translator(locale).",
  );
});

test("application errors and notices have German catalogue entries", () => {
  const failures: string[] = [];
  for (const file of [
    ...files("src/components"),
    ...files("src/app/api"),
    ...files("src/lib"),
  ].filter((file) => /\.tsx?$/.test(file) && file !== "src/lib/db.ts")) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    function check(node: ts.Node) {
      const literal =
        ts.isCallExpression(node) || ts.isNewExpression(node)
          ? [
              "Error",
              "invalid",
              "setError",
              "setNotice",
              "setEntriesError",
            ].includes(node.expression.getText(source))
            ? node.arguments?.[0]
            : undefined
          : ts.isPropertyAssignment(node) &&
              ["error", "message"].includes(node.name.getText(source))
            ? node.initializer
            : undefined;
      if (
        literal &&
        ts.isStringLiteral(literal) &&
        literal.text &&
        !literal.text.endsWith("Provider is missing.") &&
        !Object.hasOwn(german, literal.text)
      )
        failures.push(`${file}: ${literal.text}`);
      ts.forEachChild(node, check);
    }
    check(source);
  }
  assert.deepEqual(
    failures,
    [],
    "Add a German translation for new application messages.",
  );
});
