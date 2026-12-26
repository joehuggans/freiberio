/**
 * @file Present the two supported languages by their own names. LanguageProvider
 * persists the selection and updates server text. See docs/translations.md.
 */

"use client";

import { isLocale, type Locale } from "@/lib/i18n";
import { useLanguage } from "./language-provider";
import { SelectField } from "./select-field";

/** Inline flags render consistently even on devices without emoji flag glyphs. */
function Flag({ language }: { language: Locale }) {
  return language === "de" ? (
    <svg aria-hidden="true" viewBox="0 0 30 18">
      <path fill="#111" d="M0 0h30v6H0z" />
      <path fill="#dd0000" d="M0 6h30v6H0z" />
      <path fill="#ffce00" d="M0 12h30v6H0z" />
    </svg>
  ) : (
    <svg aria-hidden="true" viewBox="0 0 30 18">
      <path fill="#012169" d="M0 0h30v18H0z" />
      <path stroke="white" strokeWidth="3.6" d="M0 0l30 18M0 18L30 0" />
      <path
        fill="#c8102e"
        d="M0 0l15 9h-2.33L0 1.4zM30 18L15 9h2.33L30 16.6zM0 18l15-9h2.33l-15 9zM30 0L15 9h-2.33l15-9z"
      />
      <path stroke="white" strokeWidth="6" d="M0 9h30M15 0v18" />
      <path stroke="#c8102e" strokeWidth="3.6" d="M0 9h30M15 0v18" />
    </svg>
  );
}

const languages = (["en", "de"] as const).map((value) => {
  const label = value === "de" ? "Deutsch" : "English";
  return {
    value,
    label,
    labelContent: (
      <span className="language-option" lang={value}>
        <Flag language={value} />
        {label}
      </span>
    ),
  };
});

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useLanguage();
  return (
    <SelectField
      className="language-switcher"
      aria-label={t("Language")}
      options={languages}
      value={locale}
      onChange={(value) => {
        if (isLocale(value)) setLocale(value);
      }}
    />
  );
}
