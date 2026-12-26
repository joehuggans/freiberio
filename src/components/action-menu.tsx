/**
 * @file Row actions in a native popover. Keyboard navigation follows visible actions
 * and dismissal can return focus to the trigger.
 */

"use client";

import { useId, useRef, useState, useLayoutEffect } from "react";
import { Ellipsis } from "lucide-react";
import { WorkspaceLink } from "./navigation";

type Item = {
  label: string;
  section?: string;
  danger?: boolean;
  touch?: boolean;
} & ({ run: () => void } | { href: string });

/**
 * Use the browser's popover state as the source of truth. Hidden menu items are
 * excluded from arrow-key navigation at narrow widths.
 */
export function ActionMenu({
  label,
  showLabel,
  items,
  disabled,
  context,
  className = "icon-button",
}: {
  label: string;
  context?: string;
  showLabel?: boolean;
  items: Item[];
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const controls = () =>
    Array.from(
      menu.current!.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ).filter((el) => el.offsetWidth);
  function close() {
    menu.current?.hidePopover();
    button.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) return;
    const panel = menu.current!;
    const anchor = button.current!;

    /**
     * Reposition against the visible trigger and choose a side for the narrow-screen
     * sheet. Close when scrolling removes the trigger from view.
     */
    function place() {
      if (!panel.matches(":popover-open")) return;
      const rect = anchor.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > innerHeight) {
        panel.hidePopover();
        return;
      }
      const above = rect.top - 12;
      const below = innerHeight - rect.bottom - 12;
      const flip = below < panel.scrollHeight && above > below;
      // Leave the selected row alongside the sheet, including at the end of the list.
      const bounds =
        anchor.closest(".bank-line, .entry-row")?.getBoundingClientRect() ??
        rect;
      const topSpace = bounds.top - 8;
      const bottomSpace = innerHeight - bounds.bottom - 8;
      const atTop = topSpace > bottomSpace;
      panel.style.setProperty(
        "--sheet-height",
        Math.max(120, atTop ? topSpace : bottomSpace) + "px",
      );
      panel.classList.toggle("sheet-above", atTop);
      panel.style.setProperty(
        "--space",
        Math.max(100, flip ? above : below) + "px",
      );
      panel.style.setProperty(
        "--left",
        Math.max(8, Math.min(rect.right, innerWidth - 8) - panel.offsetWidth) +
          "px",
      );
      panel.style.setProperty(
        "--top",
        (flip ? rect.top - panel.offsetHeight - 5 : rect.bottom + 5) + "px",
      );
    }
    place();
    controls()[0]?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);
  return (
    <>
      <button
        ref={button}
        className={className}
        type="button"
        disabled={disabled}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        popoverTarget={id}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            menu.current?.showPopover();
          }
        }}
      >
        <Ellipsis size={19} aria-hidden />
        {showLabel && label}
      </button>
      <div
        id={id}
        ref={menu}
        className="action-menu"
        role="menu"
        aria-label={label}
        popover="auto"
        onToggle={(e) => {
          const visible = e.currentTarget.matches(":popover-open");
          setOpen(visible);
          if (!visible && document.activeElement === document.body)
            button.current?.focus({ preventScroll: true });
        }}
        onKeyDown={(e) => {
          if (e.key === "Tab" || e.key === "Escape") {
            if (e.key === "Escape") e.preventDefault();
            close();
            return;
          }
          const all = controls(),
            index = all.indexOf(document.activeElement as HTMLElement);
          const next = (
            {
              ArrowUp: index - 1,
              ArrowDown: index + 1,
              Home: 0,
              End: all.length - 1,
            } as Record<string, number>
          )[e.key];
          if (typeof next === "number") {
            e.preventDefault();
            all[(next + all.length) % all.length]?.focus();
          }
        }}
      >
        {open && context && (
          <div role="none" className="sheet-context">
            {context}
          </div>
        )}
        {open &&
          items.map((item, index) => {
            const title =
              item.section && item.section !== items[index - 1]?.section;
            const attrs = {
              role: "menuitem",
              tabIndex: -1,
              className: item.danger ? "danger" : "",
              "aria-label": item.section
                ? item.label + " · " + item.section
                : item.label,
            };
            return (
              <div
                key={index}
                role="none"
                className={item.touch ? "touch-choice" : undefined}
              >
                {title && <strong>{item.section}</strong>}
                {"href" in item ? (
                  <WorkspaceLink href={item.href} {...attrs} onClick={close}>
                    {item.label}
                  </WorkspaceLink>
                ) : (
                  <button
                    type="button"
                    {...attrs}
                    onClick={() => {
                      close();
                      item.run();
                    }}
                  >
                    {item.label}
                  </button>
                )}
              </div>
            );
          })}
      </div>
    </>
  );
}
