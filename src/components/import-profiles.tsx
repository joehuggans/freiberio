/**
 * @file Edit account-specific CSV layouts. src/lib/import-profiles.ts translates
 * between named headers in saved settings and column positions in a file.
 */

"use client";

import { useState } from "react";
import { currencyCodes } from "@/lib/billing";
import {
  columnLabels,
  formats,
  historyFields,
  profileSettings,
  requiredFields,
  type Column,
  type ImportProfile,
  type Mapping,
} from "@/lib/import-profiles";
import type { BankAccount } from "@/lib/bank";
import { useLanguage } from "./language-provider";
import type { BankActions } from "./bank";
import { Dialog } from "./dialog";
import { useUnsavedChanges } from "./navigation";

type Options = Pick<
  Mapping,
  "monthFirst" | "decimal" | "split" | "currencyCode"
>;

/**
 * Adapt the required column choices to signed, split and history formats so the form
 * matches the parser's expected inputs.
 */
export function MappingFields({
  history,
  options,
  change,
  column,
  fixed,
  showDetails = false,
}: {
  history: boolean;
  options: Options;
  change: (patch: Partial<Options>) => void;
  column: (key: Column) => React.ReactNode;
  fixed: boolean;
  showDetails?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <>
      <div className="form-two">
        {column("date")}
        <label>
          {t("Date format")}
          <select
            value={options.monthFirst ? "mdy" : "dmy"}
            onChange={(e) => change({ monthFirst: e.target.value === "mdy" })}
          >
            <option value="dmy">
              {t("Day first or ISO (31/12/2026 or 2026-12-31)")}
            </option>
            <option value="mdy">{t("Month first (12/31/2026)")}</option>
          </select>
        </label>
        {column("description")}
        {column("externalId")}
        {history ? (
          <>
            {historyFields.map(column)}
            {column("direction")}
            {column("status")}
          </>
        ) : (
          <label>
            {t("Amount columns")}
            <select
              value={options.split ? "split" : "signed"}
              onChange={(e) => change({ split: e.target.value === "split" })}
            >
              <option value="signed">{t("One signed amount")}</option>
              <option value="split">{t("Separate credit and debit")}</option>
            </select>
          </label>
        )}
        <label>
          {t("Decimal separator")}
          <select
            value={options.decimal}
            onChange={(e) =>
              change({ decimal: e.target.value === "," ? "," : "." })
            }
          >
            <option value=".">{t("Point (1,234.56)")}</option>
            <option value=",">{t("Comma (1.234,56)")}</option>
          </select>
        </label>
        {!history && (
          <>
            {options.split ? (
              <>
                {column("credit")}
                {column("debit")}
              </>
            ) : (
              column("amount")
            )}
            {column("currency")}
            {fixed && (
              <label>
                {t("Currency")}
                <select
                  value={options.currencyCode}
                  onChange={(e) =>
                    change({
                      currencyCode: e.target.value as Mapping["currencyCode"],
                    })
                  }
                >
                  {currencyCodes.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
      </div>
      <details open={showDetails || undefined}>
        <summary>{t("Optional transaction details")}</summary>
        <div className="form-two">
          {column("counterparty")}
          {column("reference")}
          {!history && (
            <>
              {column("original")}
              {column("originalCurrency")}
              {column("rate")}
            </>
          )}
          {column("fee")}
          {column("feeCurrency")}
        </div>
      </details>
    </>
  );
}

/**
 * Keep the revision from the start of an edit or deletion. Saving a profile changes
 * future import defaults without rewriting existing transactions.
 */
export function Profiles({
  actions,
  profiles,
  accounts,
  revision,
}: {
  actions: BankActions;
  profiles: ImportProfile[];
  accounts: BankAccount[];
  revision: number;
}) {
  const { t, errorText } = useLanguage();
  const [edit, setEdit] = useState<ImportProfile>();
  const [remove, setRemove] = useState<ImportProfile>();
  const [base, setBase] = useState(revision);
  const [error, setError] = useState(false);
  const dirty =
    edit &&
    JSON.stringify(edit) !==
      JSON.stringify(profiles.find((p) => p.id === edit.id));
  useUnsavedChanges(!!dirty && !actions.busy, t("Discard unsaved changes?"));
  const history = edit?.format === "history";
  function save() {
    if (!edit) return;
    const { id, accountId, ...settings } = edit;
    const result = profileSettings.safeParse(settings);
    if (!result.success) {
      setError(true);
      return;
    }
    void actions.save({
      action: "profile",
      revision: base,
      accountId,
      profile: { id, settings: result.data },
    });
  }
  const accountLabel = (a: BankAccount) => a.name + " · " + a.id.slice(0, 8);
  return (
    <Dialog
      wide
      title={t(
        edit
          ? "Edit import profile"
          : remove
            ? "Delete import profile?"
            : "Manage import profiles",
      )}
      onClose={actions.close}
    >
      <div className="import-body bank-form finance-stack">
        {remove ? (
          <p>
            {t("Delete {name}? Past imports will stay in your workspace.", {
              name: remove.name,
            })}
          </p>
        ) : edit ? (
          <>
            <div className="form-two">
              <label>
                {t("Profile name")}
                <input
                  maxLength={100}
                  value={edit.name}
                  onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                />
              </label>
              <label>
                {t("Bank account")}
                <select
                  value={edit.accountId}
                  onChange={(e) =>
                    setEdit({ ...edit, accountId: e.target.value })
                  }
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountLabel(a)}
                    </option>
                  ))}
                </select>
              </label>
              {history && (
                <label>
                  {t("Balance currency")}
                  <select
                    value={edit.balance!}
                    onChange={(e) =>
                      setEdit({
                        ...edit,
                        balance: e.target.value as ImportProfile["balance"],
                      })
                    }
                  >
                    {currencyCodes.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <p>
              {t(
                "Enter the column names exactly as they appear in your CSV. Leave optional fields blank.",
              )}
            </p>
            <MappingFields
              options={edit}
              history={history}
              fixed={!edit.headers.currency}
              change={(patch) => {
                const headers = { ...edit.headers };
                if (patch.split === true) delete headers.amount;
                if (patch.split === false) {
                  delete headers.debit;
                  delete headers.credit;
                }
                setEdit({ ...edit, headers, ...patch });
              }}
              column={(key) => (
                <label key={key}>
                  {t(columnLabels[key])}
                  <input
                    maxLength={500}
                    required={requiredFields(history, edit.split).includes(key)}
                    value={edit.headers[key] ?? ""}
                    onChange={(e) => {
                      const headers = { ...edit.headers };
                      if (e.target.value) headers[key] = e.target.value;
                      else delete headers[key];
                      setEdit({ ...edit, headers });
                    }}
                  />
                </label>
              )}
            />
            {error && (
              <p role="alert">
                {t(
                  "Check the profile name, required fields and unique column names.",
                )}
              </p>
            )}
          </>
        ) : profiles.length ? (
          profiles.map((p) => (
            <div className="import-item" key={p.id}>
              <div>
                <strong>{p.name}</strong>
                <p>
                  {t(formats[p.format])} ·{" "}
                  {accountLabel(accounts.find((a) => a.id === p.accountId)!)}{" "}
                  {p.balance}
                </p>
              </div>
              <div className="finance-actions">
                <button
                  className="button small secondary"
                  onClick={() => {
                    setBase(revision);
                    setEdit(p);
                  }}
                >
                  {t("Rename or edit")}
                </button>
                <button
                  className="button small secondary"
                  onClick={() => {
                    setBase(revision);
                    setRemove(p);
                  }}
                >
                  {t("Delete profile")}
                </button>
              </div>
            </div>
          ))
        ) : (
          <p>
            {t(
              "Choose Save as import profile when reviewing a CSV to reuse its settings here.",
            )}
          </p>
        )}
      </div>
      {actions.error && <p role="alert">{errorText(actions.error)}</p>}
      {(edit || remove) && (
        <footer className="modal-footer">
          <button className="button secondary" onClick={actions.close}>
            {t("Cancel")}
          </button>
          <button
            className={remove ? "button danger" : "button primary"}
            disabled={actions.busy}
            onClick={() =>
              remove
                ? void actions.save({
                    action: "deleteProfile",
                    revision: base,
                    id: remove.id,
                  })
                : save()
            }
          >
            {t(remove ? "Delete profile" : "Update profile")}
          </button>
        </footer>
      )}
    </Dialog>
  );
}
