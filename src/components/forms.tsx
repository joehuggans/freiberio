"use client";
import { useState } from "react";
import type { Client, Entry, Project } from "@/lib/types";
import { localInput, inputTimestamp, statusLabels } from "@/lib/types";
import { SelectField } from "./select-field";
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
  onSave,
  onClose,
  busy,
}: {
  client?: Client;
  onSave: Save;
  onClose: () => void;
  busy: boolean;
}) {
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
          })
        )
          onClose();
      }}
    >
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
        Email <span className="optional">optional</span>
        <input
          name="email"
          type="email"
          defaultValue={client?.email || ""}
          placeholder="hello@client.com"
        />
      </label>
      <label>
        Notes <span className="optional">optional</span>
        <textarea
          name="notes"
          maxLength={2000}
          defaultValue={client?.notes}
          placeholder="Anything useful to remember about this client"
          rows={3}
        />
      </label>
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
  onSave,
  onClose,
  busy,
}: {
  project?: Project;
  clients: Client[];
  onSave: Save;
  onClose: () => void;
  busy: boolean;
}) {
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
            color: value(f, "color"),
            billable: f.has("billable"),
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
          defaultValue={project?.clientId || ""}
          options={clients
            .filter((c) => !c.archived || c.id === project?.clientId)
            .map((c) => ({
              value: c.id,
              label: `${c.name}${c.archived ? " (archived)" : ""}`,
            }))}
        />
      </label>
      <div className="form-two">
        <label>
          Project colour
          <input
            name="color"
            type="color"
            defaultValue={project?.color || "#b7ec73"}
          />
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            name="billable"
            defaultChecked={project?.billable ?? true}
          />
          Billable by default
        </label>
      </div>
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
            .map((p) => ({ value: p.id, label: `${p.name} · ${p.client.name}` }))}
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
          options={Object.entries(statusLabels).map(([value, label]) => ({ value, label }))}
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
