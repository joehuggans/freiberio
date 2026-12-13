"use client";

import { workspaceRequest } from "@/lib/vault/client";
import { useLanguage } from "@/components/language-provider";
import { useEffect, useRef, useState } from "react";
import {
  Building2,
  CreditCard,
  ReceiptText,
  SlidersHorizontal,
  Check,
} from "lucide-react";
import type { BusinessProfile } from "@/lib/types";
import {
  rateInput,
  vatStatusOptions,
  vatFrequencyOptions,
  type CurrencyCode,
} from "@/lib/billing";
import { AddressFields } from "./billing-fields";
import { SelectField } from "./select-field";

type Draft = Omit<
  BusinessProfile,
  "defaultHourlyRateMinor" | "paymentTermsDays"
> & {
  defaultHourlyRate: string;
  paymentTermsDays: string;
};
const empty: Draft = {
  legalName: "",
  tradingName: "",
  email: "",
  phone: "",
  addressLine1: "",
  addressLine2: "",
  postalCode: "",
  city: "",
  countryCode: "DE",
  taxNumber: "",
  vatId: "",
  vatStatus: "NOT_SET",
  vatFrequency: "NOT_SET",
  accountHolder: "",
  iban: "",
  bic: "",
  currencyCode: "GBP",
  defaultHourlyRate: "",
  paymentTermsDays: "14",
};
function toDraft(profile: BusinessProfile | null): Draft {
  if (!profile) return { ...empty };
  // Whitelist form fields; do not retain server metadata in form submissions.
  const draft = { ...empty };
  for (const key of Object.keys(empty) as (keyof Draft)[]) {
    if (key !== "defaultHourlyRate" && key !== "paymentTermsDays")
      Object.assign(draft, { [key]: profile[key] });
  }
  draft.defaultHourlyRate = rateInput(
    profile.defaultHourlyRateMinor,
    profile.currencyCode,
  );
  draft.paymentTermsDays = String(profile.paymentTermsDays);
  draft.countryCode = "DE";
  return draft;
}

export function BusinessProfileForm({
  onSaved,
  onDirtyChange,
}: {
  onSaved: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { t, errorText, currencyOptions } = useLanguage();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [retry, setRetry] = useState(0);
  const [currencyChanged, setCurrencyChanged] = useState(false);
  const alert = useRef<HTMLDivElement>(null);
  const dirty = draft !== null && JSON.stringify(draft) !== baseline;

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void workspaceRequest("/api/business-profile", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401) {
          window.location.assign("/signin");
          return;
        }
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        const initial = toDraft(body.profile);
        setDraft(initial);
        setBaseline(JSON.stringify(initial));
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(
            e instanceof Error ? e.message : "Could not load your profile.",
          );
      });
    return () => controller.abort();
  }, [retry]);
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => current && { ...current, [key]: value });
    setSaved(false);
  }
  const field = (
    key: keyof Draft,
    label: string,
    maxLength: number,
    extra: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <label key={key}>
      {label}
      <input
        name={key}
        value={draft?.[key] || ""}
        maxLength={maxLength}
        onChange={(e) => change(key, e.target.value)}
        {...extra}
      />
    </label>
  );
  if (!draft)
    return (
      <div className="profile-loading" role="status">
        {error ? (
          <>
            <p className="error-message">{errorText(error)}</p>
            <button
              className="button secondary"
              onClick={() => setRetry((v) => v + 1)}
            >
              {t("Try again")}
            </button>
          </>
        ) : (
          t("Loading business profile…")
        )}
      </div>
    );

  return (
    <form
      className="business-profile"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        setSaved(false);
        try {
          const response = await workspaceRequest("/api/business-profile", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...draft,
              paymentTermsDays: Number(draft.paymentTermsDays),
            }),
          });
          if (response.status === 401) {
            window.location.assign("/signin");
            return;
          }
          const body = await response.json();
          if (!response.ok)
            throw new Error(body.error || "Could not save your profile.");
          const next = toDraft(body.profile);
          setDraft(next);
          setBaseline(JSON.stringify(next));
          setSaved(true);
          setCurrencyChanged(false);
          onDirtyChange(false);
          onSaved();
        } catch (e) {
          setError(
            e instanceof Error ? e.message : "Could not save your profile.",
          );
          requestAnimationFrame(() => alert.current?.focus());
        } finally {
          setBusy(false);
        }
      }}
    >
      {error && (
        <div className="error-message" role="alert" tabIndex={-1} ref={alert}>
          {errorText(error)}
        </div>
      )}
      <div className="profile-grid">
        <fieldset className="profile-card" disabled={busy}>
          <legend>
            <Building2 size={19} />
            {t("Business details")}
          </legend>
          {field(
            "legalName",
            t("Full legal name / registered business name"),
            200,
            { required: true, autoComplete: "organization" },
          )}
          {field("tradingName", t("Trading name (optional)"), 200)}
          <div className="form-two">
            {field("email", t("Business email (optional)"), 254, {
              type: "email",
              autoComplete: "email",
            })}
            {field("phone", t("Phone (optional)"), 50, {
              type: "tel",
              autoComplete: "tel",
            })}
          </div>
          <AddressFields
            showCountry={false}
            values={draft}
            disabled={busy}
            onChange={(key, value) => change(key, value)}
          />
        </fieldset>
        <div className="profile-stack">
          <fieldset className="profile-card" disabled={busy}>
            <legend>
              <SlidersHorizontal size={19} />
              {t("Billing defaults")}
            </legend>
            <label>
              {t("Billing currency")}
              <SelectField
                aria-label={t("Billing currency")}
                searchable
                options={currencyOptions}
                value={draft.currencyCode}
                disabled={busy}
                onChange={(value) => {
                  if (value !== draft.currencyCode) {
                    setDraft({
                      ...draft,
                      currencyCode: value as CurrencyCode,
                      defaultHourlyRate: "",
                    });
                    setCurrencyChanged(true);
                    setSaved(false);
                  }
                }}
              />
            </label>
            <p className="field-note">
              {t(
                "Default for new clients and projects. Existing project currencies stay unchanged.",
              )}
            </p>
            {field(
              "defaultHourlyRate",
              t("Default hourly rate ({currency}, excluding VAT)", {
                currency: draft.currencyCode,
              }),
              13,
              { inputMode: "decimal", placeholder: t("Not set") },
            )}
            <p className="field-note">
              {t(
                "Used when neither the project nor its client has a rate in the same currency. Leave blank to set rates individually.",
              )}
            </p>
            {currencyChanged && (
              <p className="field-note" role="status">
                {t(
                  "Currency changed. Re-enter your rate; no currency conversion has been applied.",
                )}
              </p>
            )}
            {field("paymentTermsDays", t("Payment due within (days)"), 3, {
              type: "number",
              min: 0,
              max: 365,
              step: 1,
              required: true,
            })}
            <p className="field-note">{t("0 means due on receipt.")}</p>
          </fieldset>
          <fieldset className="profile-card" disabled={busy}>
            <legend>
              <ReceiptText size={19} />
              {t("Tax details")}
            </legend>
            <label>
              {t("VAT status")}
              <SelectField
                aria-label={t("VAT status")}
                options={vatStatusOptions.map((option) => ({
                  ...option,
                  label: t(option.label),
                }))}
                value={draft.vatStatus}
                disabled={busy}
                onChange={(value) =>
                  change("vatStatus", value as Draft["vatStatus"])
                }
              />
            </label>
            <p className="field-note">
              {t(
                "Your business status. The VAT treatment of each invoice will be set separately.",
              )}
            </p>
            <label>
              {t("VAT frequency")}
              <SelectField
                aria-label={t("VAT frequency")}
                options={vatFrequencyOptions.map((option) => ({
                  ...option,
                  label: t(option.label),
                  description:
                    "description" in option ? t(option.description) : undefined,
                }))}
                value={draft.vatFrequency}
                disabled={busy}
                onChange={(value) =>
                  change("vatFrequency", value as Draft["vatFrequency"])
                }
              />
            </label>
            <p className="field-note">
              {t(
                "Choose your filing frequency to include VAT in your homepage tax date reminders.",
              )}
            </p>
            {field("taxNumber", t("Tax number (Steuernummer, optional)"), 50)}
            {field("vatId", t("VAT ID (USt-IdNr., optional)"), 50)}
          </fieldset>
        </div>
        <fieldset className="profile-card profile-payment" disabled={busy}>
          <legend>
            <CreditCard size={19} />
            {t("Payment details")}
          </legend>
          <p className="field-note">
            {t("Optional account details to show on future invoices.")}
          </p>
          {field("accountHolder", t("Account holder"), 200)}
          <div className="form-two">
            {field("iban", t("IBAN"), 50, {
              autoCapitalize: "characters",
              spellCheck: false,
            })}
            {field("bic", t("BIC / SWIFT (optional)"), 20, {
              autoCapitalize: "characters",
              spellCheck: false,
            })}
          </div>
        </fieldset>
      </div>
      <footer className="profile-actions">
        <span role="status">
          {busy ? (
            t("Saving…")
          ) : saved ? (
            <>
              <Check size={16} />
              {t("Business profile saved")}
            </>
          ) : dirty ? (
            t("Unsaved changes")
          ) : (
            ""
          )}
        </span>
        <button className="button primary" disabled={busy || !dirty}>
          {busy ? t("Saving…") : t("Save business profile")}
        </button>
      </footer>
    </form>
  );
}
