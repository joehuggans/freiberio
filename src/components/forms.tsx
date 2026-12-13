"use client";
import { useState } from "react";
import { ProjectColorPicker } from "./project-color-picker";
import type { Client, Entry, Project } from "@/lib/types";
import { localInput, inputTimestamp, statusLabels } from "@/lib/types";
import { SelectField } from "./select-field";
import { AddressFields } from "./billing-fields";
import {
  rateInput,
  formatRate,
  currencyOptions,
  effectiveRate,
  type CurrencyCode,
} from "@/lib/billing";
type Save = (body: Record<string, unknown>) => Promise<boolean>;
const value = (f: FormData, key: string) => String(f.get(key) || "");
function Footer({
  busy,
  onClose,
  label = "Save changes",
}: {
  busy: boolean;
  onClose: () => void;
  label?: string;
}) {
  return (
    <footer className="modal-footer">
      <button type="button" className="button secondary" onClick={onClose}>
        Cancel
      </button>
      <button className="button primary" disabled={busy}>
        {busy ? "Saving…" : label}
      </button>
    </footer>
  );
}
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
          Client name
          <input
            autoFocus
            name="name"
            required
            maxLength={120}
            defaultValue={client?.name}
            placeholder="e.g. Northstar Studio"
          />
        </label>
        <label>
          Billing email (optional)
          <input
            name="email"
            type="email"
            maxLength={254}
            defaultValue={client?.email || ""}
            placeholder="hello@client.com"
          />
        </label>
      </div>
      <div className="client-form-columns">
        <fieldset className="billing-fieldset" disabled={busy}>
          <legend>Billing address</legend>
          <label>
            Invoice recipient name
            <input
              name="billingName"
              maxLength={200}
              defaultValue={client?.billingName || ""}
              placeholder="Leave blank to use the client name"
            />
          </label>
          <AddressFields values={client || {}} disabled={busy} />
        </fieldset>
        <fieldset className="billing-fieldset" disabled={busy}>
          <legend>Rates and details</legend>
          <label>
            Billing currency
            <SelectField
              name="billingCurrency"
              aria-label="Billing currency"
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
            Default currency for new projects. Existing project rates keep their
            currency.
          </p>
          <label>
            Hourly rate ({currency}, excluding VAT)
            <input
              name="hourlyRate"
              inputMode="decimal"
              maxLength={13}
              value={rate}
              disabled={busy}
              onChange={(e) => setRate(e.target.value)}
              placeholder="Use business default"
            />
          </label>
          <p className="field-note">
            {inheritedRate == null
              ? `No business default is set in ${currency}. Leave blank to set a rate later.`
              : `Leave blank to use ${formatRate(inheritedRate.amount, currency)} per hour from your business profile.`}{" "}
            A project rate overrides this rate. Enter 0 for a zero rate.
          </p>
          {currencyChanged && (
            <p className="field-note" role="status">
              Currency changed. Check the rate before saving; no currency
              conversion has been applied.
            </p>
          )}
          <label>
            VAT / tax registration number (optional)
            <input
              name="vatId"
              maxLength={50}
              defaultValue={client?.vatId || ""}
            />
          </label>
          <label>
            Notes (optional)
            <textarea
              name="notes"
              maxLength={2000}
              defaultValue={client?.notes}
              placeholder="Anything useful to remember about this client"
              rows={3}
            />
          </label>
        </fieldset>
      </div>
      <Footer
        busy={busy}
        onClose={onClose}
        label={client ? "Save changes" : "Add client"}
      />
    </form>
  );
}
export function ProjectForm({
  project,
  clients,
  defaultHourlyRateMinor,
  defaultCurrencyCode,
  onSave,
  onClose,
  busy,
}: {
  project?: Project;
  clients: Client[];
  defaultHourlyRateMinor: number | null;
  defaultCurrencyCode: CurrencyCode;
  onSave: Save;
  onClose: () => void;
  busy: boolean;
}) {
  const [currency, setCurrency] = useState<CurrencyCode>(
    project?.currencyCode || defaultCurrencyCode,
  );
  const [rate, setRate] = useState(
    rateInput(
      project?.hourlyRateMinor,
      project?.currencyCode || defaultCurrencyCode,
    ),
  );
  const [currencyChanged, setCurrencyChanged] = useState(false);
  const [clientId, setClientId] = useState(project?.clientId || "");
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
        Project name
        <input
          autoFocus
          name="name"
          required
          maxLength={120}
          defaultValue={project?.name}
          placeholder="e.g. Website redesign"
        />
      </label>
      <label>
        Client
        <SelectField
          name="clientId"
          required
          disabled={busy}
          searchable
          aria-label="Client"
          placeholder="Select a client"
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
              label: `${c.name}${c.archived ? " (archived)" : ""}`,
            }))}
        />
      </label>
      {project ? (
        <ProjectColorPicker value={project.color} disabled={busy} />
      ) : (
        <p className="field-note">
          A colour is assigned automatically, using an unused colour when
          available. You can change it by editing the project later.
        </p>
      )}
      <label className="check-label">
        <input
          type="checkbox"
          name="billable"
          defaultChecked={project?.billable ?? true}
        />
        Billable by default
      </label>
      <label>
        Currency
        <SelectField
          aria-label="Currency"
          searchable
          options={currencyOptions}
          value={currency}
          disabled={busy}
          onChange={(value) => changeCurrency(value as CurrencyCode)}
        />
      </label>
      <label>
        Hourly rate ({currency}, excluding VAT)
        <input
          name="hourlyRate"
          inputMode="decimal"
          maxLength={13}
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          placeholder="Use client or business rate"
        />
      </label>
      <p className="field-note">
        {inheritedRate == null
          ? `No client or business rate is set in ${currency}. Leave blank to set a rate later.`
          : `Leave blank to use ${formatRate(inheritedRate.amount, currency)} per hour from ${inheritedRate.source === "client" ? "this client" : "your business profile"}.`}{" "}
        Enter 0 for a zero rate.
      </p>
      {currencyChanged && (
        <p className="field-note" role="status">
          Currency changed. Check the rate before saving; no currency conversion
          has been applied.
        </p>
      )}
      <Footer
        busy={busy}
        onClose={onClose}
        label={project ? "Save changes" : "Add project"}
      />
    </form>
  );
}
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
  const now = new Date();
  const [billingStatus, setBillingStatus] = useState(
    entry?.status || "UNBILLED",
  );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const body = {
          action: entry ? "edit-entry" : "manual",
          id: entry?.id,
          description: value(f, "description"),
          projectId: value(f, "projectId"),
          status: value(f, "status"),
          startedAt: inputTimestamp(value(f, "startedAt"), entry?.startedAt),
          endedAt:
            entry && !entry.endedAt
              ? null
              : inputTimestamp(value(f, "endedAt"), entry?.endedAt),
        };
        if (await onSave(body)) onClose();
      }}
    >
      <label>
        Description
        <textarea
          name="description"
          autoFocus
          required
          maxLength={2000}
          defaultValue={entry?.description}
          placeholder="What did you work on?"
          rows={2}
        />
      </label>
      <label>
        Project
        <SelectField
          name="projectId"
          required
          disabled={busy}
          searchable
          aria-label="Project"
          placeholder="Select a project"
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
          Start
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
            End
            <input
              name="endedAt"
              type="datetime-local"
              step="1"
              required
              defaultValue={localInput(entry?.endedAt || now)}
            />
          </label>
        )}
      </div>
      <p className="field-note">
        Dates and times use your device’s local timezone.
      </p>
      <label>
        Billing status
        <SelectField
          name="status"
          aria-label="Billing status"
          disabled={busy}
          value={billingStatus}
          onChange={(status) =>
            setBillingStatus(status as typeof billingStatus)
          }
          options={Object.entries(statusLabels).map(([value, label]) => ({
            value,
            label,
          }))}
        />
      </label>
      <Footer
        busy={busy}
        onClose={onClose}
        label={entry ? "Save changes" : "Add time"}
      />
    </form>
  );
}
