/**
 * @file Category search and browsing for new items and expense filters. Suggestions
 * use only the current workspace through src/lib/category-search.ts.
 */

"use client";

import { useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  BookOpen,
  BriefcaseBusiness,
  Building2,
  Car,
  Check,
  ChevronDown,
  Ellipsis,
  Landmark,
  Megaphone,
  Monitor,
  Paperclip,
  Plane,
  Scale,
  Search,
  ShieldCheck,
  Globe,
  type LucideIcon,
} from "lucide-react";
import {
  selectableCategoryIds,
  expenseCategories,
  type Category,
} from "@/lib/expense-categories";
import { categorySuggestions, filterCategoryIds, searchCategories } from "@/lib/category-search";
import type { Expense } from "@/lib/ledger";
import { reportingRules } from "@/lib/tax-rules";
import { Dialog } from "./dialog";
import { useLanguage } from "./language-provider";

type Group = (typeof expenseCategories)[Category]["group"];

const groups: Record<Group, LucideIcon> = {
  "Software and online services": Globe,
  "Equipment and assets": Monitor,
  "Office and communications": Paperclip,
  Premises: Building2,
  "Client work": BriefcaseBusiness,
  "Professional services": Scale,
  Learning: BookOpen,
  Marketing: Megaphone,
  Travel: Plane,
  Vehicles: Car,
  Finance: Landmark,
  "Insurance and membership": ShieldCheck,
  Other: Ellipsis,
};

type Props = {
  expenses: Expense[];
  supplier: string;
  value: string;
  set: (id: string) => void;
  all?: boolean;
};

/**
 * Return focus to the trigger after the nested picker closes, including when a
 * selection changes the surrounding form.
 */
export function CategoryPicker(props: Props) {
  const { t } = useLanguage();
  const [open, show] = useState(false);
  const current = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    show(false);
    requestAnimationFrame(() =>
      trigger.current?.focus({ preventScroll: true }),
    );
  }
  return (
    <>
      <button
        type="button"
        className="category-trigger"
        ref={trigger}
        aria-label={t("Expense category")}
        aria-describedby={current}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => show(true)}
      >
        <span id={current}>
          {props.value
            ? t(expenseCategories[props.value as Category].label)
            : t("All categories")}
        </span>
        <ChevronDown size={16} aria-hidden />
      </button>
      {open &&
        createPortal(
          <CategoryDialog {...props} close={close} />,
          document.body,
        )}
    </>
  );
}

/**
 * Include previously used retired keys in filter mode. Only offer selectable
 * categories for a new purchase.
 */
function CategoryDialog({
  expenses,
  supplier,
  value,
  set,
  all,
  close,
}: Props & { close: () => void }) {
  const { t } = useLanguage();
  const [query, search] = useState("");
  const [group, browse] = useState<Group>();
  const input = useRef<HTMLInputElement>(null);
  const history = useMemo(
    () => categorySuggestions(expenses, supplier),
    [expenses, supplier],
  );
  const choices = useMemo(
    () => all ? filterCategoryIds(expenses) : selectableCategoryIds,
    [all, expenses],
  );
  const searching = !!query.trim();
  const results = searching
    ? searchCategories(query, choices)
    : choices.filter((id) => expenseCategories[id].group === group);
  function choose(id: string) {
    set(id);
    close();
  }
  function showGroup(next?: Group) {
    browse(next);
    search("");
    input.current?.focus();
    input.current?.closest("dialog")?.scrollTo(0, 0);
  }
  return (
    <Dialog wide title={t("Expense category")} onClose={close}>
      <div
        className="category-picker"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && e.target === input.current) {
            e.preventDefault();
            if (results.length) choose(results[0]);
          }
          if (
            !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)
          )
            return;
          if (
            e.target === input.current &&
            ["ArrowLeft", "ArrowRight"].includes(e.key)
          )
            return;
          const options = [
            ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
              "button[data-choice]",
            ),
          ];
          const index = options.indexOf(e.target as HTMLButtonElement);
          const forward = e.key === "ArrowDown" || e.key === "ArrowRight";
          const next =
            index < 0
              ? forward
                ? 0
                : options.length - 1
              : index + (forward ? 1 : -1);
          e.preventDefault();
          (options[next] ?? input.current)?.focus();
        }}
      >
        <div className="category-search">
          <Search aria-hidden size={18} />
          <input
            ref={input}
            data-initial-focus
            aria-label={t("Search all categories")}
            placeholder={t("Search all categories")}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        {searching || group ? (
          <>
            <div className="finance-total">
              <button
                type="button"
                className="expense-link"
                onClick={() => showGroup()}
              >
                <ArrowLeft size={16} aria-hidden /> {t("All groups")}
              </button>
              <strong aria-live="polite">
                {!searching && group
                  ? t(group)
                  : results.length === 1
                    ? t("1 result")
                    : t("{count} results", { count: results.length })}
              </strong>
            </div>
            <div className="category-results">
              {results.map((id) => {
                const c = expenseCategories[id];
                return (
                  <button
                    type="button"
                    key={id}
                    data-choice
                    aria-label={t(c.label)}
                    aria-pressed={id === value}
                    onClick={() => choose(id)}
                  >
                    <strong>
                      {t(c.label)}{" "}
                      {id === value && <Check size={16} aria-hidden />}
                    </strong>
                    <small>
                      {t(c.description)}
                      {reportingRules.categories[id] === "review" &&
                        " · " + t("Needs review")}
                    </small>
                  </button>
                );
              })}
              {!results.length && <p>{t("No matches found")}</p>}
            </div>
          </>
        ) : (
          <>
            {all && (
              <button
                className="expense-link"
                type="button"
                data-choice
                onClick={() => choose("")}
              >
                {t("All categories")}
              </button>
            )}
            {(
              [
                [t("For {supplier}", { supplier }), history.related],
                [t("Recent choices"), history.recent],
                [t("Frequently used"), history.frequent],
              ] as const
            ).map(
              ([label, ids]) =>
                ids.length > 0 && (
                  <section key={label} className="category-suggestions">
                    <h3>{label}</h3>
                    {ids.map((id) => (
                      <button
                        type="button"
                        data-choice
                        key={id}
                        onClick={() => choose(id)}
                      >
                        {t(expenseCategories[id].label)}
                      </button>
                    ))}
                  </section>
                ),
            )}
            <h3>{t("All groups")}</h3>
            <div className="category-groups">
              {(Object.keys(groups) as Group[]).map((name) => {
                const Icon = groups[name];
                return (
                  <button
                    key={name}
                    type="button"
                    data-choice
                    onClick={() => showGroup(name)}
                  >
                    <Icon size={20} aria-hidden />
                    {t(name)}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
