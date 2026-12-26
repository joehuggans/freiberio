/**
 * @file Expose the English and German catalogue and display formats to client
 * components. The request locale seeds the first render. See docs/translations.md.
 */

"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  errorMessage,
  intlLocale,
  isLocale,
  localeCookie,
  translator,
  type Locale,
} from "@/lib/i18n";
import {
  formatRate as formatMoney,
  type CurrencyCode,
  getCountryOptions,
  getCurrencyOptions,
} from "@/lib/billing";
import { hours as formatHours } from "@/lib/types";

/**
 * Bind formatters to the display language. Format calendar-only dates in UTC so a
 * browser west of UTC cannot display the preceding day.
 */
function languageTools(locale: Locale) {
  return {
    locale,
    dateLocale: intlLocale(locale),
    formatDay: (day: string) =>
      new Date(day).toLocaleDateString(intlLocale(locale), { timeZone: "UTC" }),
    t: translator(locale),
    errorText: (message: string) => errorMessage(locale, message),
    formatRate: (minor: number, currency: CurrencyCode) =>
      formatMoney(minor, currency, locale),
    formatCurrency: (minor: number, currency: CurrencyCode) =>
      formatMoney(minor, currency, locale, "symbol"),
    hours: (seconds: number) => formatHours(seconds, locale),
    number: (value: number) =>
      new Intl.NumberFormat(intlLocale(locale), {
        maximumFractionDigits: 6,
      }).format(value),
    countryOptions: getCountryOptions(locale),
    currencyOptions: getCurrencyOptions(locale),
  };
}

const LanguageContext = createContext<
  | (ReturnType<typeof languageTools> & { setLocale: (locale: Locale) => void })
  | null
>(null);

/**
 * Keep the document language, preference cookie and server-rendered labels in sync
 * without replacing open editors.
 */
export function LanguageProvider({
  initialLocale,
  children,
}: {
  initialLocale: Locale;
  children: React.ReactNode;
}) {
  const [locale, setLanguage] = useState(initialLocale);
  const router = useRouter();
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const value = useMemo(
    () => ({
      ...languageTools(locale),
      setLocale(next: Locale) {
        if (!isLocale(next) || next === locale) return;
        document.cookie = `${localeCookie}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
        setLanguage(next);
        // Refresh server text/metadata while preserving open forms and their state.
        router.refresh();
      },
    }),
    [locale, router],
  );
  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("LanguageProvider is missing.");
  return context;
}
