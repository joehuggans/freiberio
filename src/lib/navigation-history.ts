/**
 * @file Browser history integration for unsaved workspace forms. The initial position
 * comes from the root layout before hydration. See docs/architecture.md.
 */

const positionKey = "freiberioHistoryPosition";

// The root head captures this before Next's first hydration history write.
// A client module can load after that write, so reading at module scope is too late.
type Host = Pick<
  Window,
  "history" | "addEventListener" | "removeEventListener"
> & {
  __freiberioHistoryPosition?: unknown;
};

/**
 * Track positions without replacing Next.js's history state or adding dummy entries.
 * A cancelled Back/Forward returns to the original entry before Next handles
 * popstate.
 * @returns Cleanup that detaches the listener and restores the methods if still owned
 * by this guard.
 */
export function installHistoryGuard(
  host: Host,
  confirmLeave: () => boolean,
  initialPosition: unknown = host.__freiberioHistoryPosition,
) {
  const history = host.history;
  const originalPush = history.pushState;
  const originalReplace = history.replaceState;
  const positionOf = (state: unknown): number | undefined => {
    const value = (state as Record<string, unknown> | null)?.[positionKey];
    return typeof value === "number" && Number.isSafeInteger(value)
      ? value
      : undefined;
  };
  let position =
    positionOf(history.state) ??
    (typeof initialPosition === "number" &&
    Number.isSafeInteger(initialPosition)
      ? initialPosition
      : 0);
  let restoring = false;
  originalReplace.call(
    history,
    { ...history.state, [positionKey]: position },
    "",
  );
  const push: History["pushState"] = function (state, unused, url) {
    const next = position + 1;
    originalPush.call(history, { ...state, [positionKey]: next }, unused, url);
    position = next;
  };
  const replace: History["replaceState"] = function (state, unused, url) {
    originalReplace.call(
      history,
      { ...state, [positionKey]: position },
      unused,
      url,
    );
  };
  history.pushState = push;
  history.replaceState = replace;
  const onPopState = (event: PopStateEvent) => {
    const next = positionOf(event.state);
    if (next === undefined) return; // Cross-document navigation has the native unload guard.
    if (restoring) {
      event.stopImmediatePropagation();
      if (next === position) restoring = false;
      else history.go(position - next);
      return;
    }
    if (next !== position && !confirmLeave()) {
      event.stopImmediatePropagation();
      restoring = true;
      history.go(position - next);
      return;
    }
    position = next;
  };
  host.addEventListener("popstate", onPopState, true);
  return () => {
    host.removeEventListener("popstate", onPopState, true);
    if (history.pushState === push) history.pushState = originalPush;
    if (history.replaceState === replace)
      history.replaceState = originalReplace;
  };
}
