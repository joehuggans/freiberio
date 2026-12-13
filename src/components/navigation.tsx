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

type NavigationGuard = {
  register: (message: string) => () => void;
  confirmLeave: () => boolean;
  clear: () => void;
};
const NavigationContext = createContext<NavigationGuard | null>(null);

export function NavigationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const blockers = useRef(new Map<symbol, string>());
  const [blocked, setBlocked] = useState(false);
  const register = useCallback((message: string) => {
    const key = Symbol();
    blockers.current.set(key, message);
    setBlocked(true);
    return () => {
      blockers.current.delete(key);
      setBlocked(blockers.current.size > 0);
    };
  }, []);
  const confirmLeave = useCallback(() => {
    const message = blockers.current.values().next().value;
    return !message || window.confirm(message);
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
      if (!cancelled) uninstall = installHistoryGuard(window, confirmLeave);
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
    () => ({ register, confirmLeave, clear }),
    [register, confirmLeave, clear],
  );
  return (
    <NavigationContext.Provider value={value}>
      {children}
    </NavigationContext.Provider>
  );
}
export function useNavigationGuard() {
  const context = useContext(NavigationContext);
  if (!context) throw new Error("NavigationProvider is missing.");
  return context;
}
export function useUnsavedChanges(dirty: boolean, message: string) {
  const { register } = useNavigationGuard();
  useEffect(
    () => (dirty ? register(message) : undefined),
    [dirty, message, register],
  );
}
export function WorkspaceLink({
  onNavigate,
  ...props
}: React.ComponentProps<typeof Link>) {
  const { confirmLeave } = useNavigationGuard();
  return (
    <Link
      {...props}
      onNavigate={(event) => {
        // Clicking the active page is a no-op, not a request to discard its form.
        if (
          typeof props.href === "string" &&
          props.href === window.location.pathname + window.location.search
        ) {
          event.preventDefault();
          return;
        }
        if (!confirmLeave()) {
          event.preventDefault();
          return;
        }
        onNavigate?.(event);
      }}
    />
  );
}
