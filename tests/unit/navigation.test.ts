/**
 * @file Check allowed sign-in returns and unsaved-change protection across browser
 * history entries, including the first hydration write.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { installHistoryGuard } from "../../src/lib/navigation-history";
import { safeReturnPath, invoicePath } from "../../src/lib/routes";

function browserHistory() {
  const entries = [
    {
      url: "/tracker",
      state: { nextTree: "tracker" } as Record<string, unknown>,
    },
  ];
  let cursor = 0;
  const listeners: ((event: PopStateEvent) => void)[] = [];
  let handled = 0;
  const history = {
    get state() {
      return entries[cursor].state;
    },
    pushState(
      state: Record<string, unknown>,
      _unused: string,
      url?: string | URL | null,
    ) {
      entries.splice(cursor + 1);
      entries.push({ state, url: String(url) });
      cursor++;
    },
    replaceState(
      state: Record<string, unknown>,
      _unused: string,
      url?: string | URL | null,
    ) {
      entries[cursor] = { state, url: url ? String(url) : entries[cursor].url };
    },
    go(delta: number) {
      const target = cursor + delta;
      if (target < 0 || target >= entries.length) return;
      cursor = target;
      let stopped = false;
      const event = {
        state: entries[cursor].state,
        stopImmediatePropagation() {
          stopped = true;
        },
      } as PopStateEvent;
      for (const listener of listeners) {
        listener(event);
        if (stopped) break;
      }
      if (!stopped) handled++;
    },
  };
  const host = {
    history,
    addEventListener(_type: string, listener: (event: PopStateEvent) => void) {
      listeners.push(listener);
    },
    removeEventListener(
      _type: string,
      listener: (event: PopStateEvent) => void,
    ) {
      listeners.splice(listeners.indexOf(listener), 1);
    },
  } as unknown as Parameters<typeof installHistoryGuard>[0];
  return {
    host,
    history,
    entries,
    get url() {
      return entries[cursor].url;
    },
    get handled() {
      return handled;
    },
  };
}

test("sign-in returns only to supported workspace and account routes", () => {
  for (const path of [
    "/",
    "/tracker",
    "/reports",
    "/taxes",
    "/taxes/review",
    "/bank?category=unfinished",
    "/bank?category=unfinished&year=2026",
    "/taxes?year=2025&period=Q2",
    "/taxes/review?year=2026&period=12&scope=all",
    "/invoices/new",
    "/invoices/draft-123",
    "/clients",
    "/projects",
    "/business-profile",
    "/business-profile/billing",
    "/business-profile/tax",
    "/business-profile/payment",
    "/account",
  ])
    assert.equal(safeReturnPath(path), path);
  for (const path of [
    "https://evil.example/",
    "//evil.example/",
    "javascript:alert(1)",
    "/invoices/../signin",
    "/invoices/%2f%2fevil.example",
    "/taxes/review?next=https://example.com",
    "/taxes/review?year=2026&period=42",
    "/bank?category=unfinished&year=26",
    "/bank?category=unfinished&year=2026&next=https://example.com",
    "/business-profile/other",
    "/business-profile/tax/extra",
    ["/clients"],
    null,
  ])
    assert.equal(safeReturnPath(path), "/");
  assert.equal(invoicePath("a/b"), "/invoices/a%2Fb");
});
test("cancelled Back/Forward preserves the current entry without duplicating history", () => {
  const browser = browserHistory();
  let allow = false,
    prompts = 0;
  const uninstall = installHistoryGuard(browser.host, () => {
    prompts++;
    return allow;
  });
  browser.history.pushState({ nextTree: "invoices" }, "", "/invoices");
  browser.history.pushState({ nextTree: "draft" }, "", "/invoices/new");
  browser.history.replaceState(
    { nextTree: "saved" },
    "",
    "/invoices/draft-123",
  );
  browser.history.go(-2);
  assert.equal(browser.url, "/invoices/draft-123");
  assert.equal(browser.history.state.nextTree, "saved");
  assert.equal(browser.entries.length, 3);
  assert.equal(browser.handled, 0);
  assert.equal(prompts, 1);
  allow = true;
  browser.history.go(-1);
  assert.equal(browser.url, "/invoices");
  assert.equal(browser.handled, 1);
  allow = false;
  browser.history.go(1);
  assert.equal(browser.url, "/invoices");
  assert.equal(browser.handled, 1);
  allow = true;
  browser.history.go(1);
  assert.equal(browser.url, "/invoices/draft-123");
  uninstall();
  browser.history.go(-1);
  assert.equal(browser.url, "/invoices");
});
test("new navigation after Back replaces only the forward branch", () => {
  const browser = browserHistory();
  installHistoryGuard(browser.host, () => true);
  browser.history.pushState({ nextTree: "reports" }, "", "/reports");
  browser.history.pushState({ nextTree: "clients" }, "", "/clients");
  browser.history.go(-1);
  browser.history.pushState({ nextTree: "projects" }, "", "/projects");
  assert.deepEqual(
    browser.entries.map(({ url }) => url),
    ["/tracker", "/reports", "/projects"],
  );
  browser.history.go(-1);
  assert.equal(browser.url, "/reports");
  browser.history.go(1);
  assert.equal(browser.url, "/projects");
});

// Next's first hydration commit replaces history state. Restoring the captured
// position must still cancel a Back navigation to an entry made before reload.
test("cancelled Back after hydration preserves the reloaded entry", () => {
  const browser = browserHistory();
  const uninstall = installHistoryGuard(browser.host, () => true);
  browser.history.pushState({ nextTree: "invoices" }, "", "/invoices");
  browser.history.pushState({ nextTree: "saved" }, "", "/invoices/draft-123");
  const capturedPosition = browser.history.state.freiberioHistoryPosition;
  uninstall();
  browser.history.replaceState({ nextTree: "hydrated" }, "");
  let allow = false;
  installHistoryGuard(browser.host, () => allow, capturedPosition);
  browser.history.go(-1);
  assert.equal(browser.url, "/invoices/draft-123");
  assert.equal(browser.history.state.nextTree, "hydrated");
  assert.equal(browser.entries.length, 3);
  assert.equal(browser.handled, 0);
  allow = true;
  browser.history.go(-1);
  assert.equal(browser.url, "/invoices");
  assert.equal(browser.handled, 1);
});
