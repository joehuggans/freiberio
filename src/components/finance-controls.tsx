"use client";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { workspaceRequest } from "@/lib/vault/client";
import { parseInteractiveAmount } from "@/lib/bank";
import { type CurrencyCode, currencyDigits, rateInput } from "@/lib/billing";
import { type Valuation, type Rates, rateSchema, euros } from "@/lib/exchange";
import { useLanguage } from "./language-provider";
import { Dialog, exitDrawer, type DrawerRef } from "./dialog";
import { useNavigationGuard, useUnsavedChanges } from "./navigation";
import type { Message } from "@/lib/i18n";
import { undoConflict, type BankSaveResult } from "@/lib/ledger";
import { fieldDescription } from "@/lib/rules-2026";
import type { Field } from "@/lib/accounting";

// Keep a readable preview before confirmation, without repeating the same
// VAT entry on both the periodic and annual forms.
export function PostingEstimate({ entries }: { entries: Field[] }) {
  const { t, formatRate, formatDay } = useLanguage();
  if (!entries.length) return null;
  return (
    <details className="posting-estimate">
      <summary>{t("View estimated entries")}</summary>
      {entries
        .filter((p) => p.form !== "USt 2 A")
        .map((p, index) => (
          <div className="finance-total" key={index}>
            <span>
              {t(p.difference ? "Exchange difference" : fieldDescription(p))} ·{" "}
              {formatDay(p.date)}
            </span>
            <strong>{formatRate(p.amount, "EUR")}</strong>
          </div>
        ))}
    </details>
  );
}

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
      return "Payments from 22 December to 10 January require separate review for the ten-day rule. Report them separately.";
    case "Review the asset, business use and depreciation.":
      return "Check the asset name, acquisition date and depreciation. Mixed-use and reverse charge assets require separate reporting.";
    case "Check the document, supply date, receipt date and VAT period.":
      return "Check the invoice and entitlement, then confirm the supply, invoice receipt and VAT dates under additional information.";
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
export function useFinance(
  refresh: () => Promise<void>,
  close: (saved?: BankSaveResult) => void,
) {
  const { t } = useLanguage();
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
    discard: pending && (
      <Dialog
        title={t("Discard changes?")}
        onClose={() => setPending(undefined)}
      >
        <div className="modal-footer">
          <button
            type="button"
            className="button secondary"
            data-initial-focus
            onClick={() => setPending(undefined)}
          >
            {t("Keep editing")}
          </button>
          <button
            type="button"
            className="button danger"
            onClick={() => {
              setPending(undefined);
              pending();
            }}
          >
            {t("Discard changes")}
          </button>
        </div>
      </Dialog>
    ),
    close() {
      dismiss(() => {
        setError("");
        close();
      });
    },
  };
}
// Native validity blocks form submission. Also let an expense's footer know
// about invalid text that has no representation in the numeric draft.
export const InvalidAmounts = createContext<React.Dispatch<
  React.SetStateAction<number>
> | null>(null);
export function Money({
  label,
  currency,
  value,
  set,
  optional,
  onValidityChange,
  disabled,
  percent = false,
  positive = false,
  maximum,
}: {
  label: string;
  currency: CurrencyCode;
  onValidityChange?: (valid: boolean) => void;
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
        aria-describedby={valid ? undefined : hintId}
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
export function Valuations({
  currency,
  date,
  amount,
  values,
  set,
  assets = false,
  vatDate,
  vatAmount = amount,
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
  required?: boolean;
}) {
  const { t, formatRate } = useLanguage();
  const [rates, setRates] = useState<Rates>({});
  useEffect(() => {
    if (currency === "EUR") return;
    const controller = new AbortController();
    void fetch("/api/reference/vat-rates", { signal: controller.signal })
      .then((r) => r.json())
      .then(setRates)
      .catch(() => {});
    return () => controller.abort();
  }, [currency]);
  if (currency === "EUR") return null;
  const purposes: Valuation["purpose"][] = assets
    ? ["vat", "income", "asset"]
    : ["vat", "income"];
  return (
    <div className="finance-stack">
      {purposes.map((purpose) => {
        const value = values.find((v) => v.purpose === purpose);
        const day =
          value?.date ?? (purpose === "vat" && vatDate ? vatDate : date);
        const official = rates[day.slice(0, 7) + "-" + currency];
        function update(changes: Partial<Valuation>) {
          set([
            ...values.filter((v) => v.purpose !== purpose),
            {
              purpose,
              direction: "eurPerUnit",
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
        return (
          <details
            key={purpose}
            open={required || (!!value && (!preview || !value.source.trim()))}
          >
            <summary>
              {t(labels[purpose])} · {preview || t("Not set yet")}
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
            <div className="finance-grid">
              <label>
                {t("Valuation date")}
                <input
                  type="date"
                  required={!!value}
                  value={day}
                  onChange={(e) =>
                    update({ date: e.target.value, source: "", rate: "" })
                  }
                />
              </label>
              {purpose === "vat" && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={!official}
                  onClick={() =>
                    update({
                      rate: official,
                      direction: "unitsPerEur",
                      source: "BMF " + day.slice(0, 7),
                    })
                  }
                >
                  {official
                    ? "BMF · 1 EUR = " + official + " " + currency
                    : t("No published rate available")}
                </button>
              )}
              <label>
                {t("Rate direction")}
                <select
                  value={value?.direction ?? "eurPerUnit"}
                  onChange={(e) =>
                    update({
                      direction: e.target.value as Valuation["direction"],
                      source: "",
                      rate: "",
                    })
                  }
                >
                  <option value="eurPerUnit">{"EUR / " + currency}</option>
                  <option value="unitsPerEur">{currency + " / EUR"}</option>
                </select>
              </label>
              <label>
                {t("Exchange rate")}
                <input
                  required={!!value}
                  inputMode="decimal"
                  value={value?.rate ?? ""}
                  onChange={(e) =>
                    update({
                      rate: e.target.value.replace(",", "."),
                      source: value?.source.startsWith("BMF ")
                        ? ""
                        : (value?.source ?? ""),
                    })
                  }
                />
              </label>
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
              {value && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => set(values.filter((v) => v !== value))}
                >
                  {t("Clear")}
                </button>
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}
