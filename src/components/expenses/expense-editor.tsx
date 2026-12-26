/**
 * @file Own the expense draft from open to save. Sections edit the same
 * draft and read one review. Keep manual choices and queued files here so
 * hiding a section or cancelling deletion cannot clear them.
 */

"use client";

import {
  useState,
  useMemo,
  useEffect,
  useRef,
  useId,
  type ReactNode,
} from "react";
import {
  yearEndConversionFee,
  conversionFees,
  isReverse,
} from "@/lib/accounting";
import type { BankTransaction } from "@/lib/bank";
import type { CurrencyCode } from "@/lib/billing";
import {
  startingExpenseDraft,
  patchExpense,
  changeExpenseCurrency,
  expenseItemChange,
  updateExpenseAsset,
} from "@/lib/expense-draft";
import {
  expenseChanges,
  expenseCommand,
  expenseLinks,
  expenseReview,
} from "@/lib/expense-review";
import {
  expenseAllocations,
  draftOf,
  feeStatementIndex,
  type Expense,
  type Item,
  type Draft,
  type Asset,
  type Finance,
} from "@/lib/ledger";
import { ExpenseSplits } from "../bank-split";
import { Dialog, revealField } from "../dialog";
import { Payments } from "../expense-payments";
import {
  InvalidAmounts,
  YearEndCheck,
  type Actions,
} from "../finance-controls";
import { useLanguage } from "../language-provider";
import { useUnsavedChanges } from "../navigation";
import { saveWithoutConfirming } from "../preview-actions";
import {
  ExpenseDetails,
  ExpenseNotes,
  ExpenseSettings,
} from "./expense-details";
import { ExpenseEvidence, useExpenseFiles } from "./expense-evidence";
import { ExpenseItems } from "./expense-items";
import { ExpenseFooter, ExpenseReview } from "./expense-review";
import { ExpenseVat } from "./expense-vat";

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
  suggestions?: ReactNode;
  section?: ExpenseSection;
}) {
  const { t, formatRate, errorText } = useLanguage();
  const [startingDraft] = useState(() => startingExpenseDraft(initial));
  const [draft, change] = useState(startingDraft);
  // These choices guide future suggestions even if the relevant controls are hidden.
  const manualPeriod = useRef(false);
  const manualStatus = useRef(false);
  const [deleting, setDeleting] = useState(section === "delete");
  // A basis switch changes the display only. Preserve the authoritative amount
  // (even when no whole-cent net amount can reproduce the original gross).
  const [basis, setBasis] = useState<Record<string, boolean>>({});
  const { expense } = draft;
  const { ledger } = data;
  const originals = useExpenseFiles(expense, ledger.documents, actions.busy);
  const { files, error, checking } = originals;

  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error || actions.error) alert.current?.focus();
  }, [error, actions.error]);

  const statementFor = useMemo(() => feeStatementIndex(data), [data]);
  const statement = statementFor(draft);
  const fee = draft.payments.some((p) => p.method === "conversion");
  const feeValue = useMemo(
    () => (fee ? conversionFees(data).get(expense.id) : undefined),
    [data, fee, expense.id],
  );
  // An existing payment can already have a proposed link when the editor
  // opens. Compare with the saved bill for confirmation and no-write Done.
  const saved = useMemo(() => {
    const stored = ledger.expenses.find((x) => x.id === expense.id);
    return stored && draftOf(ledger, stored);
  }, [ledger, expense.id]);

  const [invalidAmounts, setInvalidAmounts] = useState(0);
  const allocations = useMemo(
    () => expenseAllocations(data, draft),
    [data, draft],
  );
  const blocked =
    allocations.invalid || invalidAmounts > 0 || checking || actions.busy;

  const [datesLinked, setDatesLinked] = useState(false);
  const sameDates =
    datesLinked &&
    [expense.serviceDate, expense.received, expense.vatDate].every(
      (date) => date === expense.date,
    );

  const pendingFiles = files.length > 0;
  const review = expenseReview(data, draft, {
    saved,
    feeValue,
    statement,
    pendingFiles,
  });

  const { preview, needsDates, stillConfirmed, domestic } = review;
  const { matchingCurrency, simpleBankRent, splitContext } = expenseLinks(
    data,
    draft,
    allocations,
  );
  const created = !saved;
  const { dirty, unchanged } = expenseChanges(draft, {
    startingDraft,
    initial,
    saved,
    pendingFiles,
    checking,
  });
  useUnsavedChanges(dirty && !actions.busy, t("Discard unsaved changes?"));

  function patch(update: Partial<Expense>, updatedAssets?: Asset[]) {
    if (update.status !== undefined) manualStatus.current = true;
    change(
      patchExpense(
        draft,
        data,
        update,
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
      (expense.total ||
        draft.payments.length ||
        expense.items.some((i) => i.amount)) &&
      !window.confirm(
        t(
          "Change currency and reset amounts, rates and payment links in this draft?",
        ),
      )
    )
      return;
    setBasis({});
    change(changeExpenseCurrency(draft, data, currency, created, preferred));
  }

  function edit(item: Item, changes: Partial<Item>) {
    const { update, assets } = expenseItemChange(draft, item, changes, {
      fee,
      created,
      domestic,
    });
    if (changes.vat !== undefined && isReverse(changes.vat))
      setDatesLinked(false);
    patch(update, assets);
  }

  function linkDates(linked: boolean) {
    setDatesLinked(linked);
    if (!linked) return;
    manualPeriod.current = false;
    const day = expense.date || null;
    patch({ serviceDate: day, received: day, vatDate: day });
  }

  function changePeriod(vatDate: string) {
    manualPeriod.current = vatDate !== review.suggestedDay;
    patch({ vatDate });
  }

  const formId = useId();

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
    return (
      <ConfirmExpenseDeletion
        data={data}
        saved={saved}
        actions={actions}
        cancel={section === "delete" ? actions.close : () => setDeleting(false)}
      />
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
        <ExpenseFooter
          actions={actions}
          formId={formId}
          ledger={ledger}
          expenseId={expense.id}
          saved={saved?.expense}
          preferred={preferred}
          allocations={allocations}
          review={review}
          blocked={blocked}
          unchanged={unchanged}
          jump={jump}
        />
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
          draft={draft}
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
              draft,
              ledger.revision,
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
            <ExpenseDetails expense={expense} patch={patch} />
            <ExpenseItems
              expenses={ledger.expenses}
              draft={draft}
              preview={preview}
              fee={fee}
              formId={formId}
              basis={basis}
              setBasis={setBasis}
              patch={patch}
              edit={edit}
              updateAsset={(asset, values) =>
                change(updateExpenseAsset(draft, asset, values))
              }
            />
            <ExpenseEvidence
              expense={expense}
              stored={ledger.documents}
              originals={originals}
              statement={statement}
              feeValue={feeValue}
              review={review}
              formId={formId}
              patch={patch}
            />
            {yearEndConversionFee(draft) && (
              <YearEndCheck
                fee
                date={draft.payments[0].date}
                checked={!!expense.oneOffConversionFee}
                onChange={(checked) =>
                  patch({ oneOffConversionFee: checked || undefined })
                }
              />
            )}
            <Payments
              key={expense.currency}
              data={data}
              expense={expense}
              payments={draft.payments}
              allocations={allocations}
              set={(payments) => change({ ...draft, payments })}
              preferred={preferred}
            />
            {needsDates && (
              <ExpenseVat
                data={data}
                expense={expense}
                initial={initial.expense}
                review={review}
                created={created}
                sameDates={sameDates}
                linkDates={linkDates}
                changePeriod={changePeriod}
                patch={patch}
              />
            )}
            <ExpenseNotes expense={expense} patch={patch} />
            {!simpleBankRent && (
              <ExpenseSettings
                draft={draft}
                current={data.status}
                review={review}
                matchingCurrency={matchingCurrency}
                fee={fee}
                feeValue={feeValue}
                patch={patch}
                edit={edit}
                switchCurrency={switchCurrency}
              />
            )}
            <ExpenseReview
              expense={expense}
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

/**
 * Describe the saved record and the payments that deletion would release.
 * Pending changes belong to the editor and remain available on cancellation.
 */
function ConfirmExpenseDeletion({
  data,
  saved,
  actions,
  cancel,
}: {
  data: Finance;
  saved: Draft;
  actions: Actions;
  cancel: () => void;
}) {
  const { t, formatDay, formatRate, errorText } = useLanguage();
  const bill = saved.expense;
  const matches = saved.payments.flatMap((p) => p.links);
  const rows = new Map(data.rows.map((r) => [r.id, r]));

  function back() {
    if (!actions.busy) cancel();
  }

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
                revision: data.ledger.revision,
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
