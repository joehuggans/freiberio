/**
 * @file Shared editor for the four profile routes. The layout retains unsaved tab
 * values and each section submits only its own fields. See
 * src/lib/profile-history.ts.
 */

"use client";

import { isUnlocked, lockVault, workspaceRequest } from "@/lib/vault/client";
import { useLanguage } from "@/components/language-provider";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  emptyBusinessProfile,
  profileFieldNames,
  profileSectionSchemas,
} from "@/lib/billing-validation";
import { isProfilePath, profilePaths, type ProfileSection } from "@/lib/routes";
import { WorkspaceLink, useUnsavedChanges } from "./navigation";
import {
  Building2,
  CreditCard,
  ReceiptText,
  SlidersHorizontal,
  Check,
  ChevronRight,
} from "lucide-react";
import type { BusinessProfile } from "@/lib/types";
import {
  rateInput,
  vatStatusOptions,
  vatFrequencyOptions,
  type CurrencyCode,
} from "@/lib/billing";
import { hasSettings, profileOn, type DatedSection } from "@/lib/profile-history";
import { berlinDay, defaultNumbering } from "@/lib/invoice-number";
import { BusinessScope } from "./business-scope";
import { InvoiceSettings } from "./invoice-settings";
import { AddressFields } from "./billing-fields";
import { SelectField } from "./select-field";

type Draft = Omit<
  BusinessProfile,
  "defaultHourlyRateMinor" | "paymentTermsDays"
> & {
  defaultHourlyRate: string;
  paymentTermsDays: string;
};

function toDraft(profile: BusinessProfile | null): Draft {
  const { defaultHourlyRateMinor, ...values } = profile ?? emptyBusinessProfile;
  return {
    ...values,
    numbering: values.numbering ?? defaultNumbering,
    logo: values.logo ?? "",
    countryCode: "DE",
    defaultHourlyRate: rateInput(defaultHourlyRateMinor, values.currencyCode),
    paymentTermsDays: String(values.paymentTermsDays),
  };
}

/** Only fields owned by the selected section cross the local save boundary. */
function sectionValues(draft: Draft, section: ProfileSection): Partial<Draft> {
  return Object.fromEntries(
    profileFieldNames(section).map((key) => [key, draft[key]]),
  );
}

const sections = {
  details: {
    label: "Business details",
    save: "Save business details",
    Icon: Building2,
  },
  billing: {
    label: "Billing defaults",
    save: "Save billing defaults",
    Icon: SlidersHorizontal,
  },
  tax: { label: "Tax details", save: "Save tax details", Icon: ReceiptText },
  payment: {
    label: "Payment details",
    save: "Save payment details",
    Icon: CreditCard,
  },
} as const;
const sectionIds = Object.keys(sections) as ProfileSection[];

/**
 * Move keyboard focus among section links without activating a route or discarding a
 * draft.
 */
function moveTabFocus(event: React.KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const links = Array.from(event.currentTarget.querySelectorAll("a"));
  const index = links.indexOf(event.target as HTMLAnchorElement);
  if (index < 0) return;
  let next: number;
  switch (event.key) {
    case "ArrowUp":
      next = (index + links.length - 1) % links.length;
      break;
    case "ArrowDown":
      next = (index + 1) % links.length;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = links.length - 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  links[next].focus();
}

type Feedback = "saving" | "saved" | { error: string; field?: string };
type SectionFeedback = Partial<Record<ProfileSection, Feedback>>;

const ProfileContext = createContext<{
  draft: Draft;
  profile: BusinessProfile;
  dates: Record<DatedSection, string>;
  selectDate: (section: DatedSection, date: string) => void;
  dirtySections: ProfileSection[];
  feedback: SectionFeedback;
  currencyChanged: boolean;
  save: (section: ProfileSection) => Promise<void>;
  change: <K extends keyof Draft>(
    section: ProfileSection,
    key: K,
    value: Draft[K],
  ) => void;
} | null>(null);

/**
 * Hold draft state above the tab pages so switching sections can preserve edits,
 * validation feedback and selected effective dates.
 */
export function BusinessProfileForm({
  onSaved,
  children,
}: {
  onSaved: () => void;
  children: React.ReactNode;
}) {
  const { t, errorText } = useLanguage();
  const pathname = usePathname();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [profile, setProfile] = useState(emptyBusinessProfile);
  const [dates, setDates] = useState({ tax: "", details: "" });
  const [baseline, setBaseline] = useState(() => toDraft(null));
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<SectionFeedback>({});
  const [retry, setRetry] = useState(0);
  const [currencyChanged, setCurrencyChanged] = useState(false);
  const dirtySections = sectionIds.filter(
    (id) =>
      draft &&
      profileFieldNames(id).some((key) => draft[key] !== baseline[key]),
  );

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
        const current = body.profile ?? emptyBusinessProfile;
        setProfile(current);
        setDates({
          details: hasSettings(current, "details") ? berlinDay() : "",
          tax: hasSettings(current, "tax") ? berlinDay() : "",
        });
        const initial = toDraft(current);
        setDraft(initial);
        setBaseline(initial);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(
            e instanceof Error ? e.message : "Could not load your profile.",
          );
      });
    return () => controller.abort();
  }, [retry]);
  useUnsavedChanges(
    dirtySections.length > 0,
    t("Discard unsaved business profile changes?"),
    isProfilePath,
  );

  function change<K extends keyof Draft>(
    section: ProfileSection,
    key: K,
    value: Draft[K],
  ) {
    if (key === "currencyCode") {
      if (value === draft?.currencyCode) return;
      setCurrencyChanged(true);
    }
    setDraft(
      (current) =>
        current && {
          ...current,
          [key]: value,
          ...(key === "currencyCode" ? { defaultHourlyRate: "" } : {}),
        },
    );
    setFeedback((previous) => ({ ...previous, [section]: undefined }));
  }

  /**
   * Change the effective date for one dated section while retaining edited fields and
   * unrelated tabs.
   */
  function selectDate(section: DatedSection, date: string) {
    setDates((previous) => ({ ...previous, [section]: date }));
    setFeedback((previous) => ({ ...previous, [section]: undefined }));
    // Refresh untouched fields as of the selected date. Preserve any edits
    // already typed here, and all drafts on the other tabs.
    const values = sectionValues(toDraft(profileOn(profile, date || berlinDay())), section);
    setDraft((current) => {
      if (!current) return current;
      const untouched = profileFieldNames(section).filter((key) => current[key] === baseline[key]);
      return { ...current, ...Object.fromEntries(untouched.map((key) => [key, values[key]])) };
    });
    setBaseline((previous) => ({ ...previous, ...values }));
  }

  /**
   * Validate and save one dirty section. Only details and tax settings can carry an
   * effective date. Keep the form open with field feedback on failure.
   */
  async function save(section: ProfileSection) {
    if (
      !draft ||
      feedback[section] === "saving" ||
      !dirtySections.includes(section)
    )
      return;
    const report = (result: Feedback) =>
      setFeedback((previous) => ({ ...previous, [section]: result }));
    const effectiveFrom = section === "details" || section === "tax"
      ? dates[section] || undefined : undefined;
    const values = sectionValues(draft, section);
    const fields =
      section === "billing"
        ? {
            ...values,
            paymentTermsDays:
              draft.paymentTermsDays === ""
                ? NaN
                : Number(draft.paymentTermsDays),
          }
        : values;
    const result = profileSectionSchemas[section].safeParse(fields);
    if (!result.success) {
      const issue = result.error.issues[0];
      const field = String(issue.path[0]);
      report({
        field,
        error:
          field === "paymentTermsDays"
            ? "Enter a whole number of days from 0 to 365."
            : field === "numbering"
              ? "Use a prefix of up to 16 letters or digits, a positive number and 1 to 9 digits."
              : issue.message,
      });
      return;
    }
    report("saving");
    try {
      const response = await workspaceRequest("/api/business-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section, fields, effectiveFrom }),
      });
      if (response.status === 401) {
        window.location.assign("/signin");
        return;
      }
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error || "Could not save your profile.");
      setProfile(body.profile);
      if ((section === "tax" || section === "details") && !effectiveFrom)
        setDates((previous) => ({ ...previous, [section]: berlinDay() }));
      const saved = sectionValues(toDraft(profileOn(body.profile, effectiveFrom)), section);
      setDraft((current) => current && { ...current, ...saved });
      setBaseline((current) => ({ ...current, ...saved }));
      if (section === "billing") setCurrencyChanged(false);
      report("saved");
      onSaved();
    } catch (e) {
      report({
        error: e instanceof Error ? e.message : "Could not save your profile.",
      });
    }
  }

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
    <div className="business-profile">
      <nav
        className="profile-tabs"
        aria-label={t("Business profile sections")}
        onKeyDown={moveTabFocus}
      >
        {sectionIds.map((id) => {
          const { label, Icon } = sections[id];
          const active = pathname === profilePaths[id];
          const dirty = dirtySections.includes(id);
          return (
            <WorkspaceLink
              key={id}
              href={profilePaths[id]}
              aria-current={active ? "page" : undefined}
              aria-description={dirty ? t("Unsaved changes") : undefined}
              scroll={false}
            >
              <Icon size={18} aria-hidden="true" />
              {t(label)}
              {dirty && <span className="profile-dirty" aria-hidden="true" />}
              {active && !dirty && (
                <ChevronRight size={16} aria-hidden="true" />
              )}
            </WorkspaceLink>
          );
        })}
      </nav>
      <ProfileContext.Provider
        value={{
          draft,
          profile,
          dates,
          selectDate,
          dirtySections,
          feedback,
          change,
          save,
          currencyChanged,
        }}
      >
        {children}
      </ProfileContext.Provider>
    </div>
  );
}

/**
 * Allow a blank start date for initial settings. Require an effective date when
 * changing an already configured section.
 */
function ProfileDates({ section }: { section: DatedSection }) {
  const { t, formatDay } = useLanguage();
  const { profile, dates, selectDate } = useContext(ProfileContext)!;
  const versions = profile.history?.[section];
  const date = dates[section];
  const configured = hasSettings(profile, section);
  const today = berlinDay();
  return (
    <div className="profile-dates">
      <label>
        {t("Effective from")}
        <input type="date" name="effectiveFrom" value={date} required={configured}
          onChange={(event) => selectDate(section, event.target.value)} />
      </label>
      <p className="field-note">
        {!configured && !date
          ? t("Leave blank to use these settings for all dates.")
          : t("Changes apply from this date until the next saved change. Saved transactions and issued invoices stay as they are.")}
      </p>
      {date && date !== today && (
        <p className="field-note">
          {t("Showing settings for {date}.", { date: formatDay(date) })}{" "}
          <button type="button" className="expense-link" onClick={() => selectDate(section, today)}>
            {t("Show today’s settings")}
          </button>
        </p>
      )}
      {versions && (
        <details>
          <summary>{t("Settings history")}</summary>
          <ul>
            {versions.slice().reverse().map(({ from, values }) => (
              <li key={from ?? "baseline"}>
                {from ? (
                  <button type="button" className="expense-link"
                    onClick={() => selectDate(section, from)}>
                    {formatDay(from)}
                  </button>
                ) : <span>{t("Before the first change")}</span>}
                <span>{"vatStatus" in values
                  ? [t(vatStatusOptions.find((v) => v.value === values.vatStatus)!.label),
                    t(vatFrequencyOptions.find((v) => v.value === values.vatFrequency)!.label)].join(" · ")
                  : [values.legalName, values.addressLine1, values.city].filter(Boolean).join(" · ") || t("Not set yet")}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * Bind the current route to the shared draft. When its session owner differs from the
 * unlocked owner, lock the tab and refresh the route.
 */
export function BusinessProfileFields({
  section,
  owner,
}: {
  section: ProfileSection;
  owner: string;
}) {
  const { t, errorText, currencyOptions } = useLanguage();
  const router = useRouter();
  // The shared layout can outlive the account session that opened it.
  const sameOwner = isUnlocked(owner);
  useEffect(() => {
    if (!sameOwner) {
      lockVault(false);
      router.refresh();
    }
  }, [sameOwner, router]);
  const context = useContext(ProfileContext);
  const form = useRef<HTMLFormElement>(null);
  const feedback = context?.feedback[section];
  const issue = typeof feedback === "object" ? feedback : undefined;
  useEffect(() => {
    if (!issue) return;
    const invalid = form.current?.elements.namedItem(issue.field ?? "");
    if (invalid instanceof HTMLElement) invalid.focus();
    else form.current?.querySelector<HTMLElement>('[role="alert"]')?.focus();
  }, [issue]);
  if (!sameOwner) return null;
  if (!context) throw new Error("ProfileProvider is missing.");
  const { draft, save, currencyChanged, dirtySections, change: edit } = context;
  const busy = feedback === "saving";
  const dirty = dirtySections.includes(section);
  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    edit(section, key, value);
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
        value={String(draft[key] ?? "")}
        maxLength={maxLength}
        aria-invalid={issue?.field === key || undefined}
        onChange={(e) => change(key, e.target.value)}
        {...extra}
      />
    </label>
  );

  return (
    <form
      ref={form}
      className="profile-panel"
      onSubmit={(event) => {
        event.preventDefault();
        void save(section);
      }}
    >
      {issue && (
        <div className="error-message" role="alert" tabIndex={-1}>
          {errorText(issue.error)}
        </div>
      )}
      <fieldset className="profile-card" disabled={busy}>
        <legend>{t(sections[section].label)}</legend>
        {(section === "details" || section === "tax") && (
          <>
            <BusinessScope />
            <ProfileDates section={section} />
          </>
        )}
        {section === "details" && (
          <>
            {field(
              "legalName",
              t("Full legal name"),
              200,
              { required: true, autoComplete: "name" },
            )}
            {field("tradingName", t("Professional or practice name (optional)"), 200)}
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
          </>
        )}
        {section === "billing" && (
          <>
            <label>
              {t("Billing currency")}
              <SelectField
                aria-label={t("Billing currency")}
                searchable
                options={currencyOptions}
                value={draft.currencyCode}
                disabled={busy}
                onChange={(value) =>
                  change("currencyCode", value as CurrencyCode)
                }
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
            <InvoiceSettings
              numbering={draft.numbering!}
              logo={draft.logo}
              onNumbering={(n) => change("numbering", n)}
              onLogo={(l) => change("logo", l)}
            />
          </>
        )}
        {section === "tax" && (
          <>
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
                "Choose your VAT status. You set the VAT treatment separately on each invoice.",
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
          </>
        )}
        {section === "payment" && (
          <>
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
          </>
        )}
      </fieldset>
      <footer className="profile-actions">
        <span role="status">
          {busy ? (
            t("Saving…")
          ) : feedback === "saved" ? (
            <>
              <Check size={16} aria-hidden="true" />
              {t("Changes saved")}
            </>
          ) : dirty ? (
            t("Unsaved changes")
          ) : null}
        </span>
        <button className="button primary" disabled={busy || !dirty}>
          {busy ? t("Saving…") : t(sections[section].save)}
        </button>
      </footer>
    </form>
  );
}
