/**
 * @file Coordinate unsaved work across links, browser history and page unload. See
 * src/lib/navigation-history.ts for restoring a cancelled Back or Forward action.
 */

"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { installHistoryGuard } from "@/lib/navigation-history";

type Blocker = { message: string; preservesDraft?: (path: string) => boolean };
type NavigationGuard = {
  hasChanges: () => boolean;
  register: (blocker: Blocker) => () => void;
  confirmLeave: (path?: string) => boolean;
  clear: () => void;
};

const NavigationContext = createContext<NavigationGuard | null>(null);

/**
 * Collect active form blockers and ask once using the first applicable message. The
 * lock and restore flows can clear them before leaving.
 */
export function NavigationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const blockers = useRef(new Map<symbol, Blocker>());
  const [blocked, setBlocked] = useState(false);
  const register = useCallback((blocker: Blocker) => {
    const key = Symbol();
    blockers.current.set(key, blocker);
    setBlocked(true);
    return () => {
      blockers.current.delete(key);
      setBlocked(blockers.current.size > 0);
    };
  }, []);
  const confirmLeave = useCallback((path?: string) => {
    for (const { message, preservesDraft } of blockers.current.values()) {
      if (path && preservesDraft?.(path)) continue;
      return window.confirm(message);
    }
    return true;
  }, []);
  const clear = useCallback(() => {
    blockers.current.clear();
    setBlocked(false);
  }, []);
  useEffect(() => {
    // Let Next install its own history wrappers first. Deferring also avoids
    // retaining a retired wrapper during React's development effect replay.
    let cancelled = false;
    let uninstall: (() => void) | undefined;
    queueMicrotask(() => {
      if (!cancelled)
        uninstall = installHistoryGuard(window, () =>
          confirmLeave(window.location.pathname),
        );
    });
    return () => {
      cancelled = true;
      uninstall?.();
    };
  }, [confirmLeave]);
  useEffect(() => {
    if (!blocked) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!blockers.current.size) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [blocked]);
  const value = useMemo(
    () => ({
      register,
      confirmLeave,
      clear,
      hasChanges: () => blockers.current.size > 0,
    }),
    [register, confirmLeave, clear],
  );
  return (
    <NavigationContext.Provider value={value}>
      {children}
    </NavigationContext.Provider>
  );
}

/** Read the current guard. Calling outside NavigationProvider is a setup error. */
export function useNavigationGuard() {
  const context = useContext(NavigationContext);
  if (!context) throw new Error("NavigationProvider is missing.");
  return context;
}

/**
 * Register a blocker only while the form is dirty. The optional predicate exempts
 * destinations that retain this draft, such as profile tabs.
 */
export function useUnsavedChanges(
  dirty: boolean,
  message: string,
  preservesDraft?: Blocker["preservesDraft"],
) {
  const { register } = useNavigationGuard();
  useEffect(
    () => (dirty ? register({ message, preservesDraft }) : undefined),
    [dirty, message, preservesDraft, register],
  );
}

/**
 * Check the destination before navigating. Reselecting the active URL can reset local
 * filters while preserving an open form.
 */
export function WorkspaceLink({
  onNavigate,
  onReselect,
  ...props
}: React.ComponentProps<typeof Link> & { onReselect?: () => void }) {
  const { confirmLeave } = useNavigationGuard();
  return (
    <Link
      {...props}
      onNavigate={(event) => {
        // An active link can reset list filters without discarding the page's form.
        if (
          typeof props.href === "string" &&
          props.href === window.location.pathname + window.location.search
        ) {
          event.preventDefault();
          onReselect?.();
          return;
        }
        const path = typeof props.href === "string" ? props.href : undefined;
        if (!confirmLeave(path)) {
          event.preventDefault();
          return;
        }
        onNavigate?.(event);
      }}
    />
  );
}
