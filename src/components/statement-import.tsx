"use client";
import { useEffect, useRef, useState } from "react";
import {
  columnLabels,
  mapStatement,
  readStatement,
  suggestMapping,
  type Column,
  type Mapping,
  type Statement,
} from "@/lib/bank-csv";
import {
  accountKey,
  accountLookup,
  type BankAccount,
  previewImport,
  resolvedImport,
  type BankTransaction,
  type ImportDecision,
  type StatementRow,
} from "@/lib/bank";
import { currencyCodes } from "@/lib/billing";
import { useLanguage } from "./language-provider";
import { useUnsavedChanges } from "./navigation";
import { Dialog, DrawerActions } from "./dialog";
import type { BankActions } from "./bank";

type Preview = ReturnType<typeof previewImport> & {
  revision: number;
  rows: StatementRow[];
  saved: Map<string, BankTransaction>;
};

function ComparisonRow({ row, saved }: { row: StatementRow; saved?: boolean }) {
  const { t, formatDay, formatRate } = useLanguage();
  return (
    <div className="finance-info">
      <strong>{t(saved ? "Saved transaction" : "Incoming CSV row")}</strong>
      <span>
        {row.account} · {formatDay(row.date)}
      </span>
      <strong>{formatRate(row.amountMinor, row.currencyCode)}</strong>
      <span>{row.description}</span>
      <span>
        {t("Transaction ID")} · {row.externalId || "—"}
      </span>
      <span>
        {t("Payment reference")} · {row.reference || "—"}
      </span>
      <span>
        {t("Counterparty")} · {row.counterparty || "—"}
      </span>
      {row.original && (
        <span>
          {t("Original amount")} ·{" "}
          {formatRate(row.original.amount, row.original.currency)}
        </span>
      )}
      {row.rate && (
        <span>
          {t("Exchange rate")} · {row.rate}
        </span>
      )}
      {row.fee && (
        <span>
          {t("Fee")} · {formatRate(row.fee.amount, row.fee.currency)}
        </span>
      )}
    </div>
  );
}

function DuplicateReview({
  preview,
  decisions,
  set,
}: {
  preview: Preview;
  decisions: Map<number, ImportDecision>;
  set: (d: Map<number, ImportDecision>) => void;
}) {
  const { t } = useLanguage();
  const [position, move] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const matches = preview.possibleDuplicates;
  const pair = matches[position];
  const current = decisions.get(pair.index)?.choice;
  useEffect(() => {
    // The mapping form can leave the dialog scrolled to its footer on phones.
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, [position]);
  function choose(choice: ImportDecision["choice"]) {
    const updated = new Map(decisions).set(pair.index, { ...pair, choice });
    set(updated);
    const next = matches.findIndex((m) => !updated.has(m.index));
    if (next >= 0) move(next);
  }
  return (
    <section className="finance-stack duplicate-review">
      <h3 ref={heading} tabIndex={-1}>
        {t("Possible duplicate {current} of {total}", {
          current: position + 1,
          total: matches.length,
        })}
      </h3>
      <p>
        {t(
          "The date, description and amount match. Compare the details to decide whether this was a separate payment.",
        )}
      </p>
      <div className="finance-grid">
        <ComparisonRow key={pair.index} row={preview.rows[pair.index]} />
        <ComparisonRow saved row={preview.saved.get(pair.bankId)!} />
      </div>
      <div className="finance-actions">
        {(["skip", "import"] as const).map((choice) => (
          <button
            type="button"
            className={
              "button " + (current === choice ? "primary" : "secondary")
            }
            key={choice}
            aria-pressed={current === choice}
            onClick={() => choose(choice)}
          >
            {t(
              choice === "skip"
                ? "Skip as duplicate"
                : "Import as separate payment",
            )}
          </button>
        ))}
      </div>
      <div className="finance-actions">
        {matches.length > 1 && (
          <>
            <button
              type="button"
              className="button small secondary"
              disabled={!position}
              onClick={() => move(position - 1)}
            >
              {t("Previous match")}
            </button>
            <button
              type="button"
              className="button small secondary"
              disabled={position + 1 === matches.length}
              onClick={() => move(position + 1)}
            >
              {t("Next match")}
            </button>
          </>
        )}
        <span role="status">
          {decisions.size === matches.length
            ? t("All possible duplicates reviewed.")
            : t("Decisions remaining · {count}", {
                count: matches.length - decisions.size,
              })}
        </span>
      </div>
    </section>
  );
}

export default function StatementImport({
  actions,
  transactions,
  accounts,
  revision,
}: {
  actions: BankActions;
  transactions: BankTransaction[];
  accounts: BankAccount[];
  revision: number;
}) {
  const { t, errorText, dateLocale, formatRate } = useLanguage();
  const [selected, setSelected] = useState(
    accounts.length === 1 ? accounts[0].id : accounts.length ? "" : "add",
  );
  const [name, setName] = useState("");
  const adding = selected === "add";
  const account = adding
    ? name.trim()
    : (accounts.find((a) => a.id === selected)?.name ?? "");
  const names = accountLookup(accounts);
  const collisions = adding
    ? accounts.filter((a) => accountKey(a.name) === accountKey(account))
    : [];
  const currencies = new Map<string, Set<string>>();
  for (const row of transactions) {
    const codes = currencies.get(row.accountId!) ?? new Set<string>();
    codes.add(row.currencyCode);
    currencies.set(row.accountId!, codes);
  }
  const accountLabel = ({ id, name }: BankAccount) =>
    [name, id.slice(0, 8), ...(currencies.get(id) ?? [])].join(" · ");
  const [file, setFile] = useState<Statement>();
  const [mapping, setMapping] = useState<Mapping>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [badRow, setBadRow] = useState<{
    invalid: number;
    field: import("@/lib/i18n").Message;
  }>();
  const [preview, setPreview] = useState<Preview>();
  const [decisions, setDecisions] = useState(new Map<number, ImportDecision>());
  const resolved = preview && resolvedImport(preview, [...decisions.values()]);
  const indices = resolved ?? preview?.freshIndices ?? [];
  const [page, setPage] = useState(0);
  useUnsavedChanges(
    !!file && resolved?.length !== 0 && !actions.busy,
    t("Discard unsaved changes?"),
  );
  async function load(input?: File) {
    setError("");
    setBadRow(undefined);
    setFile(undefined);
    setMapping(undefined);
    if (!input) return;
    setLoading(true);
    try {
      if (input.size > 5 * 1024 * 1024)
        throw new Error("Choose a CSV file up to 5 MB.");
      const statement = readStatement(await input.text());
      setFile(statement);
      setMapping(suggestMapping(statement));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to read the file.");
    } finally {
      setLoading(false);
    }
  }
  function review() {
    if (!file || !mapping || collisions.length) return;
    setBadRow(undefined);
    setError("");
    try {
      const result = mapStatement(file, mapping, account);
      if (!result.rows) {
        setBadRow(result);
        return;
      }
      setPage(0);
      setDecisions(new Map());
      if (!adding) for (const row of result.rows) row.accountId = selected;
      setPreview({
        revision,
        rows: result.rows,
        saved: new Map(transactions.map((r) => [r.id, r])),
        ...previewImport(transactions, result.rows),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to read the file.");
    }
  }
  function column(key: Column) {
    if (!file || !mapping) return null;
    return (
      <label>
        {t(columnLabels[key])}
        <select
          value={mapping[key]}
          onChange={(e) =>
            setMapping({ ...mapping, [key]: Number(e.target.value) })
          }
        >
          <option value={-1}>
            {t(
              key === "currency"
                ? "Use one currency"
                : key === "externalId"
                  ? "No ID column"
                  : "Select…",
            )}
          </option>
          {file.headers.map((name, index) => (
            <option value={index} key={index}>
              {index + 1} · {name} — {file.rows[0][index].slice(0, 50)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <Dialog
      drawer={actions.drawer}
      title={t(preview ? "Review transactions" : "Import bank statement")}
      onClose={actions.close}
    >
      <form
        id="statement-form"
        className="bank-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!preview) review();
          else if (resolved?.length)
            void actions.save({
              action: "import",
              revision: preview.revision,
              addAccount: adding,
              rows: preview.rows,
              expectedIndices: resolved,
              decisions: [...decisions.values()],
            });
        }}
      >
        <div hidden={!!preview} className="bank-mapping">
          <p>
            {t(
              "Use a UTF-8 CSV with column headings. Commas, semicolons and tabs are supported.",
            )}
          </p>
          <div className="form-two">
            <label>
              {t("CSV file")}
              <input
                type="file"
                accept=".csv,.tsv,text/csv,text/tab-separated-values"
                disabled={loading}
                onChange={(e) => void load(e.target.files?.[0])}
              />
            </label>
            <label>
              {t("Bank account")}
              <select
                required
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="">{t("Select…")}</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountLabel(a)}
                  </option>
                ))}
                <option value="add">{t("Add account")}</option>
              </select>
            </label>
            {adding && (
              <label>
                {t("Account name")}
                <input
                  required
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            )}
            {collisions.length > 0 && (
              <div className="finance-stack">
                <p role="alert">
                  {t(
                    "This account name is already in use. Select an existing account or enter a different name.",
                  )}
                </p>
                {collisions.map((a) => (
                  <button
                    type="button"
                    className="button secondary"
                    key={a.id}
                    onClick={() => setSelected(a.id)}
                  >
                    {t("Use {account}", { account: accountLabel(a) })}
                  </button>
                ))}
              </div>
            )}
            {[...names.values()].includes(null) && (
              <p>
                {t(
                  "Similar legacy names remain separate. Check the account identifier before importing.",
                )}
              </p>
            )}
          </div>
          {file && mapping && (
            <>
              <h3>{t("Match columns")}</h3>
              <div className="form-two">
                {column("date")}
                <label>
                  {t("Date format")}
                  <select
                    value={mapping.monthFirst ? "mdy" : "dmy"}
                    onChange={(e) =>
                      setMapping({
                        ...mapping,
                        monthFirst: e.target.value === "mdy",
                      })
                    }
                  >
                    <option value="dmy">
                      {t("Day first or ISO (31/12/2026 or 2026-12-31)")}
                    </option>
                    <option value="mdy">{t("Month first (12/31/2026)")}</option>
                  </select>
                </label>
                {column("description")}
                {column("externalId")}
                <details>
                  <summary>{t("Optional transaction details")}</summary>
                  {column("counterparty")}
                  {column("reference")}
                  {column("original")}
                  {column("originalCurrency")}
                  {column("rate")}
                  {column("fee")}
                  {column("feeCurrency")}
                </details>
                <label>
                  {t("Amount columns")}
                  <select
                    value={mapping.split ? "split" : "signed"}
                    onChange={(e) =>
                      setMapping({
                        ...mapping,
                        split: e.target.value === "split",
                      })
                    }
                  >
                    <option value="signed">{t("One signed amount")}</option>
                    <option value="split">
                      {t("Separate credit and debit")}
                    </option>
                  </select>
                </label>
                <label>
                  {t("Decimal separator")}
                  <select
                    value={mapping.decimal}
                    onChange={(e) =>
                      setMapping({
                        ...mapping,
                        decimal: e.target.value === "," ? "," : ".",
                      })
                    }
                  >
                    <option value=".">{t("Point (1,234.56)")}</option>
                    <option value=",">{t("Comma (1.234,56)")}</option>
                  </select>
                </label>
                {mapping.split ? (
                  <>
                    {column("credit")}
                    {column("debit")}
                  </>
                ) : (
                  column("amount")
                )}
                {column("currency")}
                {mapping.currency < 0 && (
                  <label>
                    {t("Currency")}
                    <select
                      value={mapping.currencyCode}
                      onChange={(e) =>
                        setMapping({
                          ...mapping,
                          currencyCode: e.target
                            .value as Mapping["currencyCode"],
                        })
                      }
                    >
                      {currencyCodes.map((code) => (
                        <option key={code}>{code}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            </>
          )}
          <p className="field-note">
            {t(
              "Use the same account name and ID mapping for overlapping statements. Without IDs, only identical entries are skipped automatically.",
            )}
          </p>
        </div>
        {preview && (
          <>
            <div className="bank-detail">
              <strong>
                {account} · {adding ? t("Add account") : selected.slice(0, 8)} ·{" "}
                {[...new Set(preview.rows.map((r) => r.currencyCode))].join(
                  ", ",
                )}
              </strong>
              {mapping && mapping.externalId < 0 && (
                <span>{t("No ID column")}</span>
              )}
              <span>
                {t("Disputed · {count}", {
                  count: preview.possibleDuplicates.length,
                })}
              </span>
              {!resolved && (
                <span>
                  {t("Duplicates skipped · {count}", {
                    count: preview.skipped,
                  })}
                </span>
              )}
              {resolved && (
                <>
                  <span>
                    {t("New transactions · {count}", {
                      count: indices.length,
                    })}
                  </span>
                  <span>
                    {t("Duplicates skipped · {count}", {
                      count: preview.rows.length - indices.length,
                    })}
                  </span>
                </>
              )}
            </div>
            {preview.possibleDuplicates.length > 0 && (
              <DuplicateReview
                preview={preview}
                decisions={decisions}
                set={(next) => {
                  setPage(0);
                  setDecisions(next);
                }}
              />
            )}
            {!resolved ? null : indices.length === 0 ? (
              <p>{t("All transactions are already imported.")}</p>
            ) : (
              <div className="bank-preview">
                {indices
                  .slice(page * 10, (page + 1) * 10)
                  .map((index) => preview.rows[index])
                  .map((row, i) => (
                    <div key={i}>
                      <time dateTime={row.date}>
                        {new Date(row.date).toLocaleDateString(dateLocale, {
                          timeZone: "UTC",
                        })}
                      </time>
                      <span>
                        {row.description}
                        {row.externalId && <small>{row.externalId}</small>}
                        {row.counterparty && <small>{row.counterparty}</small>}
                        {row.reference && <small>{row.reference}</small>}
                        {row.original && (
                          <small>
                            {t("Original amount")}{" "}
                            {formatRate(
                              row.original.amount,
                              row.original.currency,
                            )}
                          </small>
                        )}
                        {row.rate && (
                          <small>
                            {t("Exchange rate")} {row.rate}
                          </small>
                        )}
                        {row.fee && (
                          <small>
                            {t("Fee")}{" "}
                            {formatRate(row.fee.amount, row.fee.currency)}
                          </small>
                        )}
                      </span>
                      <strong>
                        {row.amountMinor > 0 && "+"}
                        {formatRate(row.amountMinor, row.currencyCode)}
                      </strong>
                    </div>
                  ))}
              </div>
            )}
            {resolved && indices.length > 10 && (
              <div className="pagination">
                <button
                  type="button"
                  className="button small secondary"
                  disabled={!page}
                  onClick={() => setPage(page - 1)}
                >
                  {t("Previous")}
                </button>
                {page + 1} / {Math.ceil(indices.length / 10)}
                <button
                  type="button"
                  className="button small secondary"
                  disabled={(page + 1) * 10 >= indices.length}
                  onClick={() => setPage(page + 1)}
                >
                  {t("Next")}
                </button>
              </div>
            )}
          </>
        )}
        {badRow && (
          <p className="error-message" role="alert">
            {t("Check {field} in CSV row {row}.", {
              field: t(badRow.field),
              row: badRow.invalid,
            })}
          </p>
        )}
        {(error || actions.error) && (
          <p className="error-message" role="alert">
            {errorText(error || actions.error)}
          </p>
        )}
        <DrawerActions>
          {preview && (
            <button
              className="button small secondary"
              disabled={actions.busy}
              type="button"
              onClick={() => setPreview(undefined)}
            >
              {t("Edit mapping")}
            </button>
          )}
          <button
            className="button secondary"
            type="button"
            disabled={actions.busy}
            onClick={actions.close}
          >
            {t("Cancel")}
          </button>
          <button
            className="button primary"
            form="statement-form"
            disabled={
              collisions.length > 0 ||
              !file ||
              !account.trim() ||
              actions.busy ||
              (!!preview && !resolved?.length)
            }
          >
            {t(preview ? "Import transactions" : "Review transactions")}
          </button>
        </DrawerActions>
      </form>
    </Dialog>
  );
}
