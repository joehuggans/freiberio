/**
 * @file Native modal and drawer behaviour shared across workspace editors. Coordinate
 * focus, visible viewport changes and the closing transition with the owning form.
 */

"use client";

import { useLanguage } from "@/components/language-provider";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { TermHelp, type BookkeepingTerm } from "./term-help";

const ActionsTarget = createContext<HTMLElement | null>(null);

export type DrawerRef = React.RefObject<HTMLDialogElement | null>;

/**
 * Keep the native modal, focus containment and scroll lock until the CSS transition
 * finishes. A cancelled transition (e.g. reduced motion) also ends it.
 */
export async function exitDrawer(ref: DrawerRef, leave: () => void) {
  const dialog = ref.current;
  if (!dialog?.open) return leave();
  if (dialog.inert) return;
  dialog.inert = true;
  const transitions = dialog.getAnimations();
  if (transitions.length)
    await Promise.allSettled(
      transitions.map((animation) => animation.finished),
    );
  if (ref.current === dialog && dialog.open) leave();
}

/**
 * The controls can use state from the form while living outside its scroll area.
 * Submit buttons must explicitly point to the owning form.
 */
export function DrawerActions({ children }: { children: React.ReactNode }) {
  const target = useContext(ActionsTarget);
  return target ? createPortal(children, target) : null;
}

/**
 * Open enclosing details panels before focusing a hidden validation target and
 * bringing it into view.
 */
export function revealField(field: HTMLElement) {
  let parent = field.parentElement;
  while (parent) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
    parent = parent.parentElement;
  }
  field.focus({ preventScroll: true });
  field.scrollIntoView({ block: "center" });
}

/**
 * Manage the native dialog lifecycle. In drawer mode keep the focused control visible
 * when a mobile keyboard changes the usable viewport.
 */
export function Dialog({
  title,
  children,
  onClose,
  onKeyDown,
  wide = false,
  drawer = false,
  titleHelp,
  toolbar,
  footer,
}: {
  title: string;
  wide?: boolean;
  drawer?: DrawerRef | false;
  titleHelp?: BookkeepingTerm;
  toolbar?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  onClose: () => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLDialogElement>;
}) {
  const { t } = useLanguage();
  const titleId = useId();
  const modalRef = useRef<HTMLDialogElement>(null);
  const ref = drawer || modalRef;
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog
      .querySelector<HTMLElement>("[data-initial-focus]")
      ?.focus({ preventScroll: true });
    const viewport = drawer ? window.visualViewport : null;
    const resize = () => {
      if (!viewport) return;
      dialog.style.setProperty("--viewport-height", viewport.height + "px");
      dialog.style.setProperty("--viewport-top", viewport.offsetTop + "px");
      const field = document.activeElement;
      if (
        field instanceof HTMLElement &&
        field.closest(".drawer-body") &&
        dialog.contains(field)
      ) {
        field.scrollIntoView({ block: "nearest" });
      }
    };
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    return () => {
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      dialog.close();
      dialog.inert = false;
    };
  }, [drawer, ref]);
  return (
    <dialog
      ref={ref}
      onKeyDown={onKeyDown}
      className={`modal${drawer ? " drawer" : wide ? " modal-wide" : ""}`}
      onInvalidCapture={(event) => {
        const field = event.target;
        if (
          drawer &&
          field instanceof HTMLElement &&
          field ===
            event.currentTarget.querySelector(
              "input:invalid, select:invalid, textarea:invalid",
            )
        )
          revealField(field);
      }}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === ref.current) {
          const r = ref.current.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            onClose();
        }
      }}
      aria-labelledby={titleId}
    >
      <header>
        {titleHelp ? (
          <div className="dialog-heading">
            <h2 id={titleId}>{title}</h2>
            <TermHelp term={titleHelp} />
          </div>
        ) : (
          <h2 id={titleId}>{title}</h2>
        )}
        <button
          className="icon-button"
          type="button"
          aria-label={t("Close dialog")}
          onClick={onClose}
        >
          <X size={20} />
        </button>
        {toolbar}
      </header>
      {drawer ? (
        <ActionsTarget.Provider value={target}>
          <div className="drawer-body">{children}</div>
          <footer className="modal-footer drawer-footer" ref={setTarget}>
            {footer}
          </footer>
        </ActionsTarget.Provider>
      ) : (
        children
      )}
    </dialog>
  );
}

export function DiscardChanges({
  onKeep,
  onDiscard,
  children,
}: {
  onKeep: () => void;
  onDiscard: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <Dialog title={t("Discard changes?")} onClose={onKeep}>
      {children}
      <div className="modal-footer">
        <button
          type="button"
          className="button secondary"
          data-initial-focus
          onClick={onKeep}
        >
          {t("Keep editing")}
        </button>
        <button type="button" className="button danger" onClick={onDiscard}>
          {t("Discard changes")}
        </button>
      </div>
    </Dialog>
  );
}
