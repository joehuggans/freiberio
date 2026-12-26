/**
 * @file Contextual explanations for bookkeeping terms. Keep the display copy in the
 * translation catalogue and the underlying rules in docs/business-rules.md.
 */

"use client";

import { CircleHelp } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { Message } from "@/lib/i18n";
import { useLanguage } from "./language-provider";

const definitions = {
  vatExpense: [
    "VAT reporting period",
    "This is the return in which the purchase appears. For ordinary input VAT, Freiberio uses the later of the supply date and the day you received the invoice. Reverse charge has its own timing rules. If you already filed for that period, check whether you need to correct the return.",
  ],
  serviceDate: [
    "Service completion date",
    "Use the date you finished the work. For a service period, use its last day. For example, if you invoice in April for all of March, enter 31 March. Freiberio uses this date to suggest the VAT reporting period.",
  ],
  vatIncome: [
    "VAT reporting period",
    "This is the return in which the sale appears. Freiberio suggests the service date for a matched invoice and the transaction date for other income. Check which applies to your VAT accounting method. If you already filed for that period, check whether you need to correct the return.",
  ],
  vatValuation: [
    "VAT valuation",
    "This is the sale amount for your VAT return, excluding VAT. You may need to report the sale even when no VAT is due. Freiberio suggests the monthly rate from Germany’s finance ministry (BMF), which can differ from your bank’s rate.",
  ],
  incomeValuation: [
    "EÜR valuation",
    "To calculate profit, Freiberio uses the euro value of the payment when you first had access to it. For a same-day conversion, the suggested value equals the bank credit plus any fee. The fee counts as a separate expense.",
  ],
  expense: [
    "Expense",
    "A purchase you record in Freiberio with its supplier, cost, category, tax details and supporting documents. The payments you record determine whether it is unpaid, partially paid or paid.",
  ],
  payment: [
    "Payment",
    "A record of how much you paid towards an expense, when and how. You can record several payments for one expense. A cash payment needs no bank transaction.",
  ],
  transaction: [
    "Bank transaction",
    "One entry imported from your bank statement. You can link it to an expense payment or a client invoice, or classify it separately, for example as personal. Unlinking it leaves the entry in Bank.",
  ],
  allocation: [
    "Allocated amount",
    "The part of a bank transaction assigned to a payment or classification. If one transfer covers two bills, allocate only the amount for each bill to its expense.",
  ],
  receipt: [
    "Supplier invoice or receipt",
    "Attach the seller’s invoice or receipt to an expense as evidence of the purchase. Uploading it leaves the payment status unchanged. You create bills for your own clients under Invoices.",
  ],
  review: [
    "Tax review",
    "Tax review lists saved records that still need checking. Classify new transactions in Bank first. Completing a review adds eligible amounts to your tax preview without filing a return.",
  ],
  matching: [
    "Matching status",
    "Shows whether recorded bank payments are linked to bank transactions. An expense can be paid but still unmatched if you recorded the payment before importing the statement.",
  ],
  received: [
    "Client payment",
    "Money you received towards an issued invoice. Matching a bank credit to the invoice records the payment and reduces the outstanding balance. A client can pay in instalments.",
  ],
} as const satisfies Record<string, readonly [Message, Message]>;

export type BookkeepingTerm = keyof typeof definitions;

/**
 * Position the explanation near its trigger using the visible viewport, including
 * when space below the field is limited.
 */
export function TermHelp({ term }: { term: BookkeepingTerm }) {
  const { t } = useLanguage();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [title, description] = definitions[term];

  // Keep the native popover in its owning dialog, above the scrolling drawer.
  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current!;
    const panel = popover.current!;
    const viewport = window.visualViewport;
    function place() {
      if (!panel.matches(":popover-open")) return;
      const rect = button.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + 10;
      const top = (viewport?.offsetTop ?? 0) + 10;
      const right = left + (viewport?.width ?? innerWidth) - 20;
      const bottom = top + (viewport?.height ?? innerHeight) - 20;
      if (rect.bottom < top || rect.top > bottom || !button.getClientRects().length) {
        panel.hidePopover();
        return;
      }
      const above = rect.top - top - 6;
      const below = bottom - rect.bottom - 6;
      panel.style.maxWidth = right - left + "px";
      panel.style.maxHeight = Math.max(above, below) + "px";
      const flip = panel.offsetHeight > below && above > below;
      const x = rect.left + (rect.width - panel.offsetWidth) / 2;
      panel.style.left = Math.max(left, Math.min(x, right - panel.offsetWidth)) + "px";
      panel.style.top = (flip ? rect.top - panel.offsetHeight - 6 : rect.bottom + 6) + "px";
    }
    place();
    panel.focus({ preventScroll: true });
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
    };
  }, [open]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="term-help"
        aria-label={t("Explain {term}", { term: t(title) })}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        popoverTarget={id}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <CircleHelp size={15} aria-hidden />
      </button>
      <span
        ref={popover}
        id={id}
        role="dialog"
        popover="auto"
        tabIndex={-1}
        aria-label={t(title)}
        aria-describedby={id + "-description"}
        className="term-definition"
        onToggle={(event) => setOpen(event.currentTarget.matches(":popover-open"))}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            event.currentTarget.hidePopover();
            trigger.current?.focus({ preventScroll: true });
          }
        }}
        onBlur={(event) => {
          if (event.relatedTarget && event.relatedTarget !== trigger.current)
            event.currentTarget.hidePopover();
        }}
      >
        {open && (
          <>
            <span className="term-title">{t(title)}</span>
            <span id={id + "-description"}>{t(description)}</span>
          </>
        )}
      </span>
    </>
  );
}
