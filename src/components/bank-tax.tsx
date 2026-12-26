/**
 * @file Coordinate classification and navigation for one bank row. Delegate
 * direct edits, invoice payments, tax review and expense matches to the forms
 * that own them. See docs/architecture.md for the local save boundary.
 */

"use client";

import { taxSettingsOn } from "@/lib/profile-history";
import { billPairs, type BillShare } from "@/lib/bill-pairs";
import { useState, useMemo, useId } from "react";
import {
  directTypes,
  draftOf,
  bankBalances,
  type Finance,
  type Classification,
  type Draft,
} from "@/lib/ledger";
import { FileCheck2, FileUp, Wallet } from "lucide-react";
import { type BankTransaction } from "@/lib/bank";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";
import { ExpenseEditor } from "./expenses/expense-editor";
import { ExpenseUnlink, ReverseSale } from "./bank-links";
import { Dialog, DrawerActions } from "./dialog";
import { allocationIndex, SplitSummary } from "./bank-split";
import { saveWithoutConfirming } from "./preview-actions";
import { type Actions } from "./finance-controls";
import {
  initialBankTask,
  bankNavigation,
  relatedConversions,
  type BankMode,
  type BankWorkflow,
} from "@/lib/bank-workflow";
import { expenseFromDebit, proposeExpenseLink } from "@/lib/expense-links";
import {
  DirectClassification,
  useDirectClassification,
} from "./direct-classification";
import { Incoming } from "./incoming-payment";
import { RecordedSale } from "./recorded-sale";
import { ExpenseMatches } from "./expense-matches";

type Props = { data: Finance; row: BankTransaction; actions: Actions };

/**
 * Coordinate unassigned amounts, personal shares and payment links. Draft choices are
 * reversible until the selected command is saved.
 */
export function Classification({
  data: current,
  row,
  actions: original,
  continuing,
  workflow,
}: Props & { continuing?: boolean; workflow: BankWorkflow }) {
  const [snapshot] = useState(current);
  const { t, formatDay, formatRate, formatCurrency, errorText } = useLanguage();
  const formId = useId();
  // Reclassification is staged locally. Cancel leaves the personal entry intact.
  const replacing =
    workflow.mode === "reclassify"
      ? snapshot.ledger.classifications.find(
          (x) => x.bankId === row.id && x.kind === "personal",
        )
      : undefined;
  const data = useMemo(
    () =>
      replacing
        ? {
            ...snapshot,
            ledger: {
              ...snapshot.ledger,
              classifications: snapshot.ledger.classifications.filter(
                (c) => c !== replacing,
              ),
            },
          }
        : snapshot,
    [snapshot, replacing],
  );
  const actions: Actions = replacing
    ? {
        ...original,
        save: (request, files) =>
          original.save(
            request.action === "expense" ||
              request.action === "receipt" ||
              request.action === "allocate"
              ? { ...request, replacePersonal: replacing.id }
              : request,
            files,
          ),
      }
    : original;
  const b = data.ledger;
  const used = bankBalances(b).get(row.id) ?? 0;
  const remaining = Math.abs(row.amountMinor) - used;
  const outgoing = row.amountMinor < 0;
  const task = initialBankTask(workflow, outgoing, used);
  const { initial } = task;
  const [pair, pickPair] = useState<BillShare[]>();
  const [mode, show] = useState<BankMode>(task.mode);
  const [incomeFlow, setIncomeFlow] = useState(initial === "income");
  const [selected, selectLink] = useState(task.selected);
  const [draft, edit] = useState<Draft | undefined>(() => {
    if (initial === "create" && outgoing && remaining > 0) return create();
    if (workflow.mode === "edit") {
      const e = b.expenses.find((e) => e.id === workflow.expenseId);
      if (e) return draftOf(b, e);
    }
  });

  const direct = useDirectClassification(
    { data, row, actions },
    workflow,
    remaining,
    mode === "direct" && !draft,
  );
  const {
    entry,
    saved: c,
    initialEntry,
    personal,
    maximum,
    valid,
    preserved,
    personalInput,
    personalEffect,
    update,
    save,
    setValidAmount,
  } = direct;
  const money = (value: number) => formatCurrency(value, row.currencyCode);
  const links = b.matches.filter((m) => m.bankId === row.id);
  const invoices = links.flatMap((link) =>
    b.allocations.filter(
      (a) => a.paymentId === link.paymentId && a.kind === "invoice",
    ),
  );
  const conversions = useMemo(() => relatedConversions(data, row), [data, row]);
  const { index, linksByRow } = useMemo(() => allocationIndex(b, t), [b, t]);
  const existing = useMemo(() => b.expenses.map(index.draft), [b, index]);
  const shares = linksByRow.get(row.id) ?? [];
  const mixed = shares.length > 0 && c?.kind === "personal";
  const split =
    shares.length > 0 && (mixed || shares.length > 1 || remaining > 0);
  const availableRow = useMemo(
    () => ({ ...row, amountMinor: -remaining }),
    [row, remaining],
  );

  function create() {
    return expenseFromDebit(
      row,
      remaining,
      taxSettingsOn(data, row.date).vatStatus,
    );
  }

  function propose(d: Draft, paymentId?: string) {
    actions.guard(() => edit(proposeExpenseLink(d, row, remaining, paymentId)));
  }

  const pairs = useMemo(
    () => (!outgoing || replacing ? [] : billPairs(existing, availableRow)),
    [existing, availableRow, outgoing, replacing],
  );
  function breakdown(parts: BillShare[]) {
    return parts.map((part) => {
      const e = b.expenses.find((e) => e.id === part.expenseId)!;
      return (
        <div key={e.id}>
          {e.supplier} · {e.reference} · {formatDay(e.date)} ·{" "}
          {formatRate(part.amount, e.currency)} ·{" "}
          {t(
            part.paymentId
              ? "Link to recorded payment"
              : "Create payment from transaction",
          )}
        </div>
      );
    });
  }
  const isNewExpense =
    draft && !b.expenses.some((e) => e.id === draft.expense.id);
  const suggestedPair = pairs.length === 1 ? pairs[0] : undefined;
  const suggestions = pairs.length > 0 && (
    <div className="bank-suggestions">
      {pairs.length === 1 ? (
        <strong>
          {t("These two bills add up to {amount}.", {
            amount: money(remaining),
          })}
        </strong>
      ) : (
        <strong>
          {t("Several pairs match. Check both references before saving.")}
        </strong>
      )}
      {pairs.map((parts, k) => (
        <div className="finance-stack" key={k}>
          {breakdown(parts)}
          <button
            type="button"
            className="button secondary"
            onClick={() =>
              actions.guard(() => {
                edit(undefined);
                pickPair(parts);
                show("bills");
              })
            }
          >
            {t("Review both bills")}
          </button>
        </div>
      ))}
    </div>
  );
  if (draft)
    return (
      <ExpenseEditor
        key={draft.expense.id}
        data={data}
        initial={draft}
        actions={actions}
        preferred={row}
        suggestions={
          <>
            {isNewExpense ? suggestions : null}
            <ExpenseMatches
              compact
              suggestedPair={isNewExpense ? suggestedPair : undefined}
              existing={existing}
              row={availableRow}
              propose={propose}
            />
          </>
        }
      />
    );

  /**
   * Check for unsaved changes before replacing the classification draft with an
   * allocation workflow.
   */
  function selectAllocation(action: () => void) {
    actions.guard(() => {
      update(initialEntry);
      setValidAmount(true);
      action();
    });
  }
  const removePersonal = (
    <button
      type="button"
      className="expense-link remove-personal"
      disabled={actions.busy}
      onClick={() => actions.dismiss(() => show("clear"))}
    >
      {t("Remove personal allocation")}
    </button>
  );
  const editingPersonal = mode === "direct" && personal && outgoing;
  const summary = split && (
    <SplitSummary
      row={row}
      links={shares}
      remaining={
        editingPersonal ? (valid ? maximum - entry.amount : null) : remaining
      }
      personal={editingPersonal ? { ...entry, confirmed: preserved } : c}
      edit={
        mode === "choose" || editingPersonal
          ? (e) => selectAllocation(() => edit(index.draft(e)))
          : undefined
      }
      unlink={(id) =>
        selectAllocation(() => {
          selectLink(id);
          show("unlink");
        })
      }
      personalActions={
        mixed &&
        (mode === "choose" || editingPersonal) && (
          <>
            {!editingPersonal && (
              <button
                className="expense-link"
                type="button"
                onClick={() => show("direct")}
              >
                {t("Edit amount")}
              </button>
            )}
            {removePersonal}
          </>
        )
      }
    >
      {editingPersonal && personalInput}
    </SplitSummary>
  );

  // Reverse has no editable fields. Switching a sale review must check its
  // draft before replacing the selected payment.
  const paymentPicker = invoices.length > 1 && (
    <label>
      {t("Select a payment")}
      <select
        value={selected || invoices[0].paymentId}
        onChange={(e) => {
          const key = e.target.value;
          if (mode === "reverse") selectLink(key);
          else actions.guard(() => selectLink(key));
        }}
      >
        {invoices.map((a) => (
          <option key={a.paymentId} value={a.paymentId}>
            {data.invoices.find((i) => i.id === a.target)?.number} ·{" "}
            {formatCurrency(a.amount, row.currencyCode)}
          </option>
        ))}
      </select>
    </label>
  );
  const selectedPayments = invoices.filter(
    (a) => a.paymentId === (selected || invoices[0].paymentId),
  );

  const navigation = bankNavigation(initial, mode, {
    incomeFlow,
    split,
    hasInvoices: invoices.length > 0,
    remaining,
  });
  const { matching, back, previewActions } = navigation;
  const reviewingPayment =
    mode === "choose" &&
    invoices.length === 1 &&
    !remaining &&
    b.payments.some(
      (p) => p.id === invoices[0].paymentId && p.currency !== row.currencyCode,
    );

  function title() {
    if (mode === "income") return t("Record business income");
    if (mode === "external") return t("Record an invoice issued elsewhere");
    if (mode === "direct" && incomeFlow)
      return t("Record income without an invoice");
    if (mode === "bills") return t("Review both bills");
    if (mode === "remove") return t("Remove transaction");
    if (mode === "clear")
      return t(mixed ? "Remove personal allocation" : "Clear classification");
    if (split && (mode === "direct" || mode === "choose"))
      return t("Edit split");
    if (mode === "direct" && c) return t("Edit classification");
    if (mode === "direct" && initial !== "income")
      return t(directTypes[entry.kind]);
    if (mode === "link") return t("Link to an existing expense");
    if (mode === "invoice") return t("Match invoice");
    if (mode === "unlink") {
      const share = shares.find(({ match }) => match.id === selected);
      return t(
        share?.match.created === "expense"
          ? "Undo classification"
          : "Undo match",
      );
    }
    if (mode === "reverse") return t("Unlink payment");
    if (mode === "direct" && initial === "income")
      return t("Record business income");
    if (replacing) return t("Reclassify");
    if (navigation.sale)
      return t(
        b.conversions.find(
          (item) => item.paymentId === (selected || invoices[0]?.paymentId),
        )?.confirmed
          ? "Payment details"
          : "Review for tax",
      );
    return t("Classify transaction");
  }
  return (
    <Dialog
      drawer={mode !== "remove" && mode !== "clear" && actions.drawer}
      title={title()}
      titleHelp={navigation.help}
      onKeyDown={previewActions ? saveWithoutConfirming : undefined}
      onClose={actions.close}
      toolbar={actions.toolbar}
      footer={
        <>
          {back && (
            <button
              type="button"
              className="button secondary"
              onClick={() =>
                actions.guard(() => {
                  if (mode === "direct") direct.reset();
                  if (back === "choose") setIncomeFlow(false);
                  show(back);
                })
              }
            >
              {t("Back")}
            </button>
          )}
          {!previewActions &&
            (!matching &&
            mode !== "unlink" &&
            remaining > 0 &&
            (continuing || !!used) ? (
              <>
                {!split && (
                  <small className="remainder-note">
                    {t("{amount} will stay unclassified.", {
                      amount: formatCurrency(remaining, row.currencyCode),
                    })}
                  </small>
                )}
                {!actions.skip && (
                  <button className="button secondary" onClick={actions.close}>
                    {t("Close")}
                  </button>
                )}
              </>
            ) : (
              <button className="button secondary" onClick={actions.close}>
                {t("Cancel")}
              </button>
            ))}
        </>
      }
    >
      <div className="bank-form finance-stack">
        {reviewingPayment ? null : split && mode !== "clear" && !matching ? (
          mode !== "direct" && summary
        ) : (
          <div className="bank-detail finance-stack">
            <strong>
              {row.description} ·{" "}
              {formatRate(row.amountMinor, row.currencyCode)}
            </strong>
            <span>
              {[row.account, formatDay(row.date), row.reference, row.externalId]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {matching ? (
              <span>
                {t(
                  mode === "reverse"
                    ? "Currently unallocated"
                    : "Available before this match",
                )}{" "}
                · {money(remaining)}
              </span>
            ) : (
              remaining > 0 && (
                <span>
                  {t("Allocated")} {formatRate(used, row.currencyCode)} ·{" "}
                  {t("Remaining")} {formatRate(remaining, row.currencyCode)}
                  <TermHelp term="allocation" />
                </span>
              )
            )}
            {row.original && (
              <span>
                {t("Original amount")}{" "}
                {formatRate(row.original.amount, row.original.currency)}
              </span>
            )}
            {!!row.fee?.amount && (
              <span>
                {t("Fee")} {formatRate(row.fee.amount, row.fee.currency)}
              </span>
            )}
          </div>
        )}
        {replacing && (
          <small>{t("Saving will replace the personal classification.")}</small>
        )}
        {(mode === "choose" || mode === "link") && suggestions}
        {mode === "bills" && pair && (
          <>
            {breakdown(pair)}
            <strong role="status">
              {t("Left after saving")} ·{" "}
              {money(
                remaining -
                  pair.reduce((total, share) => total + share.amount, 0),
              )}
            </strong>
            <DrawerActions>
              <button
                type="button"
                className="button primary"
                disabled={actions.busy}
                onClick={() =>
                  actions.save({
                    action: "bills",
                    revision: b.revision,
                    bankId: row.id,
                    parts: pair,
                  })
                }
              >
                {t("Link both bills")}
              </button>
            </DrawerActions>
          </>
        )}
        {mode === "choose" && (
          <>
            {!used && conversions.length > 0 && (
              <div className="finance-info">
                {t(
                  "This may be part of a recorded conversion. Link the original payment, converted principal or fee as a transfer to avoid counting it twice.",
                )}
                <button
                  className="button secondary"
                  onClick={() => {
                    update({ ...entry, kind: "transfer" });
                    show("direct");
                  }}
                >
                  {t("Related currency conversion")}
                </button>
              </div>
            )}
            {!split &&
              shares.map(({ expense, match }) => (
                <div key={match.id} className="finance-total">
                  <button
                    className="expense-link"
                    onClick={() => edit(index.draft(expense))}
                  >
                    {t("Edit expense")} · {expense.supplier} ·{" "}
                    {expense.reference && expense.reference + " · "}
                    {formatRate(match.bankAmount, row.currencyCode)}
                  </button>
                  <button
                    className="button small secondary"
                    onClick={() => {
                      selectLink(match.id);
                      show("unlink");
                    }}
                  >
                    {t("Unlink")}
                  </button>
                </div>
              ))}
            {paymentPicker}
            {selectedPayments.map((a) => {
              const conversion = b.conversions.find(
                (x) => x.paymentId === a.paymentId,
              )!;
              const i = data.invoices.find((i) => i.id === a.target)!;
              return (
                <RecordedSale
                  key={a.id}
                  invoice={i}
                  data={data}
                  row={row}
                  actions={actions}
                  conversion={conversion}
                  unlink={() => {
                    actions.guard(() => show("reverse"));
                  }}
                  edit={(d) => actions.guard(() => edit(d))}
                />
              );
            })}
            {outgoing && remaining > 0 && (
              <div className="finance-grid">
                <button
                  className="button primary"
                  onClick={() => edit(create())}
                >
                  {t(
                    continuing || used
                      ? "Add another expense"
                      : "Add as a new expense",
                  )}
                </button>
                <button
                  className="button secondary"
                  onClick={() => show("link")}
                >
                  {t("Link to an existing expense")}
                </button>
                {!c && (
                  <button
                    className="button secondary"
                    disabled={actions.busy}
                    onClick={() =>
                      save({
                        ...entry,
                        amount: remaining,
                        kind: "personal",
                        conversionId: undefined,
                        confirmed: false,
                      })
                    }
                  >
                    {t(
                      used
                        ? "Mark the remainder as personal"
                        : "Mark as personal",
                    )}
                  </button>
                )}
              </div>
            )}
            {!outgoing && remaining > 0 && (
              <div className="finance-grid">
                <button
                  className="button primary"
                  onClick={() => show("invoice")}
                >
                  {t("Match invoice")}
                </button>
                <button
                  className="button secondary"
                  onClick={() => {
                    setIncomeFlow(true);
                    show("income");
                  }}
                >
                  {t("Record business income")}
                </button>
                <button
                  className="button secondary"
                  disabled={actions.busy}
                  onClick={() =>
                    save({
                      ...entry,
                      kind: "personal",
                      vatDate: null,
                      vatMinor: null,
                      confirmed: false,
                    })
                  }
                >
                  {t("Mark as personal")}
                </button>
              </div>
            )}
            {!mixed && (!used || c) && (
              <button
                className="button secondary"
                onClick={() => show("direct")}
              >
                {c ? t(directTypes[c.kind]) : t("Other classifications")}
              </button>
            )}
            {!mixed && c && (
              <button
                className="button secondary"
                disabled={actions.busy}
                onClick={() => actions.dismiss(() => show("clear"))}
              >
                {t("Clear classification")}
              </button>
            )}
            {!used && !actions.skip && !replacing && (
              <button
                className="button small bank-remove"
                onClick={() => actions.dismiss(() => show("remove"))}
              >
                {t("Remove")}
              </button>
            )}
          </>
        )}
        {mode === "income" && (
          <section className="income-choices">
            <button
              aria-label={t("Match an existing invoice")}
              aria-describedby={formId + "-match"}
              type="button"
              onClick={() => show("invoice")}
            >
              <FileCheck2 size={20} aria-hidden />
              <span>
                <strong>{t("Match an existing invoice")}</strong>
                <small id={formId + "-match"}>
                  {t("Choose an outstanding invoice issued in Freiberio.")}
                </small>
              </span>
            </button>
            <button
              aria-label={t("Record an invoice issued elsewhere")}
              aria-describedby={formId + "-external"}
              type="button"
              disabled={!!used}
              onClick={() => show("external")}
            >
              <FileUp size={20} aria-hidden />
              <span>
                <strong>{t("Record an invoice issued elsewhere")}</strong>
                <small id={formId + "-external"}>
                  {t(
                    used
                      ? "This requires a fully unallocated payment."
                      : "Use the original amount, currency and optional PDF.",
                  )}
                </small>
              </span>
            </button>
            <button
              aria-label={t("Record income without an invoice")}
              aria-describedby={formId + "-direct"}
              type="button"
              disabled={!!used}
              onClick={() => {
                direct.startIncome();
                show("direct");
              }}
            >
              <Wallet size={20} aria-hidden />
              <span>
                <strong>{t("Record income without an invoice")}</strong>
                <small id={formId + "-direct"}>
                  {t(
                    used
                      ? "This requires a fully unallocated payment."
                      : "Classify the bank amount directly using a supporting reference.",
                  )}
                </small>
              </span>
            </button>
          </section>
        )}
        {(mode === "invoice" || mode === "external") && (
          <Incoming
            external={mode === "external"}
            data={data}
            row={row}
            actions={actions}
            initialId={
              workflow.mode === "invoice" ? workflow.invoiceId : undefined
            }
          />
        )}
        {mode === "link" && (
          <>
            {pairs.length > 0 && (
              <strong>{t("Or choose an individual bill")}</strong>
            )}
            <ExpenseMatches
              suggestedPair={suggestedPair}
              existing={existing}
              row={availableRow}
              propose={propose}
            />
          </>
        )}
        {mode === "direct" &&
          !used &&
          conversions.length > 0 &&
          entry.kind !== "transfer" && (
            <p className="posting-warning">
              {t(
                "This may be part of a recorded conversion. Link the original payment, converted principal or fee as a transfer to avoid counting it twice.",
              )}
            </p>
          )}
        {mode === "direct" && (
          <DirectClassification
            data={data}
            row={row}
            actions={actions}
            direct={direct}
            formId={formId}
            summary={summary}
            hasShares={!!shares.length}
            incomeFlow={incomeFlow}
            conversions={conversions}
          />
        )}
        {mode === "clear" && c && (
          <>
            <strong>
              {t(directTypes[c.kind])} ·{" "}
              {formatRate(c.amount, row.currencyCode)}
            </strong>
            {mixed && (
              <p>
                {t(
                  "This frees {amount} to link another expense. Existing payments and receipts stay linked.",
                  { amount: money(c.amount) },
                )}
              </p>
            )}
            {c.confirmed && <p className="posting-warning">{personalEffect}</p>}
            <div className="modal-footer">
              <button
                type="button"
                className="button secondary"
                onClick={actions.close}
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                className="button danger"
                disabled={actions.busy}
                onClick={() => save(null)}
              >
                {t(
                  mixed ? "Remove personal allocation" : "Clear classification",
                )}
              </button>
            </div>
          </>
        )}
        {mode === "remove" && (
          <div className="modal-footer">
            <button
              type="button"
              className="button secondary"
              onClick={actions.close}
            >
              {t("Cancel")}
            </button>
            <button
              className="button danger"
              disabled={actions.busy}
              onClick={() =>
                actions.save({
                  action: "remove",
                  id: row.id,
                  revision: b.revision,
                })
              }
            >
              {t("Remove transaction")}
            </button>
          </div>
        )}
        {mode === "unlink" && (
          <ExpenseUnlink
            data={data}
            row={row}
            actions={actions}
            matchId={selected}
          />
        )}
        {mode === "reverse" && (
          <>
            {paymentPicker}
            {selectedPayments.map((a) => (
              <ReverseSale
                key={a.id}
                available={remaining}
                data={data}
                row={row}
                actions={actions}
                invoice={data.invoices.find((i) => i.id === a.target)!}
                conversion={b.conversions.find(
                  (x) => x.paymentId === a.paymentId,
                )!}
              />
            ))}
          </>
        )}
        {actions.error && (
          <p role="alert" className="error-message">
            {errorText(actions.error)}
          </p>
        )}
      </div>
    </Dialog>
  );
}
