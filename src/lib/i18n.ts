/**
 * @file Typed translations for both browser and server. Message keys belong to the
 * application. Preserve user content and stored document text verbatim. See
 * docs/translations.md.
 */

import german from "./messages/de.json";

// English source messages are the keys. Adding UI copy requires its German
// translation at compile time. Freiberio supports exactly these two languages.
export type Locale = "en" | "de";
export type Message = keyof typeof german;

export const localeCookie = "freiberio-language";

export const intlLocale = (locale: Locale) =>
  locale === "de" ? "de-DE" : "en-GB";

export function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "de";
}

/**
 * Prefer an explicit saved language, then the highest-weight supported language in
 * Accept-Language. Fall back to English.
 */
export function resolveLocale(saved?: string, acceptLanguage = ""): Locale {
  if (isLocale(saved)) return saved;
  const preferences = acceptLanguage
    .split(",")
    .map((part) => {
      const [tag, ...parameters] = part.trim().toLowerCase().split(";");
      const quality = parameters.find((parameter) =>
        parameter.trim().startsWith("q="),
      );
      return {
        language: tag.split("-")[0],
        quality: quality ? Number(quality.trim().slice(2)) : 1,
      };
    })
    .filter(
      ({ quality }) => Number.isFinite(quality) && quality > 0 && quality <= 1,
    )
    .sort((a, b) => b.quality - a.quality);
  return (
    (preferences.find(({ language }) => isLocale(language))
      ?.language as Locale) ?? "en"
  );
}

/**
 * Bind a catalogue to the locale. Only substitute named values supplied by the caller
 * so missing placeholders remain visible.
 */
export function translator(locale: Locale) {
  return (
    message: Message,
    values: Record<string, string | number> = {},
  ): string => {
    const template = locale === "de" ? german[message] : message;
    return template.replace(/\{(\w+)\}/g, (match, key: string) =>
      Object.hasOwn(values, key) ? String(values[key]) : match,
    );
  };
}

/**
 * Only application-owned messages belong here, never names, descriptions, notes or
 * saved invoice text. Unknown errors get a localized safe fallback.
 */
export function errorMessage(locale: Locale, message: string): string {
  if (Object.hasOwn(german, message))
    return translator(locale)(message as Message);
  const rate =
    /^Enter a non-negative ([A-Z]{3}) rate with up to (\d+) decimal places\.$/.exec(
      message,
    );
  if (rate)
    return translator(locale)(
      "Enter a non-negative {currency} rate with up to {digits} decimal places.",
      { currency: rate[1], digits: rate[2] },
    );
  const length =
    /^Too (big|small): expected string to have [<>]=?(\d+) characters$/.exec(
      message,
    );
  if (length)
    return translator(locale)(
      length[1] === "big"
        ? "Use at most {count} characters."
        : "Use at least {count} characters.",
      { count: length[2] },
    );
  if (message.startsWith("Invalid option:"))
    return translator(locale)("Choose a valid option.");
  return translator(locale)(
    "Something went wrong. Please check your input and try again.",
  );
}
