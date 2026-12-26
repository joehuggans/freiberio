/**
 * @file Own the active expense draft, manual overrides and file queue.
 * expense-draft.ts applies edits and expense-review.ts decides what can be
 * submitted. vault/bank-expenses.ts checks the complete save independently.
 */

"use client";

import { useState, useMemo, useEffect, useRef, useId } from "react";
import {
  yearEndConversionFee,
  inputVatApplies,
  conversionFees,
  supported,
  isReverse,
} from "@/lib/accounting";
import {
  bankBalances,
  expenseAllocations,
  draftOf,
  feeStatementIndex,
  type Expense,
  type Item,
  type Draft,
  type Asset,
  type Finance,
} from "@/lib/ledger";
import { type CurrencyCode, vatStatusOptions } from "@/lib/billing";
import { type BankTransaction } from "@/lib/bank";
import {
  AdvancedPurchase,
  PurchaseSettings,
  ItemDeductions,
} from "./expense-settings";
import { Dialog, revealField } from "./dialog";
import { ExpenseSplits } from "./bank-split";
import { PreviewActions, saveWithoutConfirming } from "./preview-actions";
import { Payments } from "./expense-payments";
import {
  YearEndCheck,
  InvalidAmounts,
  Valuations,
  type Actions,
} from "./finance-controls";
import { useLanguage } from "./language-provider";
import { formatVatPeriod } from "@/lib/vat-period";
import { VatPeriodField } from "./vat-period-field";
import { useUnsavedChanges } from "./navigation";
import { ExpenseEvidence, useExpenseFiles } from "./expense-evidence";
import { ExpenseItems } from "./expense-items";
import { ExpenseImpact } from "./expense-impact";
import {
  startingExpenseDraft,
  patchExpense,
  changeExpenseCurrency,
  expenseItemChange,
} from "@/lib/expense-draft";
import {
  expenseChanges,
  expenseCommand,
  expenseLinks,
  expenseReview,
} from "@/lib/expense-review";

export type ExpenseSection = "receipt" | "payment" | "review" | "delete";

/**
 * Compare against the saved bill even when opened with a proposed match. Keep tax
 * confirmation, evidence and payment changes together until the user submits.
 */
export function ExpenseEditor({
  section,
  data,
  initial,
  actions,
  preferred,
  suggestions,
}: {
  data: Finance;
  initial: Draft;
  actions: Actions;
  preferred?: BankTransaction;
  suggestions?: React.ReactNode;
  section?: ExpenseSection;
}) {
  const {
    t,
    dateLocale,
    formatDay,
    formatRate,
    formatCurrency,
    errorText,
    number,
  } = useLanguage();
  const [startingDraft] = useState(() => startingExpenseDraft(initial));
  const [d, change] = useState(startingDraft);
  const manualPeriod = useRef(false);
  const manualStatus = useRef(false);
  const [deleting, setDeleting] = useState(section === "delete");
  // A basis switch changes the display only. Preserve the authoritative amount
  // (even when no whole-cent net amount can reproduce the original gross).
  const [basis, setBasis] = useState<Record<string, boolean>>({});
  const e = d.expense;
  const b = data.ledger;
  const originals = useExpenseFiles(e, b.documents, actions.busy);
  const { files, error, checking } = originals;
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error || actions.error) alert.current?.focus();
  }, [error, actions.error]);
  const statementFor = useMemo(() => feeStatementIndex(data), [data]);
  const statement = statementFor(d);
  const fee = d.payments.some((p) => p.method === "conversion");
  const feeValue = useMemo(
    () => (fee ? conversionFees(data).get(e.id) : undefined),
    [data, fee, e.id],
  );
  // An existing payment can already have a proposed link when the editor
  // opens. Compare with the saved bill for confirmation and no-write Done.
  const saved = useMemo(() => {
    const stored = b.expenses.find((x) => x.id === e.id);
    return stored && draftOf(b, stored);
  }, [b, e.id]);
  const [invalidAmounts, setInvalidAmounts] = useState(0);
  const allocations = useMemo(() => expenseAllocations(data, d), [data, d]);
  const hasInputSetting = (item: Item) => inputVatApplies(item, e.status);
  const blocked =
    allocations.invalid || invalidAmounts > 0 || checking || actions.busy;
  const [useExpenseDate, setSameDates] = useState(false);
  const sameDates =
    useExpenseDate &&
    [e.serviceDate, e.received, e.vatDate].every((date) => date === e.date);

  const pendingFiles = files.length > 0;
  const review = expenseReview(data, d, {
    saved,
    feeValue,
    statement,
    pendingFiles,
  });
  const {
    preview,
    needsDates,
    suggestedDay,
    frequency,
    suggested,
    domestic,
    confirmed,
    stillConfirmed,
    needsReview,
    attention,
  } = review;
  const { matchingCurrency, simpleBankRent, splitContext } = expenseLinks(
    data,
    d,
    allocations,
  );
  const created = !saved;
  const { dirty, unchanged } = expenseChanges(d, {
    startingDraft,
    initial,
    saved,
    pendingFiles,
    checking,
  });
  useUnsavedChanges(dirty && !actions.busy, t("Discard unsaved changes?"));

  function patch(p: Partial<Expense>, updatedAssets?: Asset[]) {
    if (p.status !== undefined) manualStatus.current = true;
    change(
      patchExpense(
        d,
        data,
        p,
        review,
        {
          created,
          preferred,
          manualStatus: manualStatus.current,
          manualPeriod: manualPeriod.current,
          sameDates,
        },
        updatedAssets,
      ),
    );
  }

  /**
   * Ask before discarding amounts, rates and payment links in the old currency. Only
   * seed amounts supported by the remaining statement evidence.
   */
  function switchCurrency(currency: CurrencyCode) {
    if (
      (e.total || d.payments.length || e.items.some((i) => i.amount)) &&
      !window.confirm(
        t(
          "Change currency and reset amounts, rates and payment links in this draft?",
        ),
      )
    )
      return;
    setBasis({});
    change(changeExpenseCurrency(d, data, currency, created, preferred));
  }

  function edit(item: Item, changes: Partial<Item>) {
    const { update, assets } = expenseItemChange(d, item, changes, {
      fee,
      created,
      domestic,
    });
    if (changes.vat !== undefined && isReverse(changes.vat))
      setSameDates(false);
    patch(update, assets);
  }

  function updateAsset(a: Asset, p: Partial<Asset>) {
    change({
      ...d,
      assets: d.assets.map((x) => (x === a ? { ...a, ...p } : x)),
    });
  }

  const formId = useId();
  const split = e.items.length > 1;
  const used = useMemo(
    () => (preferred ? (bankBalances(b).get(preferred.id) ?? 0) : 0),
    [preferred, b],
  );
  const partial = preferred && used > 0 && used < -preferred.amountMinor;
  const advancesBatch =
    !!actions.skip && !!preferred && allocations.balance(preferred) === 0;
  const previewExplanation = preview.entries.length
    ? advancesBatch
      ? t("Includes eligible payments and VAT in the tax preview.")
      : undefined
    : preview.rentYears.length &&
        preview.rentYears.every((year) => !supported(year + "-01-01"))
      ? t(
          "Confirmation records the rent allocation. This payment falls outside the available EÜR preview.",
        )
      : t("There are no amounts to include yet.");
  const jump = (selector: string) => {
    const target = document
      .getElementById(formId)
      ?.querySelector<HTMLElement>(selector);
    if (target) revealField(target);
  };
  useEffect(() => {
    if (!section || section === "delete") return;
    const form = document.getElementById(formId);
    const target =
      form?.querySelector<HTMLElement>(
        section === "receipt"
          ? ".fee-statement-choice, input[type=file]"
          : section === "payment"
            ? ".expense-payments summary, .matched-payment .expense-link"
            : ".expense-checks button",
      ) ??
      form?.querySelector<HTMLElement>(
        ".tax-dates summary, .tax-impact summary",
      );
    if (target) revealField(target);
  }, [formId, section]);

  if (deleting && saved && !preferred) {
    const bill = saved.expense;
    const matches = saved.payments.flatMap((p) => p.links);
    const rows = new Map(data.rows.map((r) => [r.id, r]));
    const back = () => {
      if (actions.busy) return;
      if (section === "delete") actions.close();
      else setDeleting(false);
    };
    return (
      <Dialog key="delete" title={t("Delete expense?")} onClose={back}>
        <div className="finance-stack">
          <strong>
            {bill.supplier} · {bill.reference && bill.reference + " · "}
            {formatDay(bill.date)} · {formatRate(bill.total, bill.currency)}
          </strong>
          <p>
            {t(
              "This removes the expense from Expenses and from the tax preview.",
            )}
          </p>
          {saved.payments.length > 0 && (
            <p>
              {t("Recorded payments to remove: {count}", {
                count: saved.payments.length,
              })}
            </p>
          )}
          {matches.length > 0 && (
            <div>
              <p>
                {t("These bank amounts will be available to classify again.")}
              </p>
              <ul>
                {matches.map((m) => {
                  const row = rows.get(m.bankId)!;
                  return (
                    <li key={m.id}>
                      {formatDay(row.date)} · {row.description} ·{" "}
                      {formatRate(m.bankAmount, row.currencyCode)}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {bill.documents.length > 0 && (
            <p>
              {t(
                "Deleting the expense removes access to its attached documents from Expenses.",
              )}
            </p>
          )}
          {saved.assets.length > 0 && (
            <p>
              {t(
                "Deleting the expense also removes its assets from the asset register.",
              )}
            </p>
          )}
          {actions.error && <p role="alert">{errorText(actions.error)}</p>}
          <div className="finance-actions">
            <button
              type="button"
              className="button secondary"
              disabled={actions.busy}
              data-initial-focus
              onClick={back}
            >
              {t("Cancel")}
            </button>
            <button
              type="button"
              className="button danger"
              disabled={actions.busy}
              onClick={() =>
                actions.save({
                  action: "deleteExpense",
                  id: bill.id,
                  revision: b.revision,
                })
              }
            >
              {t("Delete expense")}
            </button>
          </div>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog
      drawer={actions.drawer}
      toolbar={
        <>
          {actions.toolbar}
          {!preferred && saved && !fee && (
            <button
              type="button"
              className="expense-link"
              disabled={actions.busy}
              onClick={() => setDeleting(true)}
            >
              {t("Delete expense")}
            </button>
          )}
          {preferred && !actions.skip && !splitContext && (
            <div className="bank-draft-context">
              {preferred.description} · {preferred.account} ·{" "}
              {formatRate(preferred.amountMinor, preferred.currencyCode)}
            </div>
          )}
        </>
      }
      footer={
        <>
          {allocations.invalid ? (
            <button
              type="button"
              className="expense-link review-jump"
              onClick={() => jump(".allocation-error")}
            >
              {t("Check allocations")}
            </button>
          ) : (
            !!preview.reasons.length && (
              <button
                type="button"
                className="expense-link review-jump"
                onClick={() => jump(".expense-checks button")}
              >
                {preview.reasons.length === 1
                  ? t("1 check remaining")
                  : t("{count} checks remaining", {
                      count: preview.reasons.length,
                    })}
              </button>
            )
          )}
          <PreviewActions
            actions={actions}
            form={formId}
            disabled={blocked}
            eligible={!preview.reasons.length}
            confirmed={stillConfirmed}
            unchanged={unchanged}
            advancesBatch={advancesBatch}
            cancel={
              partial && actions.skip
                ? undefined
                : t(partial ? "Close" : "Cancel")
            }
            explanation={
              !blocked && !stillConfirmed && !preview.reasons.length
                ? previewExplanation
                : undefined
            }
            warning={
              needsReview && saved && !blocked
                ? t(
                    "Saving without confirmation removes the previous {amount} expense and its tax entries from the preview.",
                    {
                      amount: formatCurrency(
                        saved.expense.total,
                        saved.expense.currency,
                      ),
                    },
                  )
                : undefined
            }
            reopen={{
              id: e.id,
              kind: "expense",
              revision: b.revision,
              effect: t(
                "This removes the expense and its tax entries from the preview until you confirm it again.",
              ),
            }}
          />
        </>
      }
      title={t(created ? "New expense" : "Edit expense")}
      titleHelp="expense"
      onClose={actions.close}
      onKeyDown={saveWithoutConfirming}
    >
      {created && suggestions}
      {splitContext && (
        <ExpenseSplits
          data={data}
          draft={d}
          allocations={allocations}
          confirmed={stillConfirmed}
        />
      )}
      <InvalidAmounts.Provider value={setInvalidAmounts}>
        <form
          id={formId}
          className="bank-form expense-editor"
          onSubmit={(ev) => {
            ev.preventDefault();
            const submit = (ev.nativeEvent as SubmitEvent)
              .submitter as HTMLButtonElement | null;
            const command = expenseCommand(
              d,
              b.revision,
              preferred?.id,
              review,
              {
                blocked,
                unchanged,
                confirm: submit?.value === "confirm",
              },
            );
            if (command) void actions.save(command, files);
          }}
        >
          <fieldset
            className="finance-stack"
            disabled={checking || actions.busy}
          >
            <div className="finance-grid purchase-main">
              <label>
                {t("Supplier")}
                <input
                  className="purchase-supplier"
                  required
                  maxLength={250}
                  value={e.supplier}
                  onChange={(ev) => patch({ supplier: ev.target.value })}
                />
              </label>
              <label>
                {t("Expense date")}
                <input
                  type="date"
                  required
                  value={e.date}
                  onChange={(ev) => patch({ date: ev.target.value })}
                />
              </label>
            </div>
            <ExpenseItems
              expenses={b.expenses}
              draft={d}
              preview={preview}
              fee={fee}
              formId={formId}
              basis={basis}
              setBasis={setBasis}
              patch={patch}
              edit={edit}
              updateAsset={updateAsset}
            />
            <ExpenseEvidence
              expense={e}
              stored={b.documents}
              originals={originals}
              statement={statement}
              feeValue={feeValue}
              review={review}
              formId={formId}
              patch={patch}
            />
            {yearEndConversionFee(d) && (
              <YearEndCheck
                fee
                date={d.payments[0].date}
                checked={!!e.oneOffConversionFee}
                onChange={(checked) =>
                  patch({ oneOffConversionFee: checked || undefined })
                }
              />
            )}
            <Payments
              key={e.currency}
              data={data}
              expense={e}
              payments={d.payments}
              allocations={allocations}
              set={(payments) => change({ ...d, payments })}
              preferred={preferred}
            />
            {needsDates && (
              <details
                className="tax-dates"
                open={
                  attention ||
                  !e.invoiceChecked ||
                  !e.received ||
                  !e.serviceDate ||
                  !e.vatDate
                }
              >
                <summary>
                  {t("Tax details")} ·{" "}
                  {t(stillConfirmed ? "Confirmed" : "Needs review")}
                  {e.vatDate &&
                    " · " + formatVatPeriod(e.vatDate, frequency, dateLocale)}
                </summary>
                <div className="finance-stack">
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={sameDates}
                      onChange={(ev) => {
                        setSameDates(ev.target.checked);
                        if (ev.target.checked) manualPeriod.current = false;
                        if (ev.target.checked)
                          patch({
                            serviceDate: e.date || null,
                            received: e.date || null,
                            vatDate: e.date || null,
                          });
                      }}
                    />
                    {t(
                      "Use the expense date for supply, invoice receipt and VAT reporting",
                    )}
                  </label>
                  <div className="finance-grid">
                    {(
                      [
                        ["serviceDate", "Supply date"],
                        ["received", "Invoice received"],
                      ] as const
                    ).map(([field, label]) => (
                      <label key={field}>
                        {t(label)}
                        <input
                          type="date"
                          disabled={sameDates}
                          value={e[field] ?? ""}
                          onChange={(ev) =>
                            patch({ [field]: ev.target.value || null })
                          }
                        />
                      </label>
                    ))}
                  </div>
                  <VatPeriodField
                    settings={data}
                    value={e.vatDate}
                    original={initial.expense.vatDate}
                    reference={e.date || initial.expense.date}
                    suggestion={suggestedDay}
                    source="purchase"
                    showMonth={
                      e.items.some((i) => isReverse(i.vat)) ||
                      e.currency !== "EUR"
                    }
                    disabled={sameDates}
                    onChange={(vatDate) => {
                      manualPeriod.current = vatDate !== suggestedDay;
                      patch({ vatDate });
                    }}
                  />
                  {suggested && created && (
                    <small>
                      {t(
                        "Suggested dates are editable. Verify them against your documents.",
                      )}
                    </small>
                  )}
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      className="invoice-verified"
                      checked={e.invoiceChecked}
                      onChange={(ev) =>
                        patch({ invoiceChecked: ev.target.checked })
                      }
                    />
                    {t(
                      "I checked the invoice, VAT entitlement and reporting period.",
                    )}
                  </label>
                  <small>
                    {t("Your VAT status at purchase")} ·{" "}
                    {t(
                      vatStatusOptions.find((v) => v.value === e.status)!.label,
                    )}
                    {e.items.map(
                      (item, k) =>
                        hasInputSetting(item) && (
                          <span key={item.id}>
                            {" · "}
                            {split && t("Item") + " " + (k + 1) + " "}
                            {t("Input VAT entitlement")}{" "}
                            {number(item.input / 100)}%
                          </span>
                        ),
                    )}
                  </small>
                  {confirmed && (
                    <small>
                      {t(
                        "Changes to tax details or payments require a new confirmation. Notes and extra documents keep the current confirmation.",
                      )}
                    </small>
                  )}
                </div>
              </details>
            )}
            <details className="expense-notes">
              <summary>
                {t("Notes")}
                {e.notes &&
                  " · " +
                    e.notes.slice(0, 55) +
                    (e.notes.length > 55 ? "…" : "")}
              </summary>
              <label>
                {t("Notes")}
                <textarea
                  rows={2}
                  maxLength={5000}
                  value={e.notes}
                  onChange={(ev) => patch({ notes: ev.target.value })}
                />
              </label>
            </details>
            {!simpleBankRent && (
              <AdvancedPurchase
                attention={
                  e.currency !== "EUR" ||
                  e.status !== data.status ||
                  !["REGULAR", "SMALL_BUSINESS"].includes(e.status) ||
                  e.items.some(
                    (i) =>
                      (hasInputSetting(i) && i.input !== 10000) ||
                      i.deduction !== 10000 ||
                      isReverse(i.vat),
                  )
                }
              >
                <summary>
                  {t("Advanced settings")} · {e.currency} ·{" "}
                  {t(vatStatusOptions.find((v) => v.value === e.status)!.label)}
                  {e.items.some(
                    (i) =>
                      i.deduction !== 10000 ||
                      (hasInputSetting(i) && i.input !== 10000),
                  ) && <> · {t("Adjusted deductions")}</>}
                </summary>
                <PurchaseSettings
                  expense={e}
                  current={data.status}
                  matchingCurrency={matchingCurrency}
                  fee={fee}
                  changeStatus={(status) => patch({ status })}
                  changeCurrency={switchCurrency}
                />
                {e.items.map((item, index) => (
                  <ItemDeductions
                    key={item.id}
                    expense={e}
                    item={item}
                    index={index}
                    amounts={preview.items[index]}
                    edit={edit}
                  />
                ))}
                {fee && (
                  <small>
                    {t(
                      "Reverse the bank conversion to change this fee or its payment.",
                    )}
                  </small>
                )}
                {(feeValue === undefined || e.valuations.length > 0) && (
                  <Valuations
                    assets={!!d.assets.length}
                    currency={e.currency}
                    amount={e.total}
                    date={needsDates ? (e.vatDate ?? e.date) : e.date}
                    values={e.valuations}
                    set={(valuations) => patch({ valuations })}
                  />
                )}
              </AdvancedPurchase>
            )}
            <ExpenseImpact
              draft={d}
              review={review}
              previousConfirmation={initial.expense.confirmed}
              openChecks={!created || dirty}
              jump={jump}
            />
          </fieldset>
          {(error || actions.error) && (
            <p ref={alert} tabIndex={-1} role="alert" className="error-message">
              {errorText(error || actions.error)}
            </p>
          )}
        </form>
      </InvalidAmounts.Provider>
    </Dialog>
  );
}
