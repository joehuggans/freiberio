"use client";
import { useLanguage } from "./language-provider";
import type { summarizeImport } from "@/lib/import-history";
export function ImportSummary({
  account,
  summary,
  added,
  skipped,
  disputed,
  excluded,
}: {
  account: string;
  summary: ReturnType<typeof summarizeImport>;
  added: number;
  skipped: number;
  disputed: number;
  excluded: number;
}) {
  const { t, formatDay, formatRate } = useLanguage();
  return (
    <section className="import-summary">
      <div>
        <strong>
          {account} · {summary.currencies.join(", ")}
        </strong>
        <span>
          {formatDay(summary.first)}
          {summary.first !== summary.last && <> – {formatDay(summary.last)}</>}
        </span>
      </div>
      <div>
        <strong>{t("New transactions · {count}", { count: added })}</strong>
        <span>{t("Duplicates skipped · {count}", { count: skipped })}</span>
        {!!disputed && (
          <span>{t("Disputed · {count}", { count: disputed })}</span>
        )}
        {!!excluded && (
          <span>{t("Excluded activity · {count}", { count: excluded })}</span>
        )}
      </div>
      {summary.currencies.map((code) => {
        const total = summary.totals.find((t) => t.currencyCode === code);
        return (
          <div key={code}>
            <span>
              {t("Money in")} ·{" "}
              <strong className="bank-positive">
                {formatRate(total?.incoming ?? 0, code)}
              </strong>
            </span>
            <span>
              {t("Money out")} ·{" "}
              <strong>{formatRate(total?.outgoing ?? 0, code)}</strong>
            </span>
          </div>
        );
      })}
    </section>
  );
}
