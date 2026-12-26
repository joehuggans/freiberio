/**
 * @file Edit a direct classification without creating a payment. Keep the
 * draft mounted in the parent drawer while it switches between views.
 */

"use client";

import { taxSettingsOn } from "@/lib/profile-history";
import { useState } from "react";
import {
  directTypes,
  values,
  type Finance,
  type Classification,
  type Conversion,
} from "@/lib/ledger";
import {
  includedVat,
  incomeTypes,
  type IncomeType,
} from "@/lib/external-invoice";
import { ExportHelp, IncomeStatus, IncomeVat } from "./income-fields";
import { type BankTransaction } from "@/lib/bank";
import { useLanguage } from "./language-provider";
import { VatPeriodField } from "./vat-period-field";
import { useUnsavedChanges } from "./navigation";
import { DrawerActions } from "./dialog";
import { PreviewActions } from "./preview-actions";
import {
  Money,
  PostingEstimate,
  reviewMessage,
  type Actions,
} from "./finance-controls";
import { classificationReview, type BankWorkflow } from "@/lib/bank-workflow";

type Props = { data: Finance; row: BankTransaction; actions: Actions };

/**
 * The split summary, chooser and form share one classification. Only an
 * active direct edit should block navigation on unsaved changes.
 */
export function useDirectClassification(
  { data, row, actions }: Props,
  workflow: BankWorkflow,
  remaining: number,
  active: boolean,
) {
  const { t, formatCurrency } = useLanguage();
  const b = data.ledger;
  const c = b.classifications.find((x) => x.bankId === row.id);
  const rowStatus = taxSettingsOn(data, row.date).vatStatus;
  const outgoing = row.amountMinor < 0;
  const [needsType, setNeedsType] = useState(false);
  const incomeKind = rowStatus === "SMALL_BUSINESS" ? "small" : "standard";
  const [initialEntry] = useState<Classification>(
    () =>
      c ?? {
        id: crypto.randomUUID(),
        bankId: row.id,
        amount: remaining,
        status: rowStatus,
        kind:
          workflow.mode === "direct" && workflow.kind
            ? workflow.kind
            : workflow.mode === "income"
              ? incomeKind
              : outgoing
                ? "personal"
                : "transfer",
        vatDate: null,
        reference: row.reference ?? "",
        vatMinor:
          workflow.mode === "direct" && workflow.kind && rowStatus === "REGULAR"
            ? includedVat(remaining, workflow.kind)
            : null,
        confirmed: false,
      },
  );
  const [draftEntry, update] = useState(initialEntry);
  const [incomeDay, setIncomeDay] = useState(initialEntry.vatDate ?? row.date);
  const [validAmount, setValidAmount] = useState(true);
  const review = classificationReview(row, b, initialEntry, draftEntry, {
    incomeDay,
    needsType,
    validAmount,
  });
  const { entry, personal, maximum } = review;
  useUnsavedChanges(
    active && review.edited && !actions.busy,
    t("Discard unsaved changes?"),
  );
  const money = (value: number) => formatCurrency(value, row.currencyCode);
  const personalEffect =
    c?.kind === "personal" && outgoing
      ? t(
          "This removes {amount} from private withdrawals until you confirm it again. Profit stays the same.",
          { amount: money(c.amount) },
        )
      : t(
          "This removes the classification from the tax preview until you confirm it again.",
        );
  const save = (entry: Classification | null) =>
    actions.save({
      action: "classify",
      revision: b.revision,
      bankId: row.id,
      entry,
    });

  const personalInput = personal && outgoing && (
    <Money
      label={t("Personal amount")}
      currency={row.currencyCode}
      value={entry.amount}
      positive
      maximum={maximum}
      onValidityChange={setValidAmount}
      set={(amount) => update({ ...entry, amount })}
    />
  );

  function reset() {
    update(initialEntry);
    setNeedsType(false);
    setIncomeDay(initialEntry.vatDate ?? row.date);
    setValidAmount(true);
  }

  function startIncome() {
    update({
      ...initialEntry,
      kind: incomeKind,
      vatMinor: null,
      vatDate: null,
    });
    setIncomeDay(row.date);
    setValidAmount(true);
    setNeedsType(true);
  }

  return {
    ...review,
    initialEntry,
    saved: c,
    remaining,
    needsType,
    personalEffect,
    personalInput,
    setNeedsType,
    setValidAmount,
    setIncomeDay,
    update,
    save,
    reset,
    startIncome,
  };
}

export function DirectClassification({
  data,
  row,
  actions,
  direct,
  formId,
  summary,
  hasShares,
  incomeFlow,
  conversions,
}: Props & {
  direct: ReturnType<typeof useDirectClassification>;
  formId: string;
  summary: React.ReactNode;
  hasShares: boolean;
  incomeFlow: boolean;
  conversions: Conversion[];
}) {
  const { t, formatDay, formatCurrency } = useLanguage();
  const {
    entry,
    initialEntry,
    saved: c,
    remaining,
    needsType,
    showPeriod,
    personal,
    maximum,
    valid,
    preview,
    preserved,
    edited,
    personalInput,
    personalEffect,
    setNeedsType,
    setValidAmount,
    setIncomeDay,
    update,
    save,
  } = direct;
  const b = data.ledger;
  const outgoing = row.amountMinor < 0;
  const money = (value: number) => formatCurrency(value, row.currencyCode);
  const editingPersonal = personal && outgoing;
  const split = !!summary;
  const sales = entry.kind === "standard" || entry.kind === "reduced";
  return (
    <form
      id={formId}
      className="finance-stack"
      onSubmit={(ev) => {
        ev.preventDefault();
        const submit = (ev.nativeEvent as SubmitEvent).submitter;
        const confirmed =
          submit instanceof HTMLButtonElement && submit.value === "confirm";
        if (
          !preview ||
          preserved ||
          actions.busy ||
          (confirmed && preview.reason)
        )
          return;
        void save({ ...entry, confirmed });
      }}
    >
      {summary}
      {!hasShares && (
        <label>
          {t(incomeFlow ? "Type of income" : "Category")}
          <select
            required
            value={needsType ? "" : entry.kind}
            onChange={(ev) => {
              setValidAmount(true);
              setNeedsType(false);
              const kind = ev.target.value as Classification["kind"];
              update({
                ...entry,
                kind,
                conversionId: undefined,
                vatMinor:
                  entry.status === "REGULAR"
                    ? includedVat(remaining + (c?.amount ?? 0), kind)
                    : null,
                vatDate: null,
                amount: remaining + (c?.amount ?? 0),
              });
            }}
          >
            {needsType && (
              <option value="" disabled>
                {t("Select…")}
              </option>
            )}
            {values(directTypes)
              .filter((k) =>
                incomeFlow
                  ? incomeTypes.includes(k as IncomeType)
                  : outgoing
                    ? [
                        "personal",
                        "transfer",
                        "tax",
                        "personalTax",
                        "refund",
                        "other",
                      ].includes(k)
                    : k !== "personalTax",
              )
              .map((k) => (
                <option key={k} value={k}>
                  {t(directTypes[k])}
                </option>
              ))}
          </select>
        </label>
      )}
      {entry.kind === "transfer" && conversions.length > 0 && (
        <label>
          {t("Related currency conversion")}
          <select
            value={entry.conversionId ?? ""}
            onChange={(ev) =>
              update({
                ...entry,
                conversionId: ev.target.value || undefined,
              })
            }
          >
            <option value="">{t("None")}</option>
            {conversions.map((conv) => (
              <option key={conv.id} value={conv.id}>
                {formatDay(conv.date)} · {conv.source} ·{" "}
                {
                  data.invoices.find(
                    (i) =>
                      i.id ===
                      b.allocations.find((a) => a.paymentId === conv.paymentId)
                        ?.target,
                  )?.number
                }
              </option>
            ))}
          </select>
        </label>
      )}
      {!split && personalInput}
      {!split && editingPersonal && valid && (
        <small role="status">
          {maximum === entry.amount
            ? t("Fully allocated")
            : t("{amount} will stay unclassified.", {
                amount: money(maximum - entry.amount),
              })}
        </small>
      )}
      {!needsType && entry.kind === "export" && <ExportHelp />}
      {!needsType && !personal && (
        <label>
          {t("Document reference")}
          <input
            value={entry.reference}
            onChange={(ev) => update({ ...entry, reference: ev.target.value })}
          />
        </label>
      )}
      {showPeriod && (
        <div className="finance-grid income-vat">
          <VatPeriodField
            settings={data}
            value={entry.vatDate}
            original={initialEntry.vatDate}
            reference={row.date}
            suggestion={row.date}
            source="bank"
            onChange={setIncomeDay}
          />
          {sales && (
            <IncomeVat
              key={entry.kind}
              kind={entry.kind}
              amount={entry.amount}
              value={entry.vatMinor}
              currency={row.currencyCode}
              valid={setValidAmount}
              set={(vatMinor) => update({ ...entry, vatMinor })}
            />
          )}
        </div>
      )}
      {!outgoing &&
        !needsType &&
        incomeTypes.includes(entry.kind as IncomeType) && (
          <IncomeStatus
            current={data.status}
            status={entry.status}
            set={(status) => {
              setValidAmount(true);
              update({
                ...entry,
                status,
                vatDate: null,
                vatMinor:
                  status === "REGULAR"
                    ? (entry.vatMinor ?? includedVat(entry.amount, entry.kind))
                    : null,
              });
            }}
          />
        )}
      {preview?.reason && (
        <p className="posting-warning">{t(reviewMessage(preview.reason))}</p>
      )}
      {!personal && preview && (
        <PostingEstimate
          entries={preview.entries}
          frequency={
            taxSettingsOn(data, entry.vatDate || row.date).vatFrequency
          }
        />
      )}
      <DrawerActions>
        <PreviewActions
          actions={actions}
          form={formId}
          disabled={actions.busy || !valid}
          eligible={!!preview && !preview.reason}
          confirmed={preserved}
          advancesBatch={
            !!actions.skip && (!outgoing || entry.amount === maximum)
          }
          unchanged={!edited}
          cancel={t("Cancel")}
          confirmLabel={
            personal && valid
              ? t("Confirm {amount} as personal", {
                  amount: money(entry.amount),
                })
              : undefined
          }
          explanation={
            personal && preview && !preview.reason && !preserved
              ? t(
                  outgoing
                    ? "Recorded as a private withdrawal. Profit stays the same."
                    : "Recorded as a private contribution. Profit stays the same.",
                )
              : undefined
          }
          warning={
            c?.confirmed && edited && valid
              ? t(
                  "Saving without confirmation removes the previous entry from the tax preview.",
                ) +
                " " +
                (c.kind === "personal" && outgoing
                  ? t("Private withdrawal · {amount}. Profit stays the same.", {
                      amount: money(c.amount),
                    })
                  : "")
              : undefined
          }
          reopen={{
            id: row.id,
            kind: "bank",
            revision: b.revision,
            effect: personalEffect,
          }}
        />
      </DrawerActions>
    </form>
  );
}
