/**
 * @file Summarise how one booking is allocated and route actions to the shared
 * finance dialogs. The row can represent several payments even for one invoice.
 */

"use client";

import { taxSettingsOn } from "@/lib/profile-history";
import { ActionMenu } from "./action-menu";
import { useId } from "react";
import {
  ChevronDown,
  CircleAlert,
  FileCheck2,
  FileText,
  Link2,
  Pencil,
  ReceiptText,
  RefreshCw,
  MinusCircle,
  Unlink,
  UserRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import {
  directTypes,
  evidence,
  type Classification,
  type Expense,
  type Finance,
  type SalesInvoice,
  type Payment,
} from "@/lib/ledger";
import { statementParty, type BankTransaction } from "@/lib/bank";
import { invoicePath, taxViewPath } from "@/lib/routes";
import { ReceiptFile } from "./receipt-file";
import { WorkspaceLink } from "./navigation";
import { TermHelp } from "./term-help";
import { useLanguage } from "./language-provider";
import { formatVatPeriod } from "@/lib/vat-period";
import type { Actions } from "./finance-controls";
import type { BankWorkflow } from "@/lib/bank-workflow";

import { BankFacts, type ExpenseLink } from "./bank-split";

export type InvoicePayment = { invoice: SalesInvoice; payment: Payment };
type State = {
  label: string;
  amount: number;
  remaining: number;
  review: boolean;
  missing: boolean;
  direct?: Classification;
  sales: InvoicePayment[];
  fee?: Expense;
  proof: ReadonlyMap<string, ReturnType<typeof evidence>>;
  links: ExpenseLink[];
};

function Shortcut({
  icon: Icon,
  label,
  accessibleName = label,
  disabled,
  onClick,
  href,
}: {
  icon: LucideIcon;
  label: string;
  accessibleName?: string;
  disabled?: boolean;
  onClick?: () => void;
  href?: string;
}) {
  const props = {
    className: "bank-shortcut",
    "aria-label": accessibleName,
    title: accessibleName,
  };
  const content = (
    <>
      <Icon size={17} aria-hidden />
      <span>{label}</span>
    </>
  );
  return href ? (
    <WorkspaceLink {...props} prefetch={false} href={href}>
      {content}
    </WorkspaceLink>
  ) : (
    <button type="button" {...props} disabled={disabled} onClick={onClick}>
      {content}
    </button>
  );
}

function ExpenseEvidence({
  proof,
  expense,
  data,
  confirmed,
}: {
  expense: Expense;
  proof: State["proof"];
  data: Finance;
  confirmed?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <>
      <small>
        {t(proof.get(expense.id)!)}
        {confirmed !== undefined &&
          " · " + t(confirmed ? "Confirmed" : "Awaiting tax review")}
      </small>
      {data.ledger.documents
        .filter((file) => expense.documents.includes(file.id))
        .map((file) => (
          <ReceiptFile key={file.id} file={file} />
        ))}
    </>
  );
}

/**
 * Combine direct classifications with expense and sale links. Shortcuts send the
 * displayed ledger revision so the vault can reject stale actions.
 */
export function BankRow({
  row,
  state,
  data,
  actions,
  openBank,
  expanded,
  toggle,
}: {
  expanded: boolean;
  toggle: () => void;
  row: BankTransaction;
  state: State;
  data: Finance;
  actions: Actions;
  openBank: (id: string, workflow?: BankWorkflow) => void;
}) {
  const { t, formatRate, formatDay, dateLocale, formatCurrency } =
    useLanguage();
  const { sales, fee, links, direct, amount, remaining } = state;
  const invoiceCount = new Set(sales.map((s) => s.invoice.id)).size;
  const id = useId();
  const party = statementParty(row.description, row.counterparty) || row.externalId;
  const count = new Set(links.map((l) => l.expense.id)).size;
  const reference = [
    row.reference,
    invoiceCount === 1 && sales[0].invoice.number,
    direct?.reference,
    count === 1 && links[0].expense.reference,
  ].find((value) => value && value !== party);
  const debit = row.amountMinor < 0;
  const money = (n: number) => formatRate(n, row.currencyCode);
  const compact = (n: number) => formatCurrency(n, row.currencyCode);
  const date = new Date(row.date).toLocaleDateString(dateLocale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

  /**
   * Show an unfinished amount before any category label. Distinguish several payments
   * of one invoice from payments of several invoices.
   */
  function classification() {
    if (!amount) return t("Needs classification");
    if (remaining)
      return t("{amount} left to classify", { amount: compact(remaining) });
    if (direct && links.length) return t("Business and personal");
    if (count > 1) return t("{count} linked expenses", { count });
    if (links.length)
      return links[0].categories.length > 1
        ? t("Multiple categories")
        : links[0].categories[0];
    if (invoiceCount > 1)
      return t("{count} linked invoices", { count: invoiceCount });
    if (sales.length > 1)
      return t("1 invoice · {count} payments", { count: sales.length });
    if (sales.length) return t("Business income");
    switch (direct?.kind) {
      case "transfer":
        return t("Transfer");
      case "personalTax":
        return t("Personal tax");
      case "tax":
        return t("Tax payment or refund");
      case "standard":
      case "reduced":
      case "eu":
      case "domestic":
      case "export":
      case "small":
        return t("Business income");
      default:
        return state.label;
    }
  }
  const open = (workflow: BankWorkflow) => () => openBank(row.id, workflow);
  const classify = (entry: Classification | null) =>
    actions.save({
      action: "classify",
      bankId: row.id,
      entry,
      revision: data.ledger.revision,
    });
  const personal = () =>
    classify({
      id: direct?.id ?? crypto.randomUUID(),
      bankId: row.id,
      amount: remaining + (direct?.amount ?? 0),
      status: direct?.status ?? taxSettingsOn(data, row.date).vatStatus,
      kind: "personal",
      vatDate: null,
      vatMinor: null,
      reference: direct?.reference ?? row.reference ?? "",
      confirmed: false,
    });
  const shortcuts = ({ expense, match }: ExpenseLink) => (
    <>
      <Shortcut
        icon={Pencil}
        label={t("Edit expense")}
        disabled={actions.busy}
        onClick={open({ mode: "edit", expenseId: expense.id })}
      />
      <Shortcut
        icon={Unlink}
        label={t(match.created === "expense" ? "Undo classification" : "Undo match")}
        disabled={actions.busy}
        onClick={open({ mode: "unlink", matchId: match.id })}
      />
    </>
  );
  const invoiceActions = (sale?: InvoicePayment) => (
    <>
      {sale && !sale.invoice.external && (
        <Shortcut
          icon={FileText}
          label={t("View issued invoice")}
          href={invoicePath(sale.invoice.id)}
        />
      )}
      <Shortcut
        icon={Pencil}
        label={t(state.review ? "Review for tax" : "Edit payment details")}
        disabled={actions.busy}
        onClick={open({ mode: "sale", paymentId: sale?.payment.id })}
      />
      <Shortcut
        icon={Unlink}
        label={t("Unlink payment")}
        accessibleName={
          sale &&
          t("Unlink payment") +
            " · " +
            formatCurrency(sale.payment.amount, sale.payment.currency)
        }
        disabled={actions.busy}
        onClick={open({ mode: "reverse", paymentId: sale?.payment.id })}
      />
    </>
  );
  const mixed = direct?.kind === "personal" && links.length > 0;
  const personalActions = direct?.kind === "personal" && (
    <>
      <Shortcut
        icon={Pencil}
        label={t(mixed ? "Edit amount" : "Edit classification")}
        disabled={actions.busy}
        onClick={open({ mode: "direct" })}
      />
      {mixed ? (
        <Shortcut
          icon={MinusCircle}
          label={t("Remove personal allocation")}
          disabled={actions.busy}
          onClick={open({ mode: "clear" })}
        />
      ) : (
        <Shortcut
          icon={RefreshCw}
          label={t("Reclassify")}
          disabled={actions.busy}
          onClick={open({ mode: "reclassify" })}
        />
      )}
    </>
  );
  const items: React.ComponentProps<typeof ActionMenu>["items"] = [];
  if (remaining > 0) {
    const section = amount ? classification() : undefined;
    if (debit)
      items.push(
        {
          label: t(amount ? "Add another expense" : "Create expense"),
          run: open({ mode: "create" }),
          section,
          touch: !amount,
        },
        {
          label: t("Link to an existing expense"),
          run: open({ mode: "link" }),
          section,
          touch: !amount,
        },
      );
    else
      items.push(
        {
          label: t("Match invoice"),
          run: open({ mode: "invoice" }),
          touch: true,
        },
        {
          label: t("Record business income"),
          run: open({ mode: "income" }),
          touch: true,
        },
      );
    if (!direct)
      items.push({
        label: t(
          amount ? "Mark the remainder as personal" : "Mark as personal",
        ),
        run: personal,
        section,
        touch: !amount,
      });
    if (!amount) {
      const types = debit
        ? (["transfer", "tax", "personalTax", "refund", "other"] as const)
        : ([
            "transfer",
            "tax",
            "refund",
            "other",
            "standard",
            "reduced",
            "eu",
            "domestic",
            "export",
            "small",
          ] as const);
      for (const kind of types)
        items.push({
          label: t(
            kind === "transfer"
              ? "Transfer"
              : kind === "tax"
                ? debit
                  ? "VAT payment"
                  : "VAT refund"
                : kind === "personalTax"
                  ? "Personal tax"
                  : directTypes[kind],
          ),
          run: open({ mode: "direct", kind }),
        });
      items.push({
        label: t("Remove transaction"),
        run: open({ mode: "remove" }),
        danger: true,
      });
    }
  }
  for (const [index, { expense, match }] of links.entries()) {
    const section =
      links.length > 1 || remaining || direct
        ? [
            links.length > 1 ? String(index + 1) : "",
            expense.supplier,
            expense.reference,
            money(match.bankAmount),
          ]
            .filter(Boolean)
            .join(" · ")
        : undefined;
    items.push(
      {
        label: t("Edit expense"),
        run: open({ mode: "edit", expenseId: expense.id }),
        section,
      },
      {
        label: t(match.created === "expense" ? "Undo classification" : "Undo match"),
        run: open({ mode: "unlink", matchId: match.id }),
        section,
      },
    );
  }
  for (const { invoice, payment } of sales) {
    const section =
      invoice.number + " · " + formatCurrency(payment.amount, payment.currency);
    if (!invoice.external) items.push({
      label: t("View issued invoice"),
      href: invoicePath(invoice.id),
      section,
    });
    items.push(
      {
        label: t(state.review ? "Review for tax" : "Edit payment details"),
        run: open({ mode: "sale", paymentId: payment.id }),
        section,
      },
      {
        label: t("Unlink payment"),
        run: open({ mode: "reverse", paymentId: payment.id }),
        section,
      },
    );
  }
  if (direct) {
    const section = links.length ? t(directTypes[direct.kind]) : undefined;
    items.push(
      {
        label: t(mixed ? "Edit split" : "Edit classification"),
        run: open({ mode: "direct" }),
        section,
      },
      {
        label: t(mixed ? "Remove personal allocation" : "Clear classification"),
        run: open({ mode: "clear" }),
        section,
      },
    );
    if (!mixed && direct.kind === "personal")
      items.push({
        label: t("Reclassify"),
        run: open({ mode: "reclassify" }),
        section,
      });
  }
  return (
    <tbody className="bank-row" aria-label={row.description}>
      <tr className="bank-line">
        <th scope="row">
          <button
            type="button"
            className="bank-party"
            aria-expanded={expanded}
            aria-controls={expanded ? id : undefined}
            onClick={toggle}
          >
            <ChevronDown size={16} aria-hidden />
            <span>
              <strong>{party}</strong>
              {reference && <small>{reference}</small>}
            </span>
          </button>
        </th>
        <td className="bank-date">
          <time dateTime={row.date}>{date}</time>
        </td>
        <td className="bank-assignment">
          <div className="bank-classification">
            <span className="bank-status">
              {!amount && <CircleAlert size={16} aria-hidden />}
              <span>
                <span>{classification()}</span>
                {amount > 0 && state.review && (
                  <WorkspaceLink className="bank-review-link" href={taxViewPath(true, row.date.slice(0, 4)) + "#transaction-" + row.id}>
                    {t("Awaiting tax review")}
                  </WorkspaceLink>
                )}
              </span>
            </span>
            <div className="bank-actions bank-quick" id={id + "-actions"}>
              {!expanded &&
                !remaining &&
                !direct &&
                links.length === 1 &&
                shortcuts(links[0])}
              {!expanded &&
                sales.length > 0 &&
                invoiceActions(sales.length === 1 ? sales[0] : undefined)}
              {remaining > 0 && (
                <>
                  {debit ? (
                    <>
                      <Shortcut
                        icon={ReceiptText}
                        label={t(
                          amount ? "Add another expense" : "Create expense",
                        )}
                        disabled={actions.busy}
                        onClick={open({ mode: "create" })}
                      />
                      <Shortcut
                        icon={Link2}
                        label={t("Link to an existing expense")}
                        disabled={actions.busy}
                        onClick={open({ mode: "link" })}
                      />
                    </>
                  ) : (
                    <>
                      <Shortcut
                        icon={FileCheck2}
                        label={t("Match invoice")}
                        disabled={actions.busy}
                        onClick={open({ mode: "invoice" })}
                      />
                      <Shortcut
                        icon={Wallet}
                        label={t("Record business income")}
                        disabled={actions.busy}
                        onClick={open({ mode: "income" })}
                      />
                    </>
                  )}
                  {!direct && (
                    <Shortcut
                      icon={UserRound}
                      label={t(
                        amount
                          ? "Mark the remainder as personal"
                          : "Mark as personal",
                      )}
                      disabled={actions.busy}
                      onClick={personal}
                    />
                  )}
                </>
              )}

              {!expanded && !remaining && personalActions}
            </div>
            <ActionMenu
              className="bank-action-toggle"
              context={
                (party || row.description) + " · " + money(row.amountMinor)
              }
              label={t("More actions for {name}", {
                name: party || row.description,
              })}
              disabled={actions.busy}
              items={items}
            />
          </div>
        </td>
        <td className="bank-amount">
          <strong className={debit ? "" : "bank-positive"}>
            {debit ? "−" : "+"}
            {compact(Math.abs(row.amountMinor))}
          </strong>
        </td>
      </tr>
      {expanded && (
        <tr id={id} className="bank-expanded">
          <td colSpan={4}>
            <div className="bank-breakdown">
              <BankFacts row={row} />
              <div className="bank-allocations">
                {amount > 0 && (
                  <div className="finance-total">
                    <strong>
                      {t("Allocated")} · {money(amount)}<TermHelp term="allocation" />
                    </strong>
                    {remaining > 0 && (
                      <strong>
                        {t("Remaining")} · {money(remaining)}
                      </strong>
                    )}
                  </div>
                )}
                {links.map((link) => {
                  const { expense, match, confirmed } = link;
                  const categories = link.categories.join(" · ");
                  return (
                    <div
                      className="bank-share"
                      key={match.id}
                      role="group"
                      aria-label={
                        expense.supplier +
                        " · " +
                        categories +
                        " · " +
                        money(match.bankAmount)
                      }
                    >
                      <div className="finance-total">
                        <strong>
                          {expense.supplier} · {money(match.bankAmount)}
                        </strong>
                        <div className="bank-actions">{shortcuts(link)}</div>
                      </div>
                      <span>
                        {categories} · {formatDay(expense.date)}
                        {expense.reference && " · " + expense.reference}
                      </span>
                      <ExpenseEvidence
                        proof={state.proof}
                        data={data}
                        expense={expense}
                        confirmed={
                          links.length > 1 || direct ? confirmed : undefined
                        }
                      />
                    </div>
                  );
                })}
                {sales.map(({ invoice, payment }) => (
                  <div
                    className="bank-share"
                    key={payment.id}
                    role="group"
                    aria-label={
                      invoice.number +
                      " · " +
                      formatCurrency(payment.amount, payment.currency)
                    }
                  >
                    <strong>
                      {invoice.number} · {invoice.client}
                    </strong>
                    {invoice.external && (
                      <span>{t("Invoice issued elsewhere")} · {formatDay(invoice.date)}</span>
                    )}
                    <span>
                      {t("Payment date")} · {formatDay(payment.date)} ·{" "}
                      {formatRate(payment.amount, payment.currency)}
                    </span>
                    <div className="bank-actions">
                      {invoiceActions({ invoice, payment })}
                    </div>
                  </div>
                ))}
                {fee && (
                  <div className="bank-share">
                    <div className="finance-total">
                      <strong>
                        {t("Fee")} · {fee.supplier} ·{" "}
                        {formatRate(fee.total, fee.currency)}
                      </strong>
                      <div className="bank-actions">
                        <Shortcut
                          icon={Pencil}
                          label={t("Edit expense")}
                          disabled={actions.busy}
                          onClick={open({ mode: "edit", expenseId: fee.id })}
                        />
                      </div>
                    </div>
                    {fee.reference && (
                      <span>
                        {t("Document reference")} · {fee.reference}
                      </span>
                    )}
                    <ExpenseEvidence data={data} expense={fee} proof={state.proof} />
                  </div>
                )}
                {direct && (
                  <div className="bank-share">
                    <strong>
                      {t(directTypes[direct.kind])} · {money(direct.amount)}
                    </strong>
                    {direct.reference && (
                      <span>
                        {t("Document reference")} · {direct.reference}
                      </span>
                    )}
                    {direct.vatMinor !== null && (
                      <span>
                        {t("VAT")} · {money(direct.vatMinor)}
                      </span>
                    )}
                    {direct.vatDate && (
                      <span>
                        {t("VAT reporting period")} · {formatVatPeriod(direct.vatDate, taxSettingsOn(data, direct.vatDate).vatFrequency, dateLocale)}
                      </span>
                    )}
                    <small>
                      {t(
                        direct.confirmed ? "Confirmed" : "Awaiting tax review",
                      )}
                    </small>
                    {personalActions && (
                      <div className="bank-actions">{personalActions}</div>
                    )}
                  </div>
                )}
                <div className="finance-actions">
                  <span>
                    {t("Tax review")} ·{" "}
                    {t(
                      !amount
                        ? "Needs classification"
                        : state.review
                          ? "Awaiting tax review"
                          : "Confirmed",
                    )}
                    <TermHelp term="review" />
                  </span>
                  {direct && state.missing && (
                    <span className="finance-badge review">
                      {t("Missing evidence")}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </td>
        </tr>
      )}
    </tbody>
  );
}
