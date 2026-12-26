/**
 * @file Client error boundary for route rendering. Show a translated retry action
 * without displaying the underlying exception.
 */

"use client";

import { useLanguage } from "@/components/language-provider";

export default function ErrorPage({ reset }: { reset: () => void }) {
  const { t } = useLanguage();
  return (
    <main className="error-page">
      <h1>{t("Something interrupted your workspace.")}</h1>
      <p>{t("Your saved time is still in the database. Please try again.")}</p>
      <button className="button primary" onClick={reset}>
        {t("Try again")}
      </button>
    </main>
  );
}
