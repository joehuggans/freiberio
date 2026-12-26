/**
 * @file Client, project and time-entry dialogs hosted by WorkspaceApp. Submit local
 * commands via onSave. The vault validates the submitted values against the current
 * workspace.
 */

"use client";

import { useLanguage } from "@/components/language-provider";
import type { WorkspaceEdit } from "@/lib/vault/local";
import { useState } from "react";
import { ProjectColorPicker } from "./project-color-picker";
import type { Client, Entry, Project } from "@/lib/types";
import { localInput, inputTimestamp, statusLabels } from "@/lib/types";
import { SelectField } from "./select-field";
import { FutureEndWarning } from "./future-end-warning";
import { AddressFields } from "./billing-fields";
import { rateInput, effectiveRate, type CurrencyCode } from "@/lib/billing";

type Save = (body: WorkspaceEdit) => Promise<boolean>;

const value = (f: FormData, key: string) => String(f.get(key) || "");

function Footer({
  busy,
  onClose,
  label,
}: {
  busy: boolean;
  onClose: () => void;
  label?: string;
}) {
  const { t } = useLanguage();
  return (
    <footer className="modal-footer">
      <button type="button" className="button secondary" onClick={onClose}>
        {t("Cancel")}
      </button>
      <button className="button primary" disabled={busy}>
        {busy ? t("Saving…") : (label ?? t("Save changes"))}
      </button>
    </footer>
  );
}

/**
 * Submit the complete set of client fields from the open form. A background refresh
 * does not rebase these values. See
 * docs/codebase-review.md#confirmed-lost-edit-in-two-tabs.
 */
export function ClientForm({
  client,
  defaultHourlyRateMinor,
  defaultCurrencyCode,
  onSave,
  onClose,
  busy,
}: {
  client?: Client;
  defaultHourlyRateMinor: number | null;
  defaultCurrencyCode: CurrencyCode;
  onSave: Save;
  onClose: () => void;
  busy: boolean;
}) {
  const { t, formatRate, currencyOptions } = useLanguage();
  const [currency, setCurrency] = useState<CurrencyCode>(
    client?.billingCurrency || defaultCurrencyCode,
  );
  const [rate, setRate] = useState(
    rateInput(
      client?.hourlyRateMinor,
      client?.billingCurrency || defaultCurrencyCode,
    ),
  );
  const [currencyChanged, setCurrencyChanged] = useState(false);
  const inheritedRate = effectiveRate(currency, {
    business: { amount: defaultHourlyRateMinor, currency: defaultCurrencyCode },
  });
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (
          await onSave({
            action: "save-client",
            id: client?.id,
            name: value(f, "name"),
            email: value(f, "email"),
            notes: value(f, "notes"),
            billingName: value(f, "billingName"),
            addressLine1: value(f, "addressLine1"),
            addressLine2: value(f, "addressLine2"),
            postalCode: value(f, "postalCode"),
            city: value(f, "city"),
            countryCode: value(f, "countryCode"),
            vatId: value(f, "vatId"),
            billingCurrency: currency,
            hourlyRate: rate,
          })
        )
          onClose();
      }}
    >
      <div className="form-two">
        <label>
          {t("Client name")}
          <input
            autoFocus
            name="name"
            required
            maxLength={120}
            defaultValue={client?.name}
            placeholder={t("e.g. Northstar Studio")}
          />
        </label>
        <label>
          {t("Billing email (optional)")}
          <input
            name="email"
            type="email"
            maxLength={254}
            defaultValue={client?.email || ""}
            placeholder="client@example.com"
          />
        </label>
      </div>
      <div className="client-form-columns">
        <fieldset className="billing-fieldset" disabled={busy}>
          <legend>{t("Billing address")}</legend>
          <label>
            {t("Invoice recipient name")}
            <input
              name="billingName"
              maxLength={200}
              defaultValue={client?.billingName || ""}
              placeholder={t("Leave blank to use the client name")}
            />
          </label>
          <AddressFields values={client || {}} disabled={busy} />
        </fieldset>
        <fieldset className="billing-fieldset" disabled={busy}>
          <legend>{t("Rates and details")}</legend>
          <label>
            {t("Billing currency")}
            <SelectField
              name="billingCurrency"
              aria-label={t("Billing currency")}
              searchable
              disabled={busy}
              value={currency}
              onChange={(value) => {
                if (value !== currency) {
                  setCurrency(value as CurrencyCode);
                  setRate("");
                  setCurrencyChanged(true);
                }
              }}
              options={currencyOptions}
            />
          </label>
          <p className="field-note">
            {t(
              "Default currency for new projects. Existing project rates keep their currency.",
            )}
          </p>
          <label>
            {t("Hourly rate ({currency}, excluding VAT)", { currency })}
            <input
              name="hourlyRate"
              inputMode="decimal"
              maxLength={13}
              value={rate}
              disabled={busy}
              onChange={(e) => setRate(e.target.value)}
              placeholder={t("Use business default")}
            />
          </label>
          <p className="field-note">
            {inheritedRate == null
              ? t(
                  "No business default is set in {currency}. Leave blank to set a rate later.",
                  { currency },
                )
              : t(
                  "Leave blank to use {rate} per hour from your business profile.",
                  { rate: formatRate(inheritedRate.amount, currency) },
                )}{" "}
            {t("A project rate overrides this rate. Enter 0 for a zero rate.")}
          </p>
          {currencyChanged && (
            <p className="field-note" role="status">
              {t(
                "Currency changed. Check the rate before saving; no currency conversion has been applied.",
              )}
            </p>
          )}
          <label>
            {t("VAT / tax registration number (optional)")}
            <input
              name="vatId"
              maxLength={50}
              defaultValue={client?.vatId || ""}
            />
          </label>
          <label>
            {t("Notes (optional)")}
            <textarea
              name="notes"
              maxLength={2000}
              defaultValue={client?.notes}
              placeholder={t("Anything useful to remember about this client")}
              rows={3}
            />
          </label>
        </fieldset>
      </div>
      <Footer
        busy={busy}
        onClose={onClose}
        label={client ? t("Save changes") : t("Add client")}
      />
    </form>
  );
}

/**
 * Show the inherited rate for the chosen currency and submit a project override only
 * as entered. Clearing the amount allows inheritance.
 */
export function ProjectForm({
  project,
  defaultClient,
  clients,
  defaultHourlyRateMinor,
  defaultCurrencyCode,
  onSave,
  onClose,
  busy,
}: {
  project?: Project;
  defaultClient?: Client;
  clients: Client[];
  defaultHourlyRateMinor: number | null;
  defaultCurrencyCode: CurrencyCode;
  onSave: Save;
  onClose: () => void;
  busy: boolean;
}) {
  const { t, formatRate, currencyOptions } = useLanguage();
  const initialCurrency = project?.currencyCode ?? defaultClient?.billingCurrency ?? defaultCurrencyCode;
  const [currency, setCurrency] = useState<CurrencyCode>(initialCurrency);
  const [rate, setRate] = useState(rateInput(project?.hourlyRateMinor, initialCurrency));
  const [currencyChanged, setCurrencyChanged] = useState(false);
  const [clientId, setClientId] = useState(project?.clientId ?? defaultClient?.id ?? "");
  const selectedClient = clients.find((client) => client.id === clientId);
  const inheritedRate = effectiveRate(currency, {
    client: selectedClient
      ? {
          amount: selectedClient.hourlyRateMinor,
          currency: selectedClient.billingCurrency,
        }
      : undefined,
    business: { amount: defaultHourlyRateMinor, currency: defaultCurrencyCode },
  });

  /**
   * Clear the typed override so the same number is never silently reinterpreted in a
   * different currency.
   */
  function changeCurrency(next: CurrencyCode) {
    if (next === currency) return;
    setCurrency(next);
    setRate("");
    setCurrencyChanged(true);
  }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (
          await onSave({
            action: "save-project",
            id: project?.id,
            name: value(f, "name"),
            clientId: value(f, "clientId"),
            ...(project ? { color: value(f, "color") } : {}),
            billable: f.has("billable"),
            hourlyRate: value(f, "hourlyRate"),
            currencyCode: currency,
          })
        )
          onClose();
      }}
    >
      <label>
        {t("Project name")}
        <input
          autoFocus
          name="name"
          required
          maxLength={120}
          defaultValue={project?.name}
          placeholder={t("e.g. Website redesign")}
        />
      </label>
      <label>
        {t("Client")}
        <SelectField
          name="clientId"
          required
          disabled={busy}
          searchable
          aria-label={t("Client")}
          placeholder={t("Select a client")}
          value={clientId}
          onChange={(clientId) => {
            setClientId(clientId);
            if (!project)
              changeCurrency(
                clients.find((c) => c.id === clientId)?.billingCurrency ||
                  defaultCurrencyCode,
              );
          }}
          options={clients
            .filter((c) => !c.archived || c.id === project?.clientId)
            .map((c) => ({
              value: c.id,
              label: `${c.name}${c.archived ? t(" (archived)") : ""}`,
            }))}
        />
      </label>
      {project ? (
        <ProjectColorPicker value={project.color} disabled={busy} />
      ) : (
        <p className="field-note">
          {t(
            "A colour is assigned automatically, using an unused colour when available. You can change it by editing the project later.",
          )}
        </p>
      )}
      <label className="check-label">
        <input
          type="checkbox"
          name="billable"
          defaultChecked={project?.billable ?? true}
        />
        {t("Billable by default")}
      </label>
      <label>
        {t("Currency")}
        <SelectField
          aria-label={t("Currency")}
          searchable
          options={currencyOptions}
          value={currency}
          disabled={busy}
          onChange={(value) => changeCurrency(value as CurrencyCode)}
        />
      </label>
      <label>
        {t("Hourly rate ({currency}, excluding VAT)", { currency })}
        <input
          name="hourlyRate"
          inputMode="decimal"
          maxLength={13}
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          placeholder={t("Use client or business rate")}
        />
      </label>
      <p className="field-note">
        {inheritedRate == null
          ? t(
              "No client or business rate is set in {currency}. Leave blank to set a rate later.",
              { currency },
            )
          : inheritedRate.source === "client"
            ? t("Leave blank to use {rate} per hour from this client.", {
                rate: formatRate(inheritedRate.amount, currency),
              })
            : t(
                "Leave blank to use {rate} per hour from your business profile.",
                { rate: formatRate(inheritedRate.amount, currency) },
              )}{" "}
        {t("Enter 0 for a zero rate.")}
      </p>
      {currencyChanged && (
        <p className="field-note" role="status">
          {t(
            "Currency changed. Check the rate before saving; no currency conversion has been applied.",
          )}
        </p>
      )}
      <Footer
        busy={busy}
        onClose={onClose}
        label={project ? t("Save changes") : t("Add project")}
      />
    </form>
  );
}

/**
 * Convert local input back to timestamps while preserving unchanged instants. Editing
 * a running entry leaves its end open.
 */
export function EntryForm({
  entry,
  projects,
  onSave,
  onClose,
  busy,
}: {
  entry?: Entry;
  projects: Project[];
  onSave: Save;
  onClose: () => void;
  busy: boolean;
}) {
  const { t } = useLanguage();
  const now = new Date();
  const [end, setEnd] = useState(() => localInput(entry?.endedAt || now));
  const [billingStatus, setBillingStatus] = useState(
    entry?.status || "UNBILLED",
  );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const fields = {
          description: value(f, "description"),
          projectId: value(f, "projectId"),
          status: value(f, "status") as Entry["status"],
          startedAt: inputTimestamp(value(f, "startedAt"), entry?.startedAt),
        };
        const end = () => inputTimestamp(value(f, "endedAt"), entry?.endedAt);
        const body: WorkspaceEdit = entry
          ? { action: "edit-entry", id: entry.id, ...fields, endedAt: entry.endedAt ? end() : null }
          : { action: "manual", ...fields, endedAt: end() };
        if (await onSave(body)) onClose();
      }}
    >
      <label>
        {t("Description")}
        <textarea
          name="description"
          autoFocus
          required
          maxLength={2000}
          defaultValue={entry?.description}
          placeholder={t("What did you work on?")}
          rows={2}
        />
      </label>
      <label>
        {t("Project")}
        <SelectField
          name="projectId"
          required
          disabled={busy}
          searchable
          aria-label={t("Project")}
          placeholder={t("Select a project")}
          onChange={(projectId) => {
            if (!entry)
              setBillingStatus(
                projects.find((p) => p.id === projectId)?.billable
                  ? "UNBILLED"
                  : "NON_BILLABLE",
              );
          }}
          defaultValue={entry?.projectId || ""}
          options={projects
            .filter(
              (p) =>
                (!p.archived && !p.client.archived) ||
                p.id === entry?.projectId,
            )
            .map((p) => ({
              value: p.id,
              label: `${p.name} · ${p.client.name}`,
            }))}
        />
      </label>
      <div className="form-two entry-time-fields">
        <label>
          {t("Start")}
          <input
            name="startedAt"
            type="datetime-local"
            step="1"
            required
            defaultValue={localInput(
              entry?.startedAt || new Date(now.getTime() - 3600000),
            )}
          />
        </label>
        {(!entry || entry.endedAt) && (
          <label>
            {t("End")}
            <input
              name="endedAt"
              type="datetime-local"
              step="1"
              required
              value={end}
              onChange={(event) => setEnd(event.target.value)}
            />
          </label>
        )}
      </div>
      <p className="field-note">
        {t("Dates and times use your device’s local timezone.")}
      </p>
      {(!entry || entry.endedAt) && <FutureEndWarning end={end} />}
      <label>
        {t("Billing status")}
        <SelectField
          name="status"
          aria-label={t("Billing status")}
          disabled={busy}
          value={billingStatus}
          onChange={(status) =>
            setBillingStatus(status as typeof billingStatus)
          }
          options={Object.entries(statusLabels).map(([value, label]) => ({
            value,
            label: t(label),
          }))}
        />
      </label>
      <Footer
        busy={busy}
        onClose={onClose}
        label={entry ? t("Save changes") : t("Add time")}
      />
    </form>
  );
}
