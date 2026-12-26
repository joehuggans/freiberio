/**
 * @file Browser-only CSV workflow from column mapping through duplicate review.
 * src/lib/bank.ts computes the preview. vault/bank-imports.ts repeats the checks
 * against the saved revision.
 */

"use client";

import { useMemo, useEffect, useRef, useState } from "react";
import {
  detectFormat,
  conversionExample,
  statementBalances,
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
import {
  applyProfile,
  profileChoices,
  profileFromMapping,
  formats,
  type ImportProfile,
} from "@/lib/import-profiles";
import { MappingFields } from "./import-profiles";
import { ImportSummary } from "./import-summary";
import { summarizeImport } from "@/lib/import-history";
import { useLanguage } from "./language-provider";
import { useUnsavedChanges } from "./navigation";
import { Dialog } from "./dialog";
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

/**
 * Associate each choice with both the incoming index and the saved transaction ID.
 * Advance to an undecided pair so repeated purchases can be handled independently.
 */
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

/**
 * Keep file contents and mappings in the dialog. A change to the underlying ledger
 * invalidates the review before any rows can be committed.
 */
export default function StatementImport({
  actions,
  transactions,
  accounts,
  revision,
  profiles,
}: {
  actions: BankActions;
  transactions: BankTransaction[];
  accounts: BankAccount[];
  revision: number;
  profiles: ImportProfile[];
}) {
  const { t, errorText, dateLocale, formatRate } = useLanguage();
  const [openedAt] = useState(revision);
  const stale = openedAt !== revision;
  const [generation, advance] = useState(0);
  const [file, setFile] = useState<Statement & { filename: string }>();
  const [mapping, setMapping] = useState<Mapping>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState(false);
  const [selected, setSelected] = useState(
    accounts.length === 1 ? accounts[0].id : "",
  );
  const [name, setName] = useState("");
  const [profileId, chooseProfile] = useState("");
  const [saveAs, setSaveAs] = useState<"new" | "update" | "">("");
  const [profileName, setProfileName] = useState("");
  const [issues, setIssues] = useState<Column[]>([]);
  const [decisions, setDecisions] = useState(new Map<number, ImportDecision>());
  const [page, setPage] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const format = file ? detectFormat(file.headers) : "statement";
  const history = format === "history";
  const profile = profiles.find((p) => p.id === profileId);
  const adding = selected === "add";
  const account = adding
    ? name.trim()
    : (accounts.find((a) => a.id === selected)?.name ?? "");
  const collisions = adding
    ? accounts.filter((a) => accountKey(a.name) === accountKey(account))
    : [];
  const currencies = useMemo(() => {
    const result = new Map<string, Set<string>>();
    for (const row of transactions) {
      const codes = result.get(row.accountId!) ?? new Set<string>();
      codes.add(row.currencyCode);
      result.set(row.accountId!, codes);
    }
    return result;
  }, [transactions]);
  const accountLabel = ({ id, name }: BankAccount) =>
    [name, id.slice(0, 8), ...(currencies.get(id) ?? [])].join(" · ");
  const compatible = useMemo(
    () => (file ? profileChoices(profiles, file.headers, format).options : []),
    [file, format, profiles],
  );
  const balances = useMemo(
    () => (file && mapping && history ? statementBalances(file, mapping) : []),
    [file, history, mapping],
  );
  function resetReview() {
    advance((n) => n + 1);
    setError("");
    setDecisions(new Map());
    setPage(0);
  }

  /**
   * Resolve a saved profile against the current headers or use suggested columns.
   * Restart the review when its inputs change.
   */
  function apply(statement: Statement, p?: ImportProfile) {
    resetReview();
    setSaveAs("");
    setProfileName("");
    chooseProfile(p?.id ?? "");
    const match = p ? applyProfile(p, statement.headers) : undefined;
    setMapping(match?.mapping ?? suggestMapping(statement));
    setIssues(match?.issues ?? []);
    if (p) setSelected(p.accountId);
    setReview(
      match
        ? !match.issues.length
        : detectFormat(statement.headers) !== "statement",
    );
  }

  /**
   * Read and parse a selected statement locally before proposing compatible import
   * profiles.
   */
  async function load(input?: File) {
    resetReview();
    setFile(undefined);
    setMapping(undefined);
    setReview(false);
    if (!input) return;
    setLoading(true);
    try {
      if (input.size > 5 * 1024 * 1024)
        throw new Error("Choose a CSV file up to 5 MB.");
      const statement = readStatement(await input.text());
      setFile({ ...statement, filename: input.name });
      const type = detectFormat(statement.headers);
      apply(
        statement,
        profileChoices(profiles, statement.headers, type).suggested,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to read the file.");
    } finally {
      setLoading(false);
    }
  }
  const result = useMemo((): {
    preview?: Preview;
    error?: string;
    badRow?: { invalid: number; field: import("@/lib/i18n").Message };
  } => {
    if (
      !review ||
      !file ||
      !mapping ||
      !account ||
      collisions.length ||
      (history && !mapping.balance)
    )
      return {};
    try {
      const result = mapStatement(file, mapping, account);
      if (!result.rows) return { badRow: result };
      if (!adding) for (const row of result.rows) row.accountId = selected;
      return {
        preview: {
          revision,
          rows: result.rows,
          saved: new Map(transactions.map((r) => [r.id, r])),
          ...previewImport(transactions, result.rows),
        },
      };
    } catch (e) {
      return {
        error: e instanceof Error ? e.message : "Unable to read the file.",
      };
    }
  }, [
    review,
    file,
    mapping,
    account,
    collisions.length,
    history,
    adding,
    selected,
    revision,
    transactions,
  ]);
  // Decisions belong to the exact ledger that supplied the duplicate pairs.
  const { preview, badRow } = stale ? {} : result;
  const resolved = preview && resolvedImport(preview, [...decisions.values()]);
  const indices = resolved ?? [
    ...(preview?.freshIndices ?? []),
    ...[...decisions.values()]
      .filter((d) => d.choice === "import")
      .map((d) => d.index),
  ];
  const fresh = preview ? indices.map((i) => preview.rows[i]) : [];
  const conversion =
    preview && file && conversionExample(file, preview.rows, indices);
  const savingOnly = !!resolved && !resolved.length && !!saveAs;
  useUnsavedChanges(
    !!file && (resolved?.length !== 0 || !!saveAs) && !actions.busy,
    t("Discard unsaved changes?"),
  );

  /**
   * Submit all candidate rows, reviewed decisions and expected indices together. A
   * profile-only change can still be saved when no new rows remain.
   */
  function confirm() {
    if (!file || !mapping || !preview || !resolved || actions.busy || stale)
      return;
    try {
      const change = saveAs
        ? {
            id: saveAs === "update" ? profile?.id : undefined,
            settings: profileFromMapping(
              file.headers,
              mapping,
              format,
              saveAs === "update" ? profile!.name : profileName,
            ),
          }
        : undefined;
      if (savingOnly && change)
        void actions.save({
          action: "profile",
          profile: change,
          accountId: selected,
          revision: preview.revision,
        });
      else if (resolved.length)
        void actions.save({
          action: "import",
          filename: file.filename,
          profile: change,
          revision: preview.revision,
          addAccount: adding,
          // Send the full mapped file so the vault can reproduce the duplicate pairs,
          // even for rows the user chose to skip.
          rows: preview.rows,
          expectedIndices: resolved,
          decisions: [...decisions.values()],
          excluded: file.rows.length - preview.rows.length,
        });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save.");
    }
  }
  function column(key: Column) {
    if (!file || !mapping) return null;
    return (
      <label key={key}>
        {t(columnLabels[key])}
        <select
          value={issues.includes(key) ? -2 : mapping[key]}
          onChange={(e) => {
            setMapping({ ...mapping, [key]: Number(e.target.value) });
            setIssues(issues.filter((k) => k !== key));
          }}
        >
          {issues.includes(key) && (
            <option disabled value={-2}>
              {t("Check columns")}
            </option>
          )}
          <option value={-1}>
            {t(
              key === "currency"
                ? "Use one currency"
                : key === "externalId"
                  ? "No ID column"
                  : "Select…",
            )}
          </option>
          {file.headers.map((h, i) => (
            <option value={i} key={i}>
              {i + 1} · {h} —{" "}
              {file.rows.find((row) => row[i].trim())?.[i].slice(0, 50)}
            </option>
          ))}
        </select>
        {issues.includes(key) && (
          <span aria-hidden="true" className="error-message">
            {t("Missing or repeated column · {header}", {
              header: profile?.headers[key] ?? "",
            })}
          </span>
        )}
      </label>
    );
  }
  const problem = error || result.error || actions.error;
  useEffect(() => {
    if (problem)
      body.current
        ?.querySelector(".error-message[role=alert]")
        ?.scrollIntoView({ block: "nearest" });
  }, [problem]);
  return (
    <Dialog
      wide
      title={t(review ? "Review transactions" : "Import bank statement")}
      titleHelp={review ? "transaction" : undefined}
      onClose={actions.close}
    >
      <div className="import-body bank-form finance-stack" ref={body}>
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
              value={selected}
              onChange={(e) => {
                resetReview();
                setSelected(e.target.value);
              }}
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
                maxLength={100}
                value={name}
                onChange={(e) => {
                  resetReview();
                  setName(e.target.value);
                }}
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
                  onClick={() => {
                    resetReview();
                    setSelected(a.id);
                  }}
                >
                  {t("Use {account}", { account: accountLabel(a) })}
                </button>
              ))}
            </div>
          )}
          {[...accountLookup(accounts).values()].includes(null) && (
            <p>
              {t(
                "Similar legacy names remain separate. Check the account identifier before importing.",
              )}
            </p>
          )}
          {file && compatible.length > 0 && (
            <label>
              {t("Import profile")}
              <select
                value={profileId}
                onChange={(e) =>
                  apply(
                    file,
                    profiles.find((p) => p.id === e.target.value),
                  )
                }
              >
                <option value="">{t("Use column suggestions")}</option>
                {compatible.map(({ p, issues }) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ·{" "}
                    {t(issues.length ? "Check columns" : "Matching headers")}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {!file && (
          <p className="field-note">
            {t(
              "Use a UTF-8 CSV with column headings. Commas, semicolons and tabs are supported.",
            )}
          </p>
        )}
        {file && mapping && (
          <>
            <section className="bank-detail finance-stack">
              <strong>
                {t(formats[format])} · {file.filename}
              </strong>
              {history && (
                <>
                  <p>
                    {t(
                      "A conversion has two amounts. Choose one balance to import its credits and debits into the selected bank account. Other balances and unfinished activity are excluded.",
                    )}
                  </p>
                  <details>
                    <summary>{t("How to get a balance statement")}</summary>
                    <p>
                      {t(
                        "In Wise, open Statements and reports → Statements → Create a statement. Choose one currency, a date range and CSV.",
                      )}
                    </p>
                  </details>
                  <label>
                    {t("Balance currency")}
                    <select
                      value={mapping.balance ?? ""}
                      onChange={(e) => {
                        resetReview();
                        setMapping({
                          ...mapping,
                          balance: (e.target.value ||
                            null) as Mapping["balance"],
                        });
                      }}
                    >
                      <option value="">{t("Select…")}</option>
                      {balances.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              {review && !account && (
                <p role="status">
                  {t(
                    "Choose a destination bank account or select Add account.",
                  )}
                </p>
              )}
            </section>
            {!review && (
              <>
                <h3>{t("Match columns")}</h3>
                {!!issues.length && (
                  <p role="alert">
                    {t("Check missing or repeated headers for {fields}.", {
                      fields: issues.map((k) => t(columnLabels[k])).join(", "),
                    })}
                  </p>
                )}
                <MappingFields
                  history={history}
                  options={mapping}
                  fixed={mapping.currency < 0}
                  column={column}
                  showDetails={!!issues.length}
                  change={(patch) => {
                    if (patch.split !== undefined)
                      setIssues(
                        issues.filter((k) =>
                          patch.split
                            ? k !== "amount"
                            : k !== "credit" && k !== "debit",
                        ),
                      );
                    setMapping({ ...mapping, ...patch });
                  }}
                />
                <p className="field-note">
                  {t(
                    "Use the same account name and ID mapping for overlapping statements. Without IDs, only identical entries are skipped automatically.",
                  )}
                </p>
              </>
            )}
          </>
        )}
        {preview && file && mapping && (
          <>
            <ImportSummary
              summary={summarizeImport(preview.rows, fresh)}
              account={
                account +
                " · " +
                (adding ? t("Add account") : selected.slice(0, 8))
              }
              added={indices.length}
              skipped={
                resolved
                  ? preview.rows.length - indices.length
                  : preview.skipped +
                    [...decisions.values()].filter((d) => d.choice === "skip")
                      .length
              }
              disputed={preview.possibleDuplicates.length}
              excluded={file.rows.length - preview.rows.length}
            />
            {mapping.externalId < 0 && <span>{t("No ID column")}</span>}
            {conversion && (
              <p className="import-example">
                {t(
                  conversion.row.amountMinor > 0
                    ? "{from} to {to} · {amount} credited"
                    : "{from} to {to} · {amount} debited",
                  {
                    from: conversion.from,
                    to: conversion.to,
                    amount: formatRate(
                      Math.abs(conversion.row.amountMinor),
                      conversion.row.currencyCode,
                    ),
                  },
                )}
              </p>
            )}
            <div className="import-options">
              <label>
                <input
                  type="checkbox"
                  checked={saveAs === "new"}
                  onChange={(e) => {
                    setError("");
                    setSaveAs(e.target.checked ? "new" : "");
                  }}
                />
                {t("Save as import profile")}
              </label>
              {profile && (
                <label>
                  <input
                    type="checkbox"
                    checked={saveAs === "update"}
                    onChange={(e) => {
                      setError("");
                      setSaveAs(e.target.checked ? "update" : "");
                    }}
                  />
                  {t("Update profile")} · {profile.name}
                </label>
              )}
              {saveAs === "new" && (
                <label>
                  {t("Profile name")}
                  <input
                    maxLength={100}
                    value={profileName}
                    onChange={(e) => {
                      setError("");
                      setProfileName(e.target.value);
                    }}
                  />
                </label>
              )}
              {saveAs && (
                <p className="field-note">
                  {t(
                    "Only column names, formats, balance and destination are saved in the profile.",
                  )}
                </p>
              )}
            </div>
            {preview.possibleDuplicates.length > 0 && (
              <DuplicateReview
                key={generation}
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
        {problem && (
          <p className="error-message" role="alert">
            {errorText(problem)}
          </p>
        )}
      </div>
      {stale && (
        <p role="alert">
          {t("This transaction changed. Reopen it and try again.")}
        </p>
      )}
      <footer className="modal-footer">
        {review && (
          <button
            className="button small secondary"
            disabled={actions.busy}
            type="button"
            onClick={() => {
              resetReview();
              setReview(false);
              body.current?.scrollTo(0, 0);
            }}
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
          type="button"
          disabled={
            stale ||
            issues.length > 0 ||
            !!collisions.length ||
            !file ||
            !account ||
            actions.busy ||
            (history && !mapping?.balance) ||
            (review &&
              ((!resolved?.length && !savingOnly) ||
                (saveAs === "new" && !profileName.trim())))
          }
          onClick={() => {
            if (review) confirm();
            else {
              resetReview();
              setReview(true);
              body.current?.scrollTo(0, 0);
            }
          }}
        >
          {t(
            review
              ? savingOnly
                ? "Save profile"
                : "Import transactions"
              : "Review transactions",
          )}
        </button>
      </footer>
    </Dialog>
  );
}
