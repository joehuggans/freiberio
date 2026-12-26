/**
 * @file Controls shared by Bank, Expenses and Taxes. Save through the local vault
 * dispatcher. Public BMF reference data uses a separate network request. See
 * docs/accounting.md.
 */

"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { ArrowLeftRight } from "lucide-react";
import { workspaceRequest } from "@/lib/vault/client";
import { parseInteractiveAmount } from "@/lib/bank";
import { type VatFrequency, type CurrencyCode, currencyDigits, rateInput } from "@/lib/billing";
import { type Valuation, type Rates, rateSchema, euros, unitsForOneEuro, valuationRateInput } from "@/lib/exchange";
import { useLanguage } from "./language-provider";
import { TermHelp } from "./term-help";
import { formatVatPeriod } from "@/lib/vat-period";
import { exitDrawer, type DrawerRef } from "./dialog";
import { useNavigationGuard, useUnsavedChanges } from "./navigation";
import type { Message } from "@/lib/i18n";
import { undoConflict, type BankSaveResult } from "@/lib/ledger";
import { reportingRules } from "@/lib/tax-rules";
import type { Field } from "@/lib/accounting";

/**
 * Keep a readable preview before confirmation, without repeating the same VAT entry
 * on both the periodic and annual forms.
 */
export function PostingEstimate({ entries, frequency }: { entries: Field[]; frequency: VatFrequency }) {
  const { t, formatRate, formatDay, dateLocale } = useLanguage();
  if (!entries.length) return null;
  return (
    <details className="posting-estimate">
      <summary>{t("How this affects your taxes")}</summary>
      {entries
        .filter((p) => p.form !== "USt 2 A")
        .map((p, index) => (
          <div className="finance-total" key={index}>
            <span>
              {t(p.difference ? "Exchange difference" : reportingRules.fieldDescription(p))} ·{" "}
              {p.form === "UStVA" ? formatVatPeriod(p.date, frequency, dateLocale) : formatDay(p.date)}
            </span>
            <strong>{formatRate(p.amount, "EUR")}</strong>
          </div>
        ))}
    </details>
  );
}

/**
 * Turn a known reporting blocker into a next step. Leave other reason keys intact for
 * the translation catalogue.
 */
export function reviewMessage(reason: Message): Message {
  switch (reason) {
    case "Missing evidence":
      return "Upload a receipt or confirm an external reference.";
    case "Check the tax treatment.":
      return "Verify this treatment separately. Automatic reporting is unavailable.";
    case "Awaiting confirmation":
      return "Review and confirm this record to include it.";
    case "Check partial input VAT entitlement.":
      return "Partial VAT entitlement requires separate reporting. Check entitlement under advanced settings.";
    case "Review the year-end allocation for recurring payments.":
      return "For regular payments near New Year, check the due date and the period covered. Freiberio can’t assign the EÜR year automatically here.";
    case "Review the asset, business use and depreciation.":
      return "Check the asset name, acquisition date and depreciation. Mixed-use and reverse charge assets require separate reporting.";
    case "Check the document, supply date, receipt date and VAT period.":
      return "Check the invoice and VAT entitlement. Confirm the supply date, invoice receipt date and VAT reporting period under Tax details.";
    case "Check advance payments separately.":
      return "Check the payment and service dates. Report advance payments separately.";
    case "Check your VAT status.":
      return "Choose your VAT status under advanced settings. Other exemptions require separate reporting.";
    case "No verified rules for this tax year.":
      return "Only 2026 is supported. Check the dates and report other years separately.";
    default:
      return reason;
  }
}

/**
 * Collect the user's assessment of recurring payments near year end. See the 2026
 * timing rules in docs/accounting.md.
 */
export function YearEndCheck({
  date, checked, onChange, fee = false, paymentDate = date,
}: {
  date: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  fee?: boolean;
  paymentDate?: string;
}) {
  const { t, formatDay } = useLanguage();
  const id = useId();
  return (
    <section className="year-end-check review-check" aria-labelledby={id}>
      <strong id={id}>{t("Ten-day rule · {date}", { date: formatDay(date) })}</strong>
      <p>{t("Regular payments made from 22 December to 10 January can belong to a different EÜR year. The due date and the period covered matter.")}</p>
      <label className="inline-check">
        <input type="checkbox" checked={checked} aria-describedby={id + "-help"}
          onChange={(ev) => onChange(ev.target.checked)} />
        {t(fee
          ? "This fee was charged only for this conversion"
          : "This payment wasn’t due on a regular schedule")}
      </label>
      <small id={id + "-help"} aria-live="polite">
        {checked
          ? t(fee
            ? "The fee will count as an expense in your {year} EÜR."
            : "The payment will count as income in your {year} EÜR.",
            { year: paymentDate.slice(0, 4) })
          : t(fee
            ? "Tick this for a charge per conversion, even if you exchange money often. Leave it unchecked for a monthly fee or if you’re unsure."
            : "An individual job can qualify even for a repeat client. For a monthly retainer or if you’re unsure, leave this unchecked and check the due date and the period covered.")}
      </small>
    </section>
  );
}

export type Actions = {
  drawer: DrawerRef;
  toolbar?: React.ReactNode;
  guard: (leave: () => void) => void;
  dismiss: (leave: () => void) => void;
  skip?: () => void;
  busy: boolean;
  error: string;
  close: () => void;
  save: (request: object, receipts?: File[]) => Promise<void>;
};

/**
 * Own the current drawer's pending edits, save state and discard prompt. Let the
 * caller decide which record to show after a save.
 */
export function useFinance(
  refresh: () => Promise<void>,
  close: (saved?: BankSaveResult) => void,
) {
  const drawer = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState<() => void>();
  const { hasChanges } = useNavigationGuard();
  function guard(leave: () => void) {
    if (busy || drawer.current?.inert) return;
    if (hasChanges()) setPending(() => leave);
    else leave();
  }
  function dismiss(leave: () => void) {
    guard(() => void exitDrawer(drawer, leave));
  }
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");

  /**
   * Pass receipt files separately from the bank command. Refresh after an Undo
   * conflict and surface the error in the drawer. A successful save also signals
   * other tabs.
   */
  async function save(request: object, receipts?: File[]) {
    if (busy || drawer.current?.inert) return;
    setBusy(true);
    setError("");
    try {
      const response = await workspaceRequest("/api/bank", {
        method: "POST",
        body: JSON.stringify(request),
        receipts,
      });
      if (!response.ok) {
        if (
          response.status === 409 &&
          "action" in request &&
          request.action === "undo"
        ) {
          await refresh();
          throw new Error(undoConflict);
        }
        throw new Error((await response.json()).error);
      }
      const saved = await response.json();
      try {
        localStorage.setItem("freiberio-refresh", String(Date.now()));
      } catch {}
      // Keep the current dialog mounted until the new ledger is ready.
      try {
        await refresh();
      } finally {
        await exitDrawer(drawer, () => close(saved));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save.");
    } finally {
      setBusy(false);
    }
  }
  return {
    drawer,
    busy,
    error,
    save,
    clearError: () => setError(""),
    guard,
    dismiss,
    discard: pending && {
      onKeep: () => setPending(undefined),
      onDiscard: () => {
        setPending(undefined);
        pending();
      },
    },
    close() {
      dismiss(() => {
        setError("");
        close();
      });
    },
  };
}

/**
 * Native validity blocks form submission. Also let an expense's footer know about
 * invalid text that has no representation in the numeric draft.
 */
export const InvalidAmounts = createContext<React.Dispatch<
  React.SetStateAction<number>
> | null>(null);

/**
 * Keep editable text separate from the last valid minor-unit value. Report invalid
 * input to the form even when no new numeric value can be emitted.
 */
export function Money({
  label,
  currency,
  value,
  set,
  optional,
  onValidityChange,
  describedBy,
  disabled,
  percent = false,
  positive = false,
  maximum,
}: {
  label: string;
  currency: CurrencyCode;
  onValidityChange?: (valid: boolean) => void;
  describedBy?: string;
  disabled?: boolean;
  percent?: boolean;
  positive?: boolean;
  maximum?: number;
} & (
  | { optional?: false; value: number; set: (n: number) => void }
  | { optional: true; value: number | null; set: (n: number | null) => void }
)) {
  const [draft, setDraft] = useState<string | null>(null);
  const hintId = useId();
  const { t, locale, dateLocale, formatCurrency } = useLanguage();
  const formatted = rateInput(value, currency);
  const parse = (s: string) =>
    parseInteractiveAmount(s, currency, percent ? "percent" : "amount");
  const parsed = draft === null ? value : parse(draft);
  const excess =
    maximum !== undefined && parsed !== null ? parsed - maximum : 0;
  const valid =
    excess <= 0 &&
    (draft === null ||
      (optional && !draft.trim()) ||
      (parsed !== null && (!positive || parsed > 0)));
  // A gross/net switch can change the displayed value without a blur. Only
  // replace a valid draft, so a change of basis cannot erase a format error.
  if (valid && parsed !== value) setDraft(null);
  // Invalid text lives only in this control until it can be parsed.
  useUnsavedChanges(!valid && !disabled, t("Discard unsaved changes?"));
  const countInvalid = useContext(InvalidAmounts);
  useEffect(() => {
    if (valid || disabled || !countInvalid) return;
    countInvalid((n) => n + 1);
    return () => countInvalid((n) => n - 1);
  }, [countInvalid, disabled, valid]);
  const hint = valid
    ? ""
    : maximum !== undefined && excess > 0
      ? t("Maximum {maximum}. Reduce by {excess}.", {
          maximum: formatCurrency(maximum, currency),
          excess: formatCurrency(excess, currency),
        })
      : maximum !== undefined && (!draft?.trim() || parsed === 0)
        ? t(
            "Enter a positive amount. Use Remove personal allocation to clear it.",
          )
        : positive && parsed === 0
          ? t("Check the expense amount.")
          : percent
            ? t(
                "Enter a percentage from 0 to 100 with up to two decimal places.",
              )
            : t("Enter a non-negative amount such as {example}.", {
                example: new Intl.NumberFormat(dateLocale, {
                  minimumFractionDigits: currencyDigits(currency),
                  maximumFractionDigits: currencyDigits(currency),
                }).format(1234.56),
              });
  return (
    <label>
      {label}
      <input
        required={!optional}
        disabled={disabled}
        inputMode="decimal"
        value={
          draft ??
          (positive && !value
            ? ""
            : locale === "de"
              ? formatted.replace(".", ",")
              : formatted)
        }
        aria-label={label}
        aria-invalid={!valid}
        aria-describedby={valid ? describedBy : hintId}
        ref={(input) => {
          input?.setCustomValidity(hint);
        }}
        onBlur={() => {
          if (valid) setDraft(null);
        }}
        onChange={(event) => {
          const s = event.target.value;
          setDraft(s);
          const parsed = parse(s);
          if (parsed !== null) set(parsed);
          else if (optional && !s.trim()) set(null);
          onValidityChange?.(
            (parsed !== null &&
              (!positive || parsed > 0) &&
              (maximum === undefined || parsed <= maximum)) ||
              (!!optional && !s.trim()),
          );
        }}
      />
      {!valid && (
        <small className="posting-warning" role="alert" id={hintId}>
          {hint}
        </small>
      )}
    </label>
  );
}

/**
 * Fetch the public rate table for non-EUR inputs. The currency stays local and
 * missing suggestions leave manual entry available.
 */
export function useVatRates(currency: CurrencyCode | null) {
  const [rates, setRates] = useState<Rates>({});
  useEffect(() => {
    if (!currency || currency === "EUR") return;
    const controller = new AbortController();
    void fetch("/api/reference/vat-rates", { signal: controller.signal })
      .then((r) => r.json())
      .then(setRates)
      .catch(() => {});
    return () => controller.abort();
  }, [currency]);
  return rates;
}

/**
 * Edit values by reporting purpose. A payment and its VAT event can use different
 * amounts or dates, even on the same record.
 */
export function Valuations({
  currency,
  date,
  amount,
  values,
  set,
  assets = false,
  vatDate,
  vatAmount = amount,
  review,
  required = false,
}: {
  currency: CurrencyCode;
  date: string;
  amount: number;
  values: Valuation[];
  set: (v: Valuation[]) => void;
  assets?: boolean;
  vatDate?: string;
  vatAmount?: number;
  review?: { rates: Rates; suggestions: Valuation[] };
  required?: boolean;
}) {
  const { t, formatRate, dateLocale, formatDay } = useLanguage();
  const [editing, setEditing] = useState<Partial<Record<Valuation["purpose"], boolean>>>({});
  const inputId = useId();
  const [directions, setDirections] =
    useState<Partial<Record<Valuation["purpose"], Valuation["direction"]>>>({});
  const fetched = useVatRates(review ? null : currency);
  const rates = review?.rates ?? fetched;
  if (currency === "EUR") return null;
  const purposes: Valuation["purpose"][] = assets
    ? ["vat", "income", "asset"]
    : ["vat", "income"];
  return (
    <div className="finance-stack">
      {purposes.map((purpose) => {
        const explicit = values.find((v) => v.purpose === purpose);
        const suggestion = review?.suggestions.find((v) => v.purpose === purpose);
        const value = explicit ?? suggestion;
        const day =
          value?.date ?? (purpose === "vat" && vatDate ? vatDate : date);
        const official = rates[day.slice(0, 7) + "-" + currency];
        const direction = directions[purpose] ?? (review ? "unitsPerEur" : value?.direction ?? "eurPerUnit");
        const from = direction === "unitsPerEur" ? "EUR" : currency;
        const to = direction === "unitsPerEur" ? currency : "EUR";
        const inverse = !!value?.rate && direction !== value.direction;
        const input = inputId + "-" + purpose;
        function display(next: Valuation["direction"] | undefined) {
          setDirections((current) => ({ ...current, [purpose]: next }));
        }
        function update(changes: Partial<Valuation>) {
          if (review) setEditing((current) => ({ ...current, [purpose]: true }));
          set([
            ...values.filter((v) => v.purpose !== purpose),
            {
              purpose,
              direction,
              currency,
              date: day,
              rate: "",
              source: "",
              ...value,
              ...changes,
            },
          ]);
        }
        const labels = {
          vat: "VAT valuation",
          income: "EÜR valuation",
          asset: "Asset valuation",
          bank: "Exchange rate",
        } as const;
        let preview = "";
        if (value && rateSchema.safeParse(value.rate).success) {
          try {
            preview = formatRate(
              euros(purpose === "vat" ? vatAmount : amount, value),
              "EUR",
            );
          } catch {}
        }
        const wrongDay = value && review && (purpose === "vat"
          ? value.date.slice(0, 7) !== vatDate?.slice(0, 7) : value.date !== date);
        const incomplete = !preview || !value?.date || !value.source.trim() || wrongDay;
        const showQuote = review && value && !incomplete && !editing[purpose];
        const editor = (
          <details
            key={purpose}
            className={review ? "sale-valuation" : undefined}
            open={review ? !!incomplete || !!editing[purpose] : required || (!!value && (!preview || !value.source.trim()))}
            onToggle={review ? (event) => {
              if (!event.currentTarget.open && editing[purpose])
                setEditing((current) => ({ ...current, [purpose]: false }));
            } : undefined}
          >
            <summary>
              {t(labels[purpose])} · {preview || t("Not set yet")}
              {review && value && preview && (
                <small className="valuation-comparison">
                  {t("1 EUR ≈ {rate} {currency}", { rate: unitsForOneEuro(value, dateLocale), currency })}
                </small>
              )}
              {review && value && !incomplete && (
                <small>
                  {explicit ? value.source : purpose === "vat"
                    ? t("Suggested using the BMF monthly rate · {month}", {
                        month: formatVatPeriod(day, "MONTHLY", dateLocale).replace(" ", "\u00a0"),
                      })
                    : t("Suggested from the same-day conversion before fees")}
                </small>
              )}
            </summary>
            {required && (
              <p>
                {t(
                  purpose === "vat"
                    ? "Use the applicable BMF monthly rate or an authorised documented rate."
                    : "Use the documented EUR value when the funds first became available.",
                )}
              </p>
            )}
            {showQuote ? (
              <div className="finance-total valuation-source">
                <span>{t("Valuation date")} · {formatDay(day)}</span>
                <button type="button" className="expense-link"
                  onClick={() => setEditing((current) => ({ ...current, [purpose]: true }))}>
                  {t("Edit rate")}
                </button>
              </div>
            ) : (
              <>
                <div className="finance-grid">
                  <label>
                    {t("Valuation date")}
                    <input
                      type="date"
                      required={!!value}
                      value={day}
                      onChange={(e) =>
                        update({ date: e.target.value, source: "", rate: "", direction })
                      }
                    />
                  </label>
                  {purpose === "vat" && (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={!official}
                      onClick={() => {
                        display("unitsPerEur");
                        update({
                          rate: official,
                          direction: "unitsPerEur",
                          source: "BMF " + day.slice(0, 7),
                        });
                      }}
                    >
                      {official
                        ? "BMF · 1 EUR = " + official + " " + currency
                        : t("No published rate available")}
                    </button>
                  )}
                  <div className="rate-equation">
                    <div className="finance-total">
                      <label htmlFor={input}>{t("Exchange rate")}</label>
                      <button
                        type="button"
                        className="expense-link"
                        disabled={!!value?.rate && !rateSchema.safeParse(value.rate).success}
                        onClick={() => display(direction === "unitsPerEur" ? "eurPerUnit" : "unitsPerEur")}
                      >
                        <ArrowLeftRight size={15} aria-hidden />
                        {t("Swap currencies")}
                      </button>
                    </div>
                    <div className="rate-equation-line">
                      <span>1 {from} {inverse ? "≈" : "="}</span>
                      <input
                        id={input}
                        aria-describedby={input + "-hint"}
                        required={!!value}
                        inputMode="decimal"
                        value={valuationRateInput(value, direction, dateLocale)}
                        onChange={(e) =>
                          update({
                            direction,
                            rate: e.target.value.replace(",", "."),
                            source: (review && !explicit) || value?.source.startsWith("BMF ")
                              ? ""
                              : (value?.source ?? ""),
                          })
                        }
                      />
                      <span>{to}</span>
                    </div>
                    <small id={input + "-hint"} aria-live="polite">
                      {t("Enter how many {to} equal 1 {from}.", { from, to })}{" "}
                      {inverse
                        ? t("This display is rounded. The original rate is still used until you edit it.")
                        : t("If your source starts with 1 {to}, swap the currencies.", { to })}
                    </small>
                  </div>
                  <label>
                    {t("Rate source")}
                    <input
                      required={!!value}
                      maxLength={240}
                      value={value?.source ?? ""}
                      onChange={(e) => update({ source: e.target.value })}
                    />
                  </label>
                  {value && (!preview || !value.source.trim() || !value.date) && (
                    <small className="posting-warning">
                      {t("Check the amount and rate.")}
                    </small>
                  )}
                  {explicit && (
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => {
                        display(undefined);
                        set(values.filter((v) => v !== value));
                      }}
                    >
                      {t(suggestion ? "Use suggested rate" : "Clear")}
                    </button>
                  )}
                </div>
              </>
            )}
          </details>
        );
        if (!review || (purpose !== "vat" && purpose !== "income")) return editor;
        return (
          <div className="valuation-with-help" key={purpose}>
            {editor}
            <TermHelp term={purpose === "vat" ? "vatValuation" : "incomeValuation"} />
          </div>
        );
      })}
    </div>
  );
}
