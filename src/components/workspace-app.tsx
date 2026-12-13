"use client";
import { useRouter } from "next/navigation";
import {
  workspacePaths,
  invoicePath,
  type WorkspaceSection,
} from "@/lib/routes";
import {
  WorkspaceLink,
  useNavigationGuard,
  useUnsavedChanges,
} from "./navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clock3,
  BarChart3,
  FolderKanban,
  Users,
  Plus,
  Play,
  Square,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Search,
  Download,
  Pencil,
  Trash2,
  Check,
  Archive,
  RotateCcw,
  X,
  Menu,
  SlidersHorizontal,
  CalendarDays,
  Building2,
  ReceiptText,
  Bug,
  House,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import {
  type Client,
  type Project,
  type Entry,
  type Data,
  type Status,
  statusLabels,
  formatDuration,
  hours,
  localDate,
} from "@/lib/types";
import { Brand } from "./brand";
import { ThemeToggle } from "./theme-toggle";
import { TimeEntryBar, type TimeEntryMode } from "./time-entry-bar";
import { SelectField } from "./select-field";
import { Dialog } from "./dialog";
import { ClientForm, ProjectForm, EntryForm } from "./forms";
import { BusinessProfileForm } from "./business-profile";
import { Invoices } from "./invoices";
import { ReportIssueDialog } from "./report-issue";
import { HomeDashboard } from "./home-dashboard";
import { effectiveRate, formatRate } from "@/lib/billing";
import { projectColorCss } from "@/lib/project-colors";
type Tab = WorkspaceSection;
type Modal =
  | { kind: "client"; item?: Client }
  | { kind: "project"; item?: Project }
  | { kind: "entry"; item?: Entry }
  | { kind: "delete"; item: Entry };
const nav = [
  { id: "home" as const, label: "Home", Icon: House },
  { id: "tracker" as const, label: "Time tracker", Icon: Clock3 },
  { id: "reports" as const, label: "Reports", Icon: BarChart3 },
  { id: "invoices" as const, label: "Invoices", Icon: ReceiptText },
  { id: "projects" as const, label: "Projects", Icon: FolderKanban },
  { id: "clients" as const, label: "Clients", Icon: Users },
  { id: "business" as const, label: "Business profile", Icon: Building2 },
];
const titles = {
  home: "Home",
  tracker: "Time tracker",
  reports: "Reports",
  invoices: "Invoices",
  projects: "Projects",
  clients: "Clients",
  business: "Business profile",
};
const emptyFilters = {
  q: "",
  project: "",
  client: "",
  status: "",
  billable: "",
  from: "",
  to: "",
};
const entryModeStorageKey = "freiberio-entry-mode";
export function WorkspaceApp({
  user,
  section: tab,
  invoiceId,
  newInvoice = false,
}: {
  user: { name: string; email: string };
  section: WorkspaceSection;
  invoiceId?: string;
  newInvoice?: boolean;
}) {
  const router = useRouter();
  const navigation = useNavigationGuard();
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [modal, setModal] = useState<Modal | null>(null),
    [mobile, setMobile] = useState(false);
  const [filters, setFilters] = useState(emptyFilters),
    [page, setPage] = useState(1),
    [selected, setSelected] = useState<string[]>([]),
    [archived, setArchived] = useState(false),
    [manageSearch, setManageSearch] = useState("");
  const [now, setNow] = useState<number | null>(null),
    [refreshKey, setRefreshKey] = useState(0);
  const [entryMode, setEntryMode] = useState<TimeEntryMode>("manual");
  const latestFetch = useRef(0);
  const [profileDirty, setProfileDirty] = useState(false);
  const [invoiceDirty, setInvoiceDirty] = useState(false);
  const [reportIssueOpen, setReportIssueOpen] = useState(false);
  const reportIssueTrigger = useRef<HTMLButtonElement>(null);
  useUnsavedChanges(profileDirty, "Discard unsaved business profile changes?");
  useUnsavedChanges(invoiceDirty, "Discard unsaved invoice draft changes?");
  useEffect(() => {
    try {
      const saved = localStorage.getItem(entryModeStorageKey);
      if (saved === "manual" || saved === "timer") setEntryMode(saved);
    } catch {
      // Manual entry remains available when browser storage is blocked.
    }
  }, []);
  function changeEntryMode(next: TimeEntryMode) {
    setEntryMode(next);
    try {
      localStorage.setItem(entryModeStorageKey, next);
    } catch {
      // Keep the selected mode for this visit when storage is unavailable.
    }
  }
  useEffect(() => {
    setNow(Date.now());
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);
  useEffect(() => {
    // Resolve existing bookmarks once; all new navigation uses real routes.
    const legacy = window.location.hash.slice(1);
    if (Object.hasOwn(workspacePaths, legacy))
      router.replace(workspacePaths[legacy as Tab]);
  }, [router]);
  const query = useMemo(() => {
    const p = new URLSearchParams({ page: String(page) });
    if (tab === "tracker") p.set("completed", "true");
    if (tab === "reports")
      for (const [k, v] of Object.entries(filters)) {
        if (v) {
          if (k === "from" || k === "to") {
            const d = new Date(v + "T00:00:00");
            if (k === "to") d.setDate(d.getDate() + 1);
            if (Number.isFinite(d.getTime())) p.set(k, d.toISOString());
          } else p.set(k, v);
        }
      }
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    p.set("today", d.toISOString());
    const w = new Date(d);
    w.setDate(w.getDate() - ((w.getDay() + 6) % 7));
    p.set("week", w.toISOString());
    return p.toString();
  }, [filters, page, tab]);
  const refresh = useCallback(async () => {
    const requestId = ++latestFetch.current;
    try {
      const response = await fetch("/api/workspace?" + query, {
        cache: "no-store",
      });
      if (response.status === 401) {
        window.location.assign("/signin");
        return;
      }
      const body = await response.json();
      if (requestId !== latestFetch.current) return;
      if (!response.ok) throw new Error(body.error);
      setData(body);
    } catch (e) {
      if (requestId === latestFetch.current)
        setError(
          e instanceof Error ? e.message : "Could not load your workspace.",
        );
    } finally {
      if (requestId === latestFetch.current) setLoading(false);
    }
  }, [query]);
  useEffect(() => {
    setLoading(true);
    const t = setTimeout(() => void refresh(), 200);
    return () => clearTimeout(t);
  }, [refresh, refreshKey]);
  useEffect(() => {
    const tick = () => void refresh();
    const i = setInterval(tick, 30000);
    window.addEventListener("focus", tick);
    window.addEventListener("storage", tick);
    return () => {
      clearInterval(i);
      window.removeEventListener("focus", tick);
      window.removeEventListener("storage", tick);
    };
  }, [refresh]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(t);
  }, [notice]);
  const running = data?.running;
  const runningSeconds =
    running && now
      ? Math.max(
          0,
          Math.floor((now - new Date(running.startedAt).getTime()) / 1000),
        )
      : 0;
  useEffect(() => {
    document.title = running
      ? `${formatDuration(runningSeconds)} · Freiberio`
      : `Freiberio · ${titles[tab]}`;
  }, [running, runningSeconds, tab]);
  const open = (m: Modal) => {
    setError("");
    setModal(m);
  };
  const close = () => {
    if (!busy) {
      setModal(null);
      setError("");
    }
  };
  async function mutate(body: Record<string, unknown>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to save.");
      if (body.action === "start") changeEntryMode("timer");
      await refresh();
      try {
        localStorage.setItem("freiberio-refresh", String(Date.now()));
      } catch {}
      setNotice(
        body.action === "start"
          ? "Timer started"
          : body.action === "stop"
            ? "Time saved"
            : body.action === "manual"
              ? "Time added"
              : body.action === "delete-entry"
                ? "Entry deleted"
                : "Changes saved",
      );
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  const projects = data?.projects || [],
    clients = data?.clients || [];
  const activeProjects = projects.filter(
      (p) => !p.archived && !p.client.archived,
    ),
    activeClients = clients.filter((c) => !c.archived);
  const totals = Object.fromEntries(
    (data?.groups || []).map((g) => [g.status, g._sum.durationSeconds || 0]),
  ) as Record<Status, number>;
  const total =
    (totals.NON_BILLABLE || 0) + (totals.UNBILLED || 0) + (totals.BILLED || 0);
  const entries = (data?.entries || []).filter(
    (entry) => tab !== "tracker" || entry.endedAt !== null,
  );
  const visibleCompleted = entries
    .filter((e) => e.endedAt && !e.invoiceLine)
    .map((e) => e.id);
  const grouped = entries.reduce<Record<string, Entry[]>>((acc, e) => {
    const key = localDate(new Date(e.startedAt));
    (acc[key] ??= []).push(e);
    return acc;
  }, {});
  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const dateLabel = (iso: string) => {
    const d = new Date(iso + "T12:00:00");
    const today = localDate(new Date());
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    return iso === today
      ? "Today"
      : iso === localDate(yesterday)
        ? "Yesterday"
        : d.toLocaleDateString(undefined, {
            weekday: "short",
            day: "numeric",
            month: "short",
            year:
              d.getFullYear() !== new Date().getFullYear()
                ? "numeric"
                : undefined,
          });
  };
  function updateFilter(key: keyof typeof emptyFilters, value: string) {
    setFilters((f) => ({
      ...f,
      [key]: value,
      ...(key === "client" ? { project: "" } : {}),
      ...(key === "status" ? { billable: "" } : {}),
      ...(key === "billable" ? { status: "" } : {}),
    }));
    setPage(1);
    setSelected([]);
  }
  function quickRange(range: "week" | "month" | "all") {
    const end = new Date(),
      start = new Date();
    if (range === "week")
      start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    if (range === "month") start.setDate(1);
    setFilters((f) => ({
      ...f,
      from: range === "all" ? "" : localDate(start),
      to: range === "all" ? "" : localDate(end),
    }));
    setPage(1);
    setSelected([]);
  }
  const entryRow = (e: Entry, report = false) => (
    <div className={`entry-row ${!e.endedAt ? "is-running" : ""}`} key={e.id}>
      {report && (
        <input
          className="row-check"
          type="checkbox"
          aria-label={`Select ${e.description}`}
          disabled={!e.endedAt || !!e.invoiceLine}
          checked={selected.includes(e.id)}
          onChange={(ev) =>
            setSelected((s) =>
              ev.target.checked ? [...s, e.id] : s.filter((id) => id !== e.id),
            )
          }
        />
      )}
      <span
        className="project-stripe"
        style={{ background: projectColorCss(e.project.color) }}
      />
      <div className="entry-work">
        {e.invoiceLine ? (
          <WorkspaceLink
            className="entry-description"
            href={invoicePath(e.invoiceLine.invoiceId)}
          >
            {e.description}
          </WorkspaceLink>
        ) : (
          <button
            className="entry-description"
            onClick={() => open({ kind: "entry", item: e })}
          >
            {e.description}
          </button>
        )}
        <div className="entry-project">
          <span
            className="project-color-label"
            style={
              {
                "--project-color": projectColorCss(e.project.color),
              } as React.CSSProperties
            }
          >
            {e.project.name}
          </span>
          <span className="dot-separator">·</span>
          <span>{e.project.client.name}</span>
          {e.invoiceLine && (
            <WorkspaceLink
              className="invoice-entry-link"
              title="Open the draft containing this time"
              href={invoicePath(e.invoiceLine.invoiceId)}
            >
              In draft
            </WorkspaceLink>
          )}
        </div>
      </div>
      <button
        className={`status-badge ${e.status.toLowerCase()}`}
        title={
          e.invoiceLine
            ? "Remove this time from its draft to change its billing status"
            : "Edit billing status"
        }
        disabled={!!e.invoiceLine}
        onClick={() => open({ kind: "entry", item: e })}
      >
        {e.status === "BILLED" && <Check size={12} />} {statusLabels[e.status]}
      </button>
      <div className="entry-times">
        {report && (
          <span className="entry-date">
            {new Date(e.startedAt).toLocaleDateString(undefined, {
              day: "numeric",
              month: "short",
            })}
          </span>
        )}
        <span>
          {time(e.startedAt)} <span className="time-dash">–</span>{" "}
          {e.endedAt ? time(e.endedAt) : "Now"}
        </span>
        {e.endedAt &&
          localDate(new Date(e.startedAt)) !==
            localDate(new Date(e.endedAt)) && (
            <span className="entry-date">
              Ends {new Date(e.endedAt).toLocaleDateString()}
            </span>
          )}
      </div>
      <strong className="duration">
        {formatDuration(
          e.durationSeconds ??
            (now
              ? Math.max(0, (now - new Date(e.startedAt).getTime()) / 1000)
              : 0),
        )}
      </strong>
      <div className="row-actions">
        {e.endedAt ? (
          <button
            className="icon-button"
            disabled={
              busy ||
              !!running ||
              e.project.archived ||
              e.project.client.archived
            }
            title="Start a new timer for this work"
            aria-label={`Continue ${e.description}`}
            onClick={() =>
              void mutate({
                action: "start",
                description: e.description,
                projectId: e.projectId,
                status:
                  e.status === "NON_BILLABLE" ? "NON_BILLABLE" : "UNBILLED",
              })
            }
          >
            <Play size={16} />
          </button>
        ) : (
          <button
            className="icon-button stop-icon"
            disabled={busy}
            title="Stop timer"
            aria-label="Stop this timer"
            onClick={() => void mutate({ action: "stop", id: e.id })}
          >
            <Square size={15} />
          </button>
        )}
        <button
          className="icon-button"
          title={
            e.invoiceLine
              ? "Remove this time from its draft before editing"
              : "Edit entry"
          }
          disabled={!!e.invoiceLine}
          aria-label={`Edit ${e.description}`}
          onClick={() => open({ kind: "entry", item: e })}
        >
          <Pencil size={15} />
        </button>
        <button
          className="icon-button danger-hover"
          title={
            e.invoiceLine
              ? "Remove this time from its draft before deleting"
              : "Delete entry"
          }
          disabled={!!e.invoiceLine}
          aria-label={`Delete ${e.description}`}
          onClick={() => open({ kind: "delete", item: e })}
        >
          <Trash2 size={15} />
        </button>
      </div>
    </div>
  );
  const pagination =
    data && data.count > 50 ? (
      <div className="pagination">
        <span>
          {(page - 1) * 50 + 1}–{Math.min(page * 50, data.count)} of{" "}
          {data.count} entries
        </span>
        <div>
          <button
            className="icon-button"
            aria-label="Previous page"
            disabled={page === 1}
            onClick={() => {
              setPage((p) => p - 1);
              setSelected([]);
            }}
          >
            <ChevronLeft size={18} />
          </button>
          <span>Page {page}</span>
          <button
            className="icon-button"
            aria-label="Next page"
            disabled={page * 50 >= data.count}
            onClick={() => {
              setPage((p) => p + 1);
              setSelected([]);
            }}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
    ) : null;
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobile ? "mobile-open" : ""}`}>
        <Brand />
        <nav>
          {nav.map(({ id, label, Icon }) => (
            <WorkspaceLink
              key={id}
              href={workspacePaths[id]}
              aria-current={tab === id ? "page" : undefined}
              className={`nav-item ${tab === id ? "active" : ""} ${id === "invoices" ? "nav-divider" : ""}`}
              onNavigate={() => setMobile(false)}
            >
              <Icon size={19} />
              <span>{label}</span>
              {id === "tracker" && running && <span className="running-dot" />}
              {id === "projects" && <small>{activeProjects.length}</small>}
              {id === "clients" && <small>{activeClients.length}</small>}
            </WorkspaceLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button
            ref={reportIssueTrigger}
            className="nav-item"
            type="button"
            aria-haspopup="dialog"
            onClick={() => setReportIssueOpen(true)}
          >
            <Bug size={19} aria-hidden="true" />
            <span>Report an issue</span>
          </button>
          <div className="account">
            <span className="user-avatar">
              {user.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="account-name">
              {user.name}
              <small title={user.email}>{user.email}</small>
            </span>
            <button
              className="icon-button"
              aria-label="Sign out"
              title="Sign out"
              onClick={async () => {
                if (busy || !navigation.confirmLeave()) return;
                setBusy(true);
                try {
                  const result = await authClient.signOut();
                  if (result.error) throw new Error(result.error.message);
                  navigation.clear();
                  window.location.assign("/signin");
                } catch {
                  setError("Could not sign out. Please try again.");
                  setBusy(false);
                }
              }}
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
      {mobile && (
        <button
          className="mobile-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobile(false)}
        />
      )}
      <div className="main-shell">
        <header className="topbar">
          <div>
            <button
              className="icon-button mobile-menu"
              aria-label="Open navigation"
              onClick={() => setMobile(true)}
            >
              <Menu size={20} />
            </button>
            <span className="top-date">
              <CalendarDays size={15} />
              {now
                ? new Date(now).toLocaleDateString(undefined, {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })
                : null}
            </span>
          </div>
          <div className="topbar-actions">
            <button
              className="icon-button"
              aria-label="Refresh workspace"
              title="Refresh workspace"
              disabled={loading || busy}
              onClick={() => {
                setError("");
                setRefreshKey((n) => n + 1);
              }}
            >
              <RotateCcw size={18} />
            </button>
            <ThemeToggle />
          </div>
        </header>
        <main className="main-content">
          {tab !== "home" && (
            <div className="page-heading">
              <h1>{titles[tab]}</h1>
              {tab === "tracker" ||
              tab === "business" ||
              tab === "invoices" ? null : tab === "reports" ? (
                <a
                  className="button secondary"
                  href={"/api/workspace?" + query + "&export=csv"}
                >
                  <Download size={17} />
                  Export CSV
                </a>
              ) : (
                <button
                  className="button primary"
                  disabled={tab === "projects" && !activeClients.length}
                  onClick={() =>
                    open({ kind: tab === "projects" ? "project" : "client" })
                  }
                >
                  <Plus size={17} />
                  Add {tab === "projects" ? "project" : "client"}
                </button>
              )}
            </div>
          )}
          {error && !modal && (
            <div className="error-message workspace-error" role="alert">
              {error}
              <button
                className="icon-button"
                aria-label="Dismiss error"
                onClick={() => setError("")}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {tab === "home" && (
            <HomeDashboard name={user.name} refreshKey={refreshKey} />
          )}
          {tab === "invoices" && !data && (
            <p role="status">Loading workspace…</p>
          )}
          {tab === "invoices" && data && (
            <Invoices
              clients={clients}
              defaultCurrencyCode={data?.defaultCurrencyCode ?? "GBP"}
              mode={invoiceId ? "edit" : newInvoice ? "new" : "list"}
              invoiceId={invoiceId}
              onDirtyChange={setInvoiceDirty}
              onChanged={() => {
                void refresh();
                try {
                  localStorage.setItem("freiberio-refresh", String(Date.now()));
                } catch {}
              }}
            />
          )}
          {tab === "business" && (
            <BusinessProfileForm
              onDirtyChange={setProfileDirty}
              onSaved={() => {
                void refresh();
                try {
                  localStorage.setItem("freiberio-refresh", String(Date.now()));
                } catch {}
              }}
            />
          )}
          {tab === "tracker" && (
            <>
              <TimeEntryBar
                projects={activeProjects}
                mode={entryMode}
                onModeChange={changeEntryMode}
                running={running}
                runningSeconds={runningSeconds}
                busy={busy}
                onSave={mutate}
              />
              <div className="tracker-summary">
                <div>
                  <span>Today</span>
                  <strong>
                    {hours(
                      (data?.todaySeconds || 0) +
                        (running &&
                        now &&
                        localDate(new Date(running.startedAt)) ===
                          localDate(new Date(now))
                          ? runningSeconds
                          : 0),
                    )}
                  </strong>
                </div>
                <div>
                  <span>This week</span>
                  <strong>
                    {hours(
                      (data?.weekSeconds || 0) +
                        (running &&
                        now &&
                        new Date(running.startedAt) >=
                          new Date(new URLSearchParams(query).get("week")!)
                          ? runningSeconds
                          : 0),
                    )}
                  </strong>
                </div>
              </div>
              {!loading && !activeProjects.length && (
                <section className="onboarding">
                  <span className="empty-icon">
                    <LayersIcon />
                  </span>
                  <div>
                    <h2>
                      {!activeClients.length
                        ? "Add your first client"
                        : "Add your first project"}
                    </h2>
                    <p>
                      {!activeClients.length
                        ? "Create a client and project before adding time."
                        : "Time entries must be assigned to a project."}
                    </p>
                  </div>
                  <button
                    className="button primary"
                    onClick={() =>
                      open({
                        kind: !activeClients.length ? "client" : "project",
                      })
                    }
                  >
                    <Plus size={17} />
                    {!activeClients.length ? "Add a client" : "Add a project"}
                  </button>
                </section>
              )}
              <div className="section-heading">
                <h2>
                  Your time entries{" "}
                  <span className="count-badge">{data?.count || 0}</span>
                </h2>
                <span>{loading ? "Updating…" : "Most recent first"}</span>
              </div>
              {entries.length ? (
                Object.entries(grouped).map(([date, list]) => (
                  <section className="day-group" key={date}>
                    <header>
                      <h3>{dateLabel(date)}</h3>
                      <span>
                        {data && data.count > 50 ? "Shown" : "Total"}{" "}
                        <strong>
                          {formatDuration(
                            list.reduce(
                              (sum, e) =>
                                sum +
                                (e.durationSeconds ??
                                  (now
                                    ? (now - new Date(e.startedAt).getTime()) /
                                      1000
                                    : 0)),
                              0,
                            ),
                          )}
                        </strong>
                      </span>
                    </header>
                    {list.map((e) => entryRow(e))}
                  </section>
                ))
              ) : (
                <Empty
                  icon={<Clock3 size={27} />}
                  title={
                    loading ? "Loading your workspace…" : "No time entries"
                  }
                  text="Use the entry bar above to add time or start a timer."
                />
              )}
              {pagination}
            </>
          )}
          {tab === "reports" && (
            <>
              <section className="report-filters">
                <div className="filter-top">
                  <span>
                    <SlidersHorizontal size={17} />
                    Filter your time
                  </span>
                  <div>
                    <button onClick={() => quickRange("week")}>
                      This week
                    </button>
                    <button onClick={() => quickRange("month")}>
                      This month
                    </button>
                    <button onClick={() => quickRange("all")}>All time</button>
                  </div>
                </div>
                <div className="filter-grid">
                  <label className="search-label">
                    Description
                    <div className="search-input">
                      <Search size={16} />
                      <input
                        placeholder="Search descriptions"
                        value={filters.q}
                        onChange={(e) => updateFilter("q", e.target.value)}
                      />
                    </div>
                  </label>
                  <label>
                    Client
                    <SelectField
                      aria-label="Client"
                      searchable
                      value={filters.client}
                      onChange={(value) => updateFilter("client", value)}
                      options={[
                        { value: "", label: "All clients" },
                        ...clients.map((c) => ({ value: c.id, label: c.name })),
                      ]}
                    />
                  </label>
                  <label>
                    Project
                    <SelectField
                      aria-label="Project"
                      searchable
                      value={filters.project}
                      onChange={(value) => updateFilter("project", value)}
                      options={[
                        { value: "", label: "All projects" },
                        ...projects
                          .filter(
                            (p) =>
                              !filters.client || p.clientId === filters.client,
                          )
                          .map((p) => ({ value: p.id, label: p.name })),
                      ]}
                    />
                  </label>
                  <label>
                    Billable
                    <SelectField
                      aria-label="Billable"
                      value={filters.billable}
                      onChange={(value) => updateFilter("billable", value)}
                      options={[
                        { value: "", label: "All time" },
                        { value: "yes", label: "Billable" },
                        { value: "no", label: "Non-billable" },
                      ]}
                    />
                  </label>
                  <label>
                    Billing status
                    <SelectField
                      aria-label="Billing status"
                      value={filters.status}
                      onChange={(value) => updateFilter("status", value)}
                      options={[
                        { value: "", label: "Any status" },
                        { value: "UNBILLED", label: statusLabels.UNBILLED },
                        { value: "BILLED", label: statusLabels.BILLED },
                      ]}
                    />
                  </label>
                  <label>
                    From
                    <input
                      type="date"
                      value={filters.from}
                      onChange={(e) => updateFilter("from", e.target.value)}
                    />
                  </label>
                  <label>
                    To
                    <input
                      type="date"
                      value={filters.to}
                      onChange={(e) => updateFilter("to", e.target.value)}
                    />
                  </label>
                  <button
                    className="text-button clear-filters"
                    onClick={() => {
                      setFilters(emptyFilters);
                      setPage(1);
                      setSelected([]);
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              </section>
              <div className="report-cards">
                <Metric
                  label="Total tracked"
                  value={hours(total)}
                  note="Completed time"
                />
                <Metric
                  label="Billable"
                  value={hours((totals.UNBILLED || 0) + (totals.BILLED || 0))}
                  note="Includes billed time"
                />
                <Metric
                  label="Ready to bill"
                  value={hours(totals.UNBILLED || 0)}
                  note="Billable, not yet billed"
                  accent
                />
                <Metric
                  label="Already billed"
                  value={hours(totals.BILLED || 0)}
                  note="Marked as billed"
                />
              </div>
              {!!data?.projectTotals.length && (
                <section className="project-breakdown">
                  <div className="section-heading">
                    <h2>Time by project</h2>
                    <span>Top 5 · completed time</span>
                  </div>
                  {data.projectTotals.slice(0, 5).map((g) => {
                    const p = projects.find((p) => p.id === g.projectId);
                    return (
                      <div className="bar-row" key={g.projectId}>
                        <span>{p?.name}</span>
                        <div className="bar-track">
                          <div
                            style={{
                              width: `${total ? ((g._sum.durationSeconds || 0) / total) * 100 : 0}%`,
                              background: p
                                ? projectColorCss(p.color)
                                : undefined,
                            }}
                          />
                        </div>
                        <strong>{hours(g._sum.durationSeconds || 0)}</strong>
                      </div>
                    );
                  })}
                </section>
              )}
              <div className="section-heading">
                <h2>
                  Detailed entries{" "}
                  <span className="count-badge">{data?.count || 0}</span>
                </h2>
                <span>
                  {loading ? "Updating…" : "Dates follow entry start time"}
                </span>
              </div>
              <div className="report-table">
                <div className="bulk-toolbar">
                  <label className="check-label">
                    <input
                      type="checkbox"
                      aria-label="Select all completed entries on this page"
                      checked={
                        !!visibleCompleted.length &&
                        visibleCompleted.every((id) => selected.includes(id))
                      }
                      onChange={(e) =>
                        setSelected(e.target.checked ? visibleCompleted : [])
                      }
                    />
                    {selected.length
                      ? `${selected.length} selected`
                      : "Select entries"}
                  </label>
                  {!!selected.length && (
                    <div>
                      <button
                        className="button small secondary"
                        disabled={busy}
                        onClick={async () => {
                          if (
                            await mutate({
                              action: "set-status",
                              ids: selected,
                              status: "BILLED",
                            })
                          )
                            setSelected([]);
                        }}
                      >
                        <Check size={14} />
                        Mark billed
                      </button>
                      <button
                        className="button small secondary"
                        disabled={busy}
                        onClick={async () => {
                          if (
                            await mutate({
                              action: "set-status",
                              ids: selected,
                              status: "UNBILLED",
                            })
                          )
                            setSelected([]);
                        }}
                      >
                        Mark billable
                      </button>
                      <button
                        className="button small secondary"
                        disabled={busy}
                        onClick={async () => {
                          if (
                            await mutate({
                              action: "set-status",
                              ids: selected,
                              status: "NON_BILLABLE",
                            })
                          )
                            setSelected([]);
                        }}
                      >
                        Non-billable
                      </button>
                    </div>
                  )}
                </div>
                {entries.length ? (
                  entries.map((e) => entryRow(e, true))
                ) : (
                  <Empty
                    icon={<Search size={25} />}
                    title="No time entries found."
                    text="Try a wider date range or clear your filters."
                  />
                )}
              </div>
              {pagination}
              <p className="field-note report-note">
                Totals include completed entries only. Dates and times use{" "}
                {now
                  ? Intl.DateTimeFormat().resolvedOptions().timeZone
                  : "your local timezone"}
                . CSV timestamps are UTC.
              </p>
            </>
          )}
          {(tab === "clients" || tab === "projects") && (
            <>
              <div className="management-toolbar">
                <div className="search-input">
                  <Search size={17} />
                  <input
                    aria-label={`Search ${tab}`}
                    placeholder={`Search ${tab}…`}
                    value={manageSearch}
                    onChange={(e) => setManageSearch(e.target.value)}
                  />
                </div>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={archived}
                    onChange={(e) => setArchived(e.target.checked)}
                  />
                  Show archived
                </label>
              </div>
              {tab === "clients" ? (
                <div className="client-list">
                  {clients
                    .filter(
                      (c) =>
                        (archived || !c.archived) &&
                        c.name
                          .toLowerCase()
                          .includes(manageSearch.toLowerCase()),
                    )
                    .map((c) => (
                      <article
                        className={`client-card ${c.archived ? "archived" : ""}`}
                        key={c.id}
                      >
                        <span className="client-avatar">
                          {c.name.slice(0, 2).toUpperCase()}
                        </span>
                        <div className="client-main">
                          <h2>
                            {c.name}
                            {c.archived && (
                              <span className="status-badge non_billable">
                                Archived
                              </span>
                            )}
                          </h2>
                          {c.email && <p>{c.email}</p>}
                          <p>
                            {[c.city, c.postalCode].filter(Boolean).join(" · ")}
                            {c.city || c.postalCode ? " · " : ""}
                            {c.billingCurrency}
                          </p>
                          {(() => {
                            const rate = effectiveRate(c.billingCurrency, {
                              client: {
                                amount: c.hourlyRateMinor,
                                currency: c.billingCurrency,
                              },
                              business: {
                                amount: data?.defaultHourlyRateMinor ?? null,
                                currency: data?.defaultCurrencyCode ?? "GBP",
                              },
                            });
                            return (
                              <p>
                                {rate
                                  ? `${formatRate(rate.amount, c.billingCurrency)} / hour · ${rate.source === "client" ? "Client rate" : "Business default"} · excluding VAT`
                                  : "Rate not set"}
                              </p>
                            );
                          })()}
                          {c.notes && <p className="client-notes">{c.notes}</p>}
                        </div>
                        <span className="project-count">
                          {c._count.projects}{" "}
                          {c._count.projects === 1 ? "project" : "projects"}
                        </span>
                        <div className="row-actions">
                          <button
                            className="icon-button"
                            aria-label={`Edit client ${c.name}`}
                            onClick={() => open({ kind: "client", item: c })}
                          >
                            <Pencil size={17} />
                          </button>
                          <button
                            className="icon-button"
                            disabled={busy}
                            aria-label={`${c.archived ? "Restore" : "Archive"} client ${c.name}`}
                            title={
                              c.archived ? "Restore client" : "Archive client"
                            }
                            onClick={() =>
                              void mutate({
                                action: "archive-client",
                                id: c.id,
                                archived: !c.archived,
                              })
                            }
                          >
                            {c.archived ? (
                              <RotateCcw size={17} />
                            ) : (
                              <Archive size={17} />
                            )}
                          </button>
                        </div>
                      </article>
                    ))}
                  {!clients.filter(
                    (c) =>
                      (archived || !c.archived) &&
                      c.name.toLowerCase().includes(manageSearch.toLowerCase()),
                  ).length && (
                    <Empty
                      icon={<Users size={27} />}
                      title={
                        manageSearch ? "No matching clients." : "No clients"
                      }
                      text={
                        manageSearch
                          ? "Try a different client name."
                          : "Add a client before creating projects."
                      }
                      action={
                        !manageSearch ? (
                          <button
                            className="button primary"
                            onClick={() => open({ kind: "client" })}
                          >
                            <Plus size={16} />
                            Add a client
                          </button>
                        ) : undefined
                      }
                    />
                  )}
                </div>
              ) : (
                <div className="project-grid">
                  {projects
                    .filter(
                      (p) =>
                        (archived || (!p.archived && !p.client.archived)) &&
                        (p.name + " " + p.client.name)
                          .toLowerCase()
                          .includes(manageSearch.toLowerCase()),
                    )
                    .map((p) => (
                      <article
                        className={`project-card ${p.archived || p.client.archived ? "archived" : ""}`}
                        key={p.id}
                      >
                        <div className="project-card-header">
                          <span
                            className="project-symbol project-color-label"
                            style={
                              {
                                "--project-color": projectColorCss(p.color),
                                background:
                                  "color-mix(in srgb, var(--project-color) 8%, transparent)",
                              } as React.CSSProperties
                            }
                          >
                            <FolderKanban size={22} />
                          </span>
                          <div className="row-actions">
                            <button
                              className="icon-button"
                              aria-label={`Edit project ${p.name}`}
                              onClick={() => open({ kind: "project", item: p })}
                            >
                              <Pencil size={16} />
                            </button>
                            <button
                              className="icon-button"
                              disabled={busy}
                              aria-label={`${p.archived ? "Restore" : "Archive"} project ${p.name}`}
                              title={
                                p.archived
                                  ? "Restore project"
                                  : "Archive project"
                              }
                              onClick={() =>
                                void mutate({
                                  action: "archive-project",
                                  id: p.id,
                                  archived: !p.archived,
                                })
                              }
                            >
                              {p.archived ? (
                                <RotateCcw size={16} />
                              ) : (
                                <Archive size={16} />
                              )}
                            </button>
                          </div>
                        </div>
                        <h2>{p.name}</h2>
                        <p>{p.client.name}</p>
                        <div className="project-rate">
                          {(() => {
                            const rate = effectiveRate(p.currencyCode, {
                              project: p.hourlyRateMinor,
                              client: {
                                amount: p.client.hourlyRateMinor,
                                currency: p.client.billingCurrency,
                              },
                              business: {
                                amount: data?.defaultHourlyRateMinor ?? null,
                                currency: data?.defaultCurrencyCode ?? "GBP",
                              },
                            });
                            return (
                              <>
                                <strong>
                                  {rate == null
                                    ? `${p.currencyCode} · Rate not set`
                                    : `${formatRate(rate.amount, p.currencyCode)} / hour`}
                                </strong>
                                <small>
                                  {rate == null
                                    ? "Add a rate to prepare for invoicing"
                                    : `${rate.source === "project" ? "Project rate" : rate.source === "client" ? "Client rate" : "Business default"} · excluding VAT`}
                                </small>
                              </>
                            );
                          })()}
                        </div>
                        <footer>
                          <span
                            className={`status-badge ${p.billable ? "unbilled" : "non_billable"}`}
                          >
                            {p.archived || p.client.archived
                              ? "Archived"
                              : p.billable
                                ? "Billable"
                                : "Non-billable"}
                          </span>
                          <span>{p._count.entries} entries</span>
                        </footer>
                      </article>
                    ))}
                  {!projects.filter(
                    (p) =>
                      (archived || (!p.archived && !p.client.archived)) &&
                      (p.name + " " + p.client.name)
                        .toLowerCase()
                        .includes(manageSearch.toLowerCase()),
                  ).length && (
                    <Empty
                      icon={<FolderKanban size={27} />}
                      title={
                        manageSearch ? "No matching projects." : "No projects"
                      }
                      text={
                        manageSearch
                          ? "Try a different project name."
                          : activeClients.length
                            ? "Add a project and assign it to a client."
                            : "Add a client before creating projects."
                      }
                      action={
                        !manageSearch ? (
                          <button
                            className="button primary"
                            onClick={() =>
                              open({
                                kind: activeClients.length
                                  ? "project"
                                  : "client",
                              })
                            }
                          >
                            <Plus size={16} />
                            {activeClients.length
                              ? "Add a project"
                              : "Add a client"}
                          </button>
                        ) : undefined
                      }
                    />
                  )}
                </div>
              )}
              <p className="field-note report-note">
                Archiving keeps historical time and reports intact. Archived
                clients and projects cannot be used for new timers.
              </p>
            </>
          )}
        </main>
      </div>
      {notice && (
        <div className="toast" role="status">
          <Check size={17} />
          {notice}
        </div>
      )}
      {reportIssueOpen && (
        <ReportIssueDialog
          onClose={() => {
            setReportIssueOpen(false);
            requestAnimationFrame(() => reportIssueTrigger.current?.focus());
          }}
        />
      )}
      {modal && (
        <Dialog
          wide={modal.kind === "client"}
          title={
            modal.kind === "client"
              ? modal.item
                ? "Edit client"
                : "Add a client"
              : modal.kind === "project"
                ? modal.item
                  ? "Edit project"
                  : "Add a project"
                : modal.kind === "entry"
                  ? modal.item
                    ? "Edit time entry"
                    : "Add time manually"
                  : "Delete time entry?"
          }
          onClose={close}
        >
          {error && (
            <div className="error-message" role="alert">
              {error}
            </div>
          )}
          {modal.kind === "client" ? (
            <ClientForm
              client={modal.item}
              defaultHourlyRateMinor={data?.defaultHourlyRateMinor ?? null}
              defaultCurrencyCode={data?.defaultCurrencyCode ?? "GBP"}
              onSave={mutate}
              onClose={() => setModal(null)}
              busy={busy}
            />
          ) : modal.kind === "project" ? (
            <ProjectForm
              project={modal.item}
              clients={clients}
              defaultHourlyRateMinor={data?.defaultHourlyRateMinor ?? null}
              defaultCurrencyCode={data?.defaultCurrencyCode ?? "GBP"}
              onSave={mutate}
              onClose={() => setModal(null)}
              busy={busy}
            />
          ) : modal.kind === "entry" ? (
            <EntryForm
              entry={modal.item}
              projects={projects}
              onSave={mutate}
              onClose={() => setModal(null)}
              busy={busy}
            />
          ) : (
            <>
              <p className="delete-text">
                “{modal.item.description}” will be permanently deleted.
                {!modal.item.endedAt
                  ? " This will also stop the running timer."
                  : ""}
              </p>
              <footer className="modal-footer">
                <button className="button secondary" onClick={close}>
                  Cancel
                </button>
                <button
                  className="button danger"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await mutate({
                        action: "delete-entry",
                        id: modal.item.id,
                      })
                    )
                      setModal(null);
                  }}
                >
                  Delete entry
                </button>
              </footer>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
function LayersIcon() {
  return <FolderKanban size={25} />;
}
function Empty({
  icon,
  title,
  text,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">{icon}</span>
      <h2>{title}</h2>
      <p>{text}</p>
      {action}
    </div>
  );
}
function Metric({
  label,
  value,
  note,
  accent = false,
}: {
  label: string;
  value: string;
  note: string;
  accent?: boolean;
}) {
  return (
    <div className={`metric ${accent ? "metric-accent" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}
