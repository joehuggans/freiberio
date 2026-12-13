"use client";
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
  currencyOptions,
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
    void fetch("/api/business-profile", {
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
            <p className="error-message">{error}</p>
            <button
              className="button secondary"
              onClick={() => setRetry((v) => v + 1)}
            >
              Try again
            </button>
          </>
        ) : (
          "Loading business profile…"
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
          const response = await fetch("/api/business-profile", {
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
          {error}
        </div>
      )}
      <div className="profile-grid">
        <fieldset className="profile-card" disabled={busy}>
          <legend>
            <Building2 size={19} />
            Business details
          </legend>
          {field(
            "legalName",
            "Full legal name / registered business name",
            200,
            { required: true, autoComplete: "organization" },
          )}
          {field("tradingName", "Trading name (optional)", 200)}
          <div className="form-two">
            {field("email", "Business email (optional)", 254, {
              type: "email",
              autoComplete: "email",
            })}
            {field("phone", "Phone (optional)", 50, {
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
              Billing defaults
            </legend>
            <label>
              Billing currency
              <SelectField
                aria-label="Billing currency"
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
              Default for new clients and projects. Existing project currencies
              stay unchanged.
            </p>
            {field(
              "defaultHourlyRate",
              `Default hourly rate (${draft.currencyCode}, excluding VAT)`,
              13,
              { inputMode: "decimal", placeholder: "Not set" },
            )}
            <p className="field-note">
              Used when neither the project nor its client has a rate in the
              same currency. Leave blank to set rates individually.
            </p>
            {currencyChanged && (
              <p className="field-note" role="status">
                Currency changed. Re-enter your rate; no currency conversion has
                been applied.
              </p>
            )}
            {field("paymentTermsDays", "Payment due within (days)", 3, {
              type: "number",
              min: 0,
              max: 365,
              step: 1,
              required: true,
            })}
            <p className="field-note">0 means due on receipt.</p>
          </fieldset>
          <fieldset className="profile-card" disabled={busy}>
            <legend>
              <ReceiptText size={19} />
              Tax details
            </legend>
            <label>
              VAT status
              <SelectField
                aria-label="VAT status"
                options={vatStatusOptions}
                value={draft.vatStatus}
                disabled={busy}
                onChange={(value) =>
                  change("vatStatus", value as Draft["vatStatus"])
                }
              />
            </label>
            <p className="field-note">
              Your business status. The VAT treatment of each invoice will be
              set separately.
            </p>
            <label>
              VAT frequency
              <SelectField
                aria-label="VAT frequency"
                options={vatFrequencyOptions}
                value={draft.vatFrequency}
                disabled={busy}
                onChange={(value) =>
                  change("vatFrequency", value as Draft["vatFrequency"])
                }
              />
            </label>
            <p className="field-note">
              Choose your filing frequency to include VAT in your homepage tax
              date reminders.
            </p>
            {field("taxNumber", "Tax number (Steuernummer, optional)", 50)}
            {field("vatId", "VAT ID (USt-IdNr., optional)", 50)}
          </fieldset>
        </div>
        <fieldset className="profile-card profile-payment" disabled={busy}>
          <legend>
            <CreditCard size={19} />
            Payment details
          </legend>
          <p className="field-note">
            Optional account details to show on future invoices.
          </p>
          {field("accountHolder", "Account holder", 200)}
          <div className="form-two">
            {field("iban", "IBAN", 50, {
              autoCapitalize: "characters",
              spellCheck: false,
            })}
            {field("bic", "BIC / SWIFT (optional)", 20, {
              autoCapitalize: "characters",
              spellCheck: false,
            })}
          </div>
        </fieldset>
      </div>
      <footer className="profile-actions">
        <span role="status">
          {busy ? (
            "Saving…"
          ) : saved ? (
            <>
              <Check size={16} />
              Business profile saved
            </>
          ) : dirty ? (
            "Unsaved changes"
          ) : (
            ""
          )}
        </span>
        <button className="button primary" disabled={busy || !dirty}>
          {busy ? "Saving…" : "Save business profile"}
        </button>
      </footer>
    </form>
  );
}
