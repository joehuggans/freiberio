/**
 * @file Resolve bank drawer entry points and preview direct classifications.
 * These decisions use the draft snapshot. The ledger rechecks the final command.
 */

import { directPreview } from "./accounting";
import type { BankTransaction } from "./bank";
import {
  conversionLeg,
  personalLimit,
  sameClassification,
  type Classification,
  type Finance,
  type Ledger,
} from "./ledger";

/**
 * Initial task for a statement row. It lets callers open a particular match or review
 * directly instead of starting from the generic chooser.
 */
export type BankWorkflow =
  | {
      mode:
        | "choose"
        | "create"
        | "link"
        | "income"
        | "remove"
        | "clear"
        | "reclassify"
        | "batch";
    }
  | { mode: "sale" | "reverse"; paymentId?: string }
  | { mode: "invoice"; invoiceId?: string }
  | { mode: "direct"; kind?: Classification["kind"] }
  | { mode: "edit"; expenseId: string }
  | { mode: "unlink"; matchId: string };

export type BankMode =
  | "bills"
  | "choose"
  | "link"
  | "direct"
  | "income"
  | "external"
  | "invoice"
  | "remove"
  | "clear"
  | "reverse"
  | "unlink";

/**
 * A fresh batch row goes straight to the likely editor. Partly allocated rows
 * need the chooser first. A saved sale uses the chooser with a selected payment.
 */
export function initialBankTask(
  workflow: BankWorkflow,
  outgoing: boolean,
  used: number,
) {
  const initial =
    workflow.mode === "batch" && !used
      ? outgoing
        ? "create"
        : "invoice"
      : workflow.mode;
  const mode: BankMode =
    initial === "income" ||
    initial === "direct" ||
    initial === "link" ||
    initial === "remove" ||
    initial === "clear" ||
    initial === "invoice" ||
    initial === "reverse" ||
    initial === "unlink"
      ? initial
      : "choose";
  const selected =
    workflow.mode === "unlink"
      ? workflow.matchId
      : workflow.mode === "sale" || workflow.mode === "reverse"
        ? (workflow.paymentId ?? "")
        : "";
  return { initial, mode, selected };
}

/**
 * The initial task determines whether Back has a destination. Income opens
 * its own chooser, while reversing a saved sale returns to the payment.
 * Forms with their own preview actions must keep the generic footer hidden.
 */
export function bankNavigation(
  initial: BankWorkflow["mode"],
  mode: BankMode,
  {
    incomeFlow,
    split,
    hasInvoices,
    remaining,
  }: {
    incomeFlow: boolean;
    split: boolean;
    hasInvoices: boolean;
    remaining: number;
  },
) {
  const matching =
    mode === "invoice" ||
    mode === "external" ||
    mode === "reverse" ||
    mode === "bills";
  const review = mode === "choose" && hasInvoices;
  const sale = initial === "sale" || (review && !remaining);
  const backToIncome = incomeFlow && mode !== "income";
  const back =
    mode !== "choose" &&
    (backToIncome ||
      initial === "choose" ||
      initial === "batch" ||
      initial === "reclassify" ||
      (initial === "sale" && mode === "reverse"));
  const previewActions = mode === "direct" || review;

  function help() {
    if (mode === "link") return "expense";
    if (mode === "invoice" || sale || mode === "reverse") return "received";
    if (mode === "choose" && split) return "allocation";
    if (mode === "choose" || mode === "remove") return "transaction";
  }

  return {
    matching,
    sale,
    previewActions,
    back: back ? (backToIncome ? "income" : "choose") : undefined,
    help: help(),
  } as const;
}

/** A transfer can explain a second bank row for an existing conversion. */
export function relatedConversions(data: Finance, row: BankTransaction) {
  const b = data.ledger;
  const payments = new Map(b.payments.map((p) => [p.id, p]));
  const currencies = new Map(data.rows.map((r) => [r.id, r.currencyCode]));
  const targets = new Map(
    b.matches.map((m) => [m.paymentId, currencies.get(m.bankId)]),
  );
  return b.conversions.filter((c) =>
    conversionLeg(
      c,
      payments.get(c.paymentId)!,
      row,
      targets.get(c.paymentId)!,
    ),
  );
}

/**
 * Use the booking day as a proposed period only for applicable income.
 * Suggesting the date alone must not trigger a discard prompt. Personal
 * shares can use only the amount left after existing payment links.
 */
export function classificationReview(
  row: BankTransaction,
  b: Ledger,
  initialEntry: Classification,
  draftEntry: Classification,
  {
    incomeDay,
    needsType,
    validAmount,
  }: {
    incomeDay: string;
    needsType: boolean;
    validAmount: boolean;
  },
) {
  const outgoing = row.amountMinor < 0;
  const showPeriod =
    !needsType &&
    !outgoing &&
    draftEntry.status === "REGULAR" &&
    ["standard", "reduced", "eu", "domestic", "export"].includes(
      draftEntry.kind,
    );
  const entry = showPeriod ? { ...draftEntry, vatDate: incomeDay } : draftEntry;
  const edited =
    !needsType &&
    !sameClassification(
      entry,
      showPeriod && !initialEntry.vatDate
        ? { ...initialEntry, vatDate: row.date }
        : initialEntry,
    );
  const personal = entry.kind === "personal";
  const maximum = personalLimit(row, b.matches);
  const valid =
    !needsType &&
    validAmount &&
    entry.amount > 0 &&
    (!personal || entry.amount <= maximum);
  const preview = valid ? directPreview(entry, row, entry.status) : null;
  const preserved = initialEntry.confirmed && !edited && valid;
  return {
    entry,
    showPeriod,
    edited,
    personal,
    maximum,
    valid,
    preview,
    preserved,
  };
}
