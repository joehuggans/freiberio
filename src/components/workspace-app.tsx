/**
 * @file Browser shell beneath EncryptionGate. Coordinates route selection, tracker
 * filters, dialogs and refreshes. workspaceRequest dispatches business operations
 * locally in vault/client.ts even though its arguments look like HTTP.
 */

"use client";

import {
  stageInvoiceEntries,
  workspaceRequest,
  downloadFile,
  lockVault,
} from "@/lib/vault/client";
import { useLanguage } from "@/components/language-provider";
import { useRouter } from "next/navigation";
import {
  workspacePaths,
  bankClassificationPath,
  taxReviewPath,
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
  FolderKanban,
  Users,
  Plus,
  Play,
  Square,
  ChevronLeft,
  ChevronRight,
  LogOut,
  LockKeyhole,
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
  Settings,
  type LucideIcon,
  Landmark,
  Calculator,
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
  localDate,
} from "@/lib/types";
import { Brand } from "./brand";
import { ThemeToggle } from "./theme-toggle";
import { LanguageSwitcher } from "./language-switcher";
import { TimeEntryBar, type TimeEntryMode } from "./time-entry-bar";
import { SelectField } from "./select-field";
import { ActionMenu } from "./action-menu";
import { Dialog } from "./dialog";
import { ClientForm, ProjectForm, EntryForm } from "./forms";
import { BusinessProfileForm } from "./business-profile";
import { Expenses } from "./expenses";
import { WorkspaceTabs } from "./workspace-tabs";
import type { Message } from "@/lib/i18n";
import { Bank } from "./bank";
import { Taxes } from "./taxes";
import { Invoices } from "./invoices";
import { ReportIssueDialog } from "./report-issue";
import { HomeDashboard } from "./home-dashboard";
import { WorkspaceBackups, BackupReminder } from "./workspace-backups";
import { effectiveRate } from "@/lib/billing";
import { projectColorCss } from "@/lib/project-colors";

type Tab = WorkspaceSection;

/**
 * An open dialog retains the item it started with across list refreshes. In
 * particular, ClientForm can submit older fields after the vault has advanced. See
 * docs/codebase-review.md#confirmed-lost-edit-in-two-tabs.
 */
type Modal =
  | { kind: "client"; item?: Client }
  | { kind: "project"; item?: Project }
  | { kind: "entry"; item?: Entry }
  | {
      kind: "archive";
      action: "archive-project" | "archive-client";
      item: Client | Project;
    }
  | { kind: "delete"; item: Entry };
type NavGroup = { label: Message; Icon: LucideIcon; pages: [Tab, ...Tab[]] };

const primaryGroups: NavGroup[] = [
  { label: "Home", Icon: House, pages: ["home"] },
  { label: "Time", Icon: Clock3, pages: ["tracker", "reports"] },
  { label: "Projects & Clients", Icon: FolderKanban, pages: ["projects", "clients"] },
  { label: "Invoices", Icon: ReceiptText, pages: ["invoices"] },
  { label: "Bookkeeping", Icon: Landmark, pages: ["bank", "expenses"] },
  { label: "Taxes", Icon: Calculator, pages: ["taxes"] },
];
const settings: NavGroup = { label: "Settings", Icon: Settings, pages: ["business", "backups"] };
const titles = {
  home: "Home",
  tracker: "Time tracker",
  reports: "Reports",
  invoices: "Invoices",
  bank: "Bank",
  taxes: "Taxes",
  expenses: "Expenses",
  projects: "Projects",
  clients: "Clients",
  business: "Business profile",
  backups: "Backups",
} as const;
const emptyFilters = {
  q: "",
  project: "",
  client: "",
  status: "",
  from: "",
  to: "",
};
const entryModeStorageKey = "freiberio-entry-mode";

/**
 * Connect the selected section to the unlocked workspace. Periodic, focus and storage
 * refreshes can replace list data while a modal still holds its original selection.
 */
export function WorkspaceApp({
  user,
  section: tab,
  children,
  invoiceId,
  newInvoice = false,
  taxReview = false,
}: {
  user: { name: string; email: string };
  section: WorkspaceSection;
  children?: React.ReactNode;
  invoiceId?: string;
  newInvoice?: boolean;
  taxReview?: boolean;
}) {
  const { t, errorText, dateLocale, formatRate, hours } = useLanguage();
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
    [manageSearch, setManageSearch] = useState(""),
    [clientFilter, setClientFilter] = useState("");
  const [now, setNow] = useState<number | null>(null),
    [refreshKey, setRefreshKey] = useState(0);
  const [entryMode, setEntryMode] = useState<TimeEntryMode>("manual");
  const latestFetch = useRef(0);
  const resetTaskFilters = useRef<(() => void) | null>(null);
  const [invoiceDirty, setInvoiceDirty] = useState(false);
  const [reportIssueOpen, setReportIssueOpen] = useState(false);
  const reportIssueTrigger = useRef<HTMLButtonElement>(null);
  useUnsavedChanges(invoiceDirty, t("Discard unsaved invoice draft changes?"));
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
  const financePage = tab === "bank" || tab === "expenses" || tab === "taxes";
  const finance = useMemo(
    () => data?.finance && { ...data.finance, clients: data.clients },
    [data],
  );
  const query = useMemo(() => {
    const p = new URLSearchParams({ page: String(page) });
    if (financePage) p.set("bank", "true");
    if (tab === "tracker") p.set("completed", "true");
    if (tab === "reports")
      for (const [k, v] of Object.entries(filters)) {
        if (v) {
          if (k === "from" || k === "to") {
            // The picker includes the last local day. Advance to the next
            // local midnight for workspaceRead's exclusive upper bound.
            // A fixed 24 hours would shift it at a daylight saving change.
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
  }, [filters, page, tab, financePage]);
  const refresh = useCallback(async () => {
    // A focus or storage event can supersede an earlier filter request.
    // Only the latest response may replace this view or dismiss its loader.
    const requestId = ++latestFetch.current;
    try {
      const response = await workspaceRequest("/api/workspace?" + query, {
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
      : `Freiberio · ${t(taxReview ? "Tax review" : titles[tab])}`;
  }, [running, runningSeconds, tab, taxReview, t]);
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

  /**
   * Submit a tracker or directory command, refresh this view and signal other tabs.
   * Return false on failure or a busy editor so the caller can keep its unsaved
   * values.
   */
  async function mutate(body: Record<string, unknown>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      const response = await workspaceRequest("/api/workspace", {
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
  const filterClients = archived ? clients : activeClients;
  const selectedClient = filterClients.find((client) => client.id === clientFilter);
  const projectFilterActive = !!manageSearch || !!selectedClient;
  const visibleProjects = tab === "projects" ? (archived ? projects : activeProjects).filter(
    (project) =>
      (!selectedClient || project.clientId === selectedClient.id) &&
      (project.name + " " + project.client.name).toLowerCase().includes(manageSearch.toLowerCase()),
  ) : [];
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
    new Date(iso).toLocaleTimeString(dateLocale, {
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
      ? t("Today")
      : iso === localDate(yesterday)
        ? t("Yesterday")
        : d.toLocaleDateString(dateLocale, {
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
    }));
    setPage(1);
    setSelected([]);
  }

  /**
   * Set the report interval using local calendar dates. The query converts the
   * inclusive last date to the exclusive end expected by the reader.
   */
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
  const picked = entries.filter((e) => selected.includes(e.id));
  const project = picked[0]?.project;
  const eligible =
    project &&
    picked.length === selected.length &&
    picked.every(
      (e) =>
        e.status === "UNBILLED" &&
        e.endedAt &&
        !e.invoiceLine &&
        e.project.clientId === project.clientId &&
        e.project.currencyCode === project.currencyCode,
    );
  const createInvoice = selected.length > 0 && (
    <>
      <button
        className="button primary small"
        disabled={busy || loading || !eligible}
        onClick={() => {
          if (!eligible || !navigation.confirmLeave()) return;
          stageInvoiceEntries(project.clientId, selected);
          router.push("/invoices/new");
        }}
      >
        <ReceiptText size={15} />
        {t("Create invoice")}
      </button>
      {!eligible && (
        <span className="field-note">
          {t(
            "Select completed Billable entries for one client and one currency.",
          )}
        </span>
      )}
    </>
  );
  const entryRow = (e: Entry, report = false) => (
    <div className={`entry-row ${!e.endedAt ? "is-running" : ""}`} key={e.id}>
      {(report || tab === "tracker") && (
        <input
          className="row-check"
          type="checkbox"
          aria-label={t("Select {description}", { description: e.description })}
          disabled={
            !e.endedAt ||
            !!e.invoiceLine ||
            (!report && e.status !== "UNBILLED")
          }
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
              title={t("Open linked invoice")}
              href={invoicePath(e.invoiceLine.invoiceId)}
            >
              {t(e.status === "BILLED" ? "Issued" : "In draft")}
            </WorkspaceLink>
          )}
        </div>
      </div>
      <button
        className={`status-badge ${e.status.toLowerCase()}`}
        title={
          e.invoiceLine
            ? e.status === "BILLED"
              ? t("Linked to an issued invoice")
              : t(
                  "Remove this time from its draft to change its billing status",
                )
            : t("Edit billing status")
        }
        disabled={!!e.invoiceLine}
        onClick={() => open({ kind: "entry", item: e })}
      >
        {e.status === "BILLED" && <Check size={12} />}{" "}
        {t(statusLabels[e.status])}
      </button>
      <div className="entry-times">
        {report && (
          <span className="entry-date">
            {new Date(e.startedAt).toLocaleDateString(dateLocale, {
              day: "numeric",
              month: "short",
            })}
          </span>
        )}
        <span>
          {time(e.startedAt)} <span className="time-dash">–</span>{" "}
          {e.endedAt ? time(e.endedAt) : t("Now")}
        </span>
        {e.endedAt &&
          localDate(new Date(e.startedAt)) !==
            localDate(new Date(e.endedAt)) && (
            <span className="entry-date">
              {t("Ends")} {new Date(e.endedAt).toLocaleDateString(dateLocale)}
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
      <div className="row-actions entry-actions">
        {e.endedAt ? (
          <button
            className="icon-button"
            disabled={
              busy ||
              !!running ||
              e.project.archived ||
              e.project.client.archived
            }
            title={t("Start a new timer for this work")}
            aria-label={t("Continue {description}", {
              description: e.description,
            })}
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
            title={t("Stop timer")}
            aria-label={t("Stop this timer")}
            onClick={() => void mutate({ action: "stop", id: e.id })}
          >
            <Square size={15} />
          </button>
        )}
        {!e.invoiceLine && (
          <ActionMenu
            className="icon-button entry-menu"
            label={t("More actions for {name}", { name: e.description })}
            items={[
              {
                label: t("Edit entry"),
                run: () => open({ kind: "entry", item: e }),
              },
              {
                label: t("Delete entry"),
                danger: true,
                run: () => open({ kind: "delete", item: e }),
              },
            ]}
          />
        )}
        <button
          className="entry-secondary icon-button"
          title={
            e.invoiceLine
              ? e.status === "BILLED"
                ? t("Linked to an issued invoice")
                : t("Remove this time from its draft before editing")
              : t("Edit entry")
          }
          disabled={!!e.invoiceLine}
          aria-label={t("Edit {description}", { description: e.description })}
          onClick={() => open({ kind: "entry", item: e })}
        >
          <Pencil size={15} />
        </button>
        <button
          className="entry-secondary icon-button danger-hover"
          title={
            e.invoiceLine
              ? e.status === "BILLED"
                ? t("Linked to an issued invoice")
                : t("Remove this time from its draft before deleting")
              : t("Delete entry")
          }
          disabled={!!e.invoiceLine}
          aria-label={t("Delete {description}", { description: e.description })}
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
          {t("{start}–{end} of {count} entries", {
            start: (page - 1) * 50 + 1,
            end: Math.min(page * 50, data.count),
            count: data.count,
          })}
        </span>
        <div>
          <button
            className="icon-button"
            aria-label={t("Previous page")}
            disabled={page === 1}
            onClick={() => {
              setPage((p) => p - 1);
              setSelected([]);
            }}
          >
            <ChevronLeft size={18} />
          </button>
          <span>{t("Page {page}", { page })}</span>
          <button
            className="icon-button"
            aria-label={t("Next page")}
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
  const group = primaryGroups.find((item) => item.pages.includes(tab)) ?? settings;
  function sidebarLink(item: NavGroup) {
    const { Icon, pages, label } = item;
    const href = workspacePaths[pages[0]];
    const selected = item === group;
    const link = (
      <WorkspaceLink
        key={href}
        href={href}
        aria-current={selected ? "location" : undefined}
        className={`nav-item ${selected ? "active" : ""} ${pages[0] === "invoices" ? "nav-divider" : ""}`}
        onClick={() => {
          if (href === window.location.pathname + window.location.search) setMobile(false);
        }}
        onNavigate={() => setMobile(false)}
      >
        <Icon size={19} aria-hidden />
        <span>{t(label)}</span>
        {pages[0] === "tracker" && running && <span className="running-dot" />}
      </WorkspaceLink>
    );
    const bookkeeping = pages[0] === "bank";
    const count = bookkeeping ? data?.bankToClassify : pages[0] === "taxes" ? data?.taxToReview : 0;
    if (!count) return link;
    const task = bookkeeping
      ? t(count === 1 ? "Classify 1 bank transaction" : "Classify {count} bank transactions", { count })
      : t(count === 1 ? "Review 1 record for tax" : "Review {count} records for tax", { count });
    const target = bookkeeping ? bankClassificationPath() : taxReviewPath;
    function openTasks() {
      setMobile(false);
      if (window.location.pathname !== (bookkeeping ? workspacePaths.bank : taxReviewPath)) return;
      // The count covers the whole workspace, including rows hidden by a local search or a transaction link.
      resetTaskFilters.current?.();
      if (window.location.hash && target === window.location.pathname + window.location.search)
        window.history.pushState(null, "", target);
      window.scrollTo(0, 0);
    }
    return (
      <div key={href} className="nav-with-count">
        {link}
        <WorkspaceLink className="nav-count" href={target} title={task} aria-label={task}
          onReselect={openTasks}
          onNavigate={openTasks}>
          <span>{count}</span>
        </WorkspaceLink>
      </div>
    );
  }
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobile ? "mobile-open" : ""}`}>
        <Brand />
        <nav>
          {primaryGroups.map(sidebarLink)}
        </nav>
        <div className="sidebar-bottom">
          {sidebarLink(settings)}
          <WorkspaceLink className="nav-item" href="/account">
            {t("Account access")}
          </WorkspaceLink>
          <button
            ref={reportIssueTrigger}
            className="nav-item"
            type="button"
            aria-haspopup="dialog"
            onClick={() => setReportIssueOpen(true)}
          >
            <Bug size={19} aria-hidden="true" />
            <span>{t("Report an issue")}</span>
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
              aria-label={t("Sign out")}
              title={t("Sign out")}
              onClick={async () => {
                if (busy || !navigation.confirmLeave()) return;
                setBusy(true);
                try {
                  const result = await authClient.signOut();
                  if (result.error) throw new Error(result.error.message);
                  navigation.clear();
                  lockVault();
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
          aria-label={t("Close navigation")}
          onClick={() => setMobile(false)}
        />
      )}
      <div className="main-shell">
        <header className="topbar">
          <div>
            <button
              className="icon-button mobile-menu"
              aria-label={t("Open navigation")}
              onClick={() => setMobile(true)}
            >
              <Menu size={20} />
            </button>
            <span className="top-date">
              <CalendarDays size={15} />
              {now
                ? new Date(now).toLocaleDateString(dateLocale, {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })
                : null}
            </span>
          </div>
          <BackupReminder owner={user.email} />
          <div className="topbar-actions">
            <button
              className="icon-button"
              aria-label={t("Refresh workspace")}
              title={t("Refresh workspace")}
              disabled={loading || busy}
              onClick={() => {
                setError("");
                setRefreshKey((n) => n + 1);
              }}
            >
              <RotateCcw size={18} />
            </button>
            <button
              className="icon-button"
              aria-label={t("Lock workspace")}
              title={t("Lock workspace")}
              onClick={() => {
                if (navigation.confirmLeave()) {
                  navigation.clear();
                  lockVault();
                }
              }}
            >
              <LockKeyhole size={18} />
            </button>
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </header>
        <main className="main-content">
          {tab !== "home" && !financePage && (
            <div
              className={
                tab === "reports"
                  ? "page-heading reports-heading"
                  : "page-heading"
              }
            >
              <h1>{t(group.label)}</h1>
              {tab === "tracker" ||
              tab === "backups" ||
              tab === "business" ||
              tab === "invoices" ? null : tab === "reports" ? (
                <button
                  className="button secondary"
                  onClick={async () => {
                    try {
                      const response = await workspaceRequest(
                        "/api/workspace?" + query + "&export=csv",
                      );
                      if (!response.ok)
                        throw new Error((await response.json()).error);
                      downloadFile(
                        await response.text(),
                        "freiberio-report.csv",
                        "text/csv;charset=utf-8",
                      );
                    } catch (error) {
                      setError(
                        error instanceof Error
                          ? error.message
                          : "Something went wrong. Please try again.",
                      );
                    }
                  }}
                >
                  <Download size={17} />
                  {t("Export CSV")}
                </button>
              ) : (
                <button
                  className="button primary"
                  disabled={tab === "projects" && !activeClients.length}
                  onClick={() =>
                    open({ kind: tab === "projects" ? "project" : "client" })
                  }
                >
                  <Plus size={17} />
                  {t(tab === "projects" ? "Add project" : "Add client")}
                </button>
              )}
            </div>
          )}
          {!financePage && group.pages.length > 1 && (
            <WorkspaceTabs
              label={t(group.label)}
              current={workspacePaths[tab]}
              links={group.pages.map((id) => ({
                label: titles[id],
                href: workspacePaths[id],
                count: id === "clients" ? activeClients.length : id === "projects" ? activeProjects.length : undefined,
              }))}
            />
          )}
          {error && !modal && (
            <div className="error-message workspace-error" role="alert">
              {errorText(error)}
              <button
                className="icon-button"
                aria-label={t("Dismiss error")}
                onClick={() => setError("")}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {tab === "home" && (
            <>
              <HomeDashboard name={user.name} refreshKey={refreshKey} />
            </>
          )}
          {financePage &&
            (!finance ? (
              <p role="status">{t("Loading workspace…")}</p>
            ) : tab === "bank" ? (
              <Bank data={finance} refresh={refresh} resetFilters={resetTaskFilters} />
            ) : tab === "taxes" ? (
              <Taxes data={finance} refresh={refresh} review={taxReview} resetFilters={resetTaskFilters} />
            ) : (
              <Expenses data={finance} refresh={refresh} />
            ))}
          {tab === "backups" && <WorkspaceBackups owner={user.email} />}
          {tab === "invoices" && !data && (
            <p role="status">{t("Loading workspace…")}</p>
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
              onSaved={() => {
                void refresh();
                try {
                  localStorage.setItem("freiberio-refresh", String(Date.now()));
                } catch {}
              }}
            >
              {children}
            </BusinessProfileForm>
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
                  <span>{t("Today")}</span>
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
                  <span>{t("This week")}</span>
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
                        ? t("Add your first client")
                        : t("Add your first project")}
                    </h2>
                    <p>
                      {!activeClients.length
                        ? t("Create a client and project before adding time.")
                        : t("Time entries must be assigned to a project.")}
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
                    {!activeClients.length
                      ? t("Add a client")
                      : t("Add a project")}
                  </button>
                </section>
              )}
              <div className="section-heading">
                <h2>
                  {t("Your time entries")}{" "}
                  <span className="count-badge">{data?.count || 0}</span>
                </h2>
                <span>{loading ? t("Updating…") : t("Most recent first")}</span>
              </div>
              {!!selected.length && (
                <div className="bulk-toolbar">
                  <button
                    className="button secondary small"
                    onClick={() => setSelected([])}
                  >
                    {t("Clear selection ({count})", { count: selected.length })}
                  </button>
                  {createInvoice}
                </div>
              )}
              {entries.length ? (
                Object.entries(grouped).map(([date, list]) => (
                  <section className="day-group report-table" key={date}>
                    <header>
                      <h3>{dateLabel(date)}</h3>
                      <span>
                        {data && data.count > 50 ? t("Shown") : t("Total")}{" "}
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
                    loading
                      ? t("Loading your workspace…")
                      : t("No time entries")
                  }
                  text={t(
                    "Use the entry bar above to add time or start a timer.",
                  )}
                />
              )}
              {pagination}
            </>
          )}
          {(tab === "reports" || tab === "clients" || tab === "projects") &&
            !data &&
            !error && <p role="status">{t("Loading workspace…")}</p>}
          {tab === "reports" && data && (
            <>
              <section className="report-filters">
                <div className="filter-top">
                  <span>
                    <SlidersHorizontal size={17} />
                    {t("Filter your time")}
                  </span>
                  <div>
                    <button onClick={() => quickRange("week")}>
                      {t("This week")}
                    </button>
                    <button onClick={() => quickRange("month")}>
                      {t("This month")}
                    </button>
                    <button onClick={() => quickRange("all")}>
                      {t("All time")}
                    </button>
                  </div>
                </div>
                <details className="report-extra">
                  <summary>
                    {t("Filters")} ·{" "}
                    {[
                      !filters.from && !filters.to ? t("All time") : null,
                      filters.from &&
                        t("From") +
                          " " +
                          new Date(filters.from + "T12:00").toLocaleDateString(
                            dateLocale,
                          ),
                      filters.to &&
                        t("To") +
                          " " +
                          new Date(filters.to + "T12:00").toLocaleDateString(
                            dateLocale,
                          ),
                      filters.q,
                      clients.find((c) => c.id === filters.client)?.name,
                      projects.find((p) => p.id === filters.project)?.name,
                      filters.status &&
                        t(statusLabels[filters.status as Status]),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </summary>
                  <div className="filter-grid">
                    <label className="search-label">
                      {t("Description")}
                      <div className="search-input">
                        <Search size={16} />
                        <input
                          placeholder={t("Search descriptions")}
                          value={filters.q}
                          onChange={(e) => updateFilter("q", e.target.value)}
                        />
                      </div>
                    </label>
                    <label>
                      {t("Client")}
                      <SelectField
                        aria-label={t("Client")}
                        searchable
                        value={filters.client}
                        onChange={(value) => updateFilter("client", value)}
                        options={[
                          { value: "", label: t("All clients") },
                          ...clients.map((c) => ({
                            value: c.id,
                            label: c.name,
                          })),
                        ]}
                      />
                    </label>
                    <label>
                      {t("Project")}
                      <SelectField
                        aria-label={t("Project")}
                        searchable
                        value={filters.project}
                        onChange={(value) => updateFilter("project", value)}
                        options={[
                          { value: "", label: t("All projects") },
                          ...projects
                            .filter(
                              (p) =>
                                !filters.client ||
                                p.clientId === filters.client,
                            )
                            .map((p) => ({ value: p.id, label: p.name })),
                        ]}
                      />
                    </label>
                    <label>
                      {t("Billing status")}
                      <SelectField
                        aria-label={t("Billing status")}
                        value={filters.status}
                        onChange={(value) => updateFilter("status", value)}
                        options={[
                          { value: "", label: t("Any status") },
                          {
                            value: "UNBILLED",
                            label: t(statusLabels.UNBILLED),
                          },
                          {
                            value: "NON_BILLABLE",
                            label: t(statusLabels.NON_BILLABLE),
                          },
                          { value: "BILLED", label: t(statusLabels.BILLED) },
                        ]}
                      />
                    </label>
                    <label>
                      {t("From")}
                      <input
                        type="date"
                        value={filters.from}
                        onChange={(e) => updateFilter("from", e.target.value)}
                      />
                    </label>
                    <label>
                      {t("To")}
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
                      {t("Clear filters")}
                    </button>
                  </div>
                </details>
              </section>
              <div className="report-cards">
                <Metric
                  label={t("Total tracked")}
                  value={hours(total)}
                  note={t("Completed time")}
                />
                <Metric
                  label={t("Billable")}
                  value={hours((totals.UNBILLED || 0) + (totals.BILLED || 0))}
                  note={t("Includes billed time")}
                />
                <Metric
                  label={t("Unbilled, including drafts")}
                  value={hours(totals.UNBILLED || 0)}
                  note={t("{time} in drafts", {
                    time: hours(data.draftSeconds),
                  })}
                  accent
                />
                <Metric
                  label={t("Already billed")}
                  value={hours(totals.BILLED || 0)}
                  note={t("Marked as billed")}
                />
              </div>
              {!!data?.projectTotals.length && (
                <details className="project-breakdown">
                  <summary>
                    {t("Time by project")} · {t("Top 5 · completed time")}
                  </summary>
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
                </details>
              )}
              <div className="section-heading">
                <h2>
                  {t("Detailed entries")}{" "}
                  <span className="count-badge">{data?.count || 0}</span>
                </h2>
                <span>
                  {loading
                    ? t("Updating…")
                    : t("Dates follow entry start time")}
                </span>
              </div>
              <div className="report-table">
                <div className="bulk-toolbar">
                  <label className="check-label">
                    <input
                      type="checkbox"
                      aria-label={t(
                        "Select all completed entries on this page",
                      )}
                      checked={
                        !!visibleCompleted.length &&
                        visibleCompleted.every((id) => selected.includes(id))
                      }
                      onChange={(e) =>
                        setSelected(e.target.checked ? visibleCompleted : [])
                      }
                    />
                    {selected.length
                      ? t("{count} selected", { count: selected.length })
                      : t("Select entries")}
                  </label>
                  {!!selected.length && (
                    <div>
                      {createInvoice}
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
                        {t("Mark billed")}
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
                        {t("Mark billable")}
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
                        {t("Non-billable")}
                      </button>
                    </div>
                  )}
                </div>
                {entries.length ? (
                  entries.map((e) => entryRow(e, true))
                ) : loading ? (
                  <p role="status">{t("Updating…")}</p>
                ) : (
                  <Empty
                    icon={<Search size={25} />}
                    title={t("No time entries found.")}
                    text={t("Try a wider date range or clear your filters.")}
                  />
                )}
              </div>
              {pagination}
              <p className="field-note report-note">
                {t(
                  "Totals include completed entries only. Dates and times use {zone}. CSV timestamps are UTC.",
                  {
                    zone: now
                      ? Intl.DateTimeFormat().resolvedOptions().timeZone
                      : t("your local timezone"),
                  },
                )}
              </p>
            </>
          )}
          {(tab === "clients" || tab === "projects") && data && (
            <>
              <div className="management-toolbar">
                <div className="search-input">
                  <Search size={17} />
                  <input
                    aria-label={t(
                      tab === "projects" ? "Search projects" : "Search clients",
                    )}
                    placeholder={t(
                      tab === "projects"
                        ? "Search projects…"
                        : "Search clients…",
                    )}
                    value={manageSearch}
                    onChange={(e) => setManageSearch(e.target.value)}
                  />
                </div>
                {tab === "projects" && (
                  <SelectField
                    className="project-client-filter"
                    aria-label={t("Filter projects by client")}
                    searchable
                    singleLine
                    maxMenuWidth={440}
                    value={selectedClient?.id ?? ""}
                    onChange={setClientFilter}
                    options={[
                      { value: "", label: t("All clients") },
                      ...filterClients.map((client) => ({
                        value: client.id,
                        label: client.name + (client.archived ? t(" (archived)") : ""),
                      })),
                    ]}
                  />
                )}
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={archived}
                    onChange={(e) => {
                      if (!e.target.checked && selectedClient?.archived) setClientFilter("");
                      setArchived(e.target.checked);
                    }}
                  />
                  {t("Show archived")}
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
                                {t("Archived")}
                              </span>
                            )}
                          </h2>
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
                              <>
                                <p>
                                  {rate
                                    ? t("{rate} / hour", {
                                        rate: formatRate(
                                          rate.amount,
                                          c.billingCurrency,
                                        ),
                                      })
                                    : t("{currency} · Rate not set", {
                                        currency: c.billingCurrency,
                                      })}
                                </p>
                                <details>
                                  <summary>
                                    {t("Contact and rate details")}
                                  </summary>
                                  {rate && (
                                    <p>
                                      {t("{source} · excluding VAT", {
                                        source: t(
                                          rate.source === "client"
                                            ? "Client rate"
                                            : "Business default",
                                        ),
                                      })}
                                    </p>
                                  )}
                                  {c.email && <p>{c.email}</p>}
                                  <p>
                                    {[
                                      c.billingName,
                                      c.addressLine1,
                                      c.addressLine2,
                                      c.postalCode,
                                      c.city,
                                      c.countryCode,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </p>
                                  {c.notes && (
                                    <p className="client-notes">{c.notes}</p>
                                  )}
                                </details>
                              </>
                            );
                          })()}
                        </div>
                        <span className="project-count">
                          {t(
                            c._count.projects === 1
                              ? "{count} project"
                              : "{count} projects",
                            { count: c._count.projects },
                          )}
                        </span>
                        <div className="row-actions">
                          <button
                            className="icon-button"
                            aria-label={t("Edit client {name}", {
                              name: c.name,
                            })}
                            onClick={() => open({ kind: "client", item: c })}
                          >
                            <Pencil size={17} />
                          </button>
                          <button
                            className="icon-button"
                            disabled={busy}
                            aria-label={t(
                              c.archived
                                ? "Restore client {name}"
                                : "Archive client {name}",
                              { name: c.name },
                            )}
                            title={
                              c.archived
                                ? t("Restore client")
                                : t("Archive client")
                            }
                            onClick={() =>
                              c.archived
                                ? void mutate({
                                    action: "archive-client",
                                    id: c.id,
                                    archived: false,
                                  })
                                : open({
                                    kind: "archive",
                                    action: "archive-client",
                                    item: c,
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
                        manageSearch
                          ? t("No matching clients.")
                          : t("No clients")
                      }
                      text={
                        manageSearch
                          ? t("Try a different client name.")
                          : t("Add a client before creating projects.")
                      }
                      action={
                        !manageSearch ? (
                          <button
                            className="button primary"
                            onClick={() => open({ kind: "client" })}
                          >
                            <Plus size={16} />
                            {t("Add a client")}
                          </button>
                        ) : undefined
                      }
                    />
                  )}
                </div>
              ) : (
                <div className="project-grid">
                  {visibleProjects.map((p) => (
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
                              aria-label={t("Edit project {name}", {
                                name: p.name,
                              })}
                              onClick={() => open({ kind: "project", item: p })}
                            >
                              <Pencil size={16} />
                            </button>
                            <button
                              className="icon-button"
                              disabled={busy}
                              aria-label={t(
                                p.archived
                                  ? "Restore project {name}"
                                  : "Archive project {name}",
                                { name: p.name },
                              )}
                              title={
                                p.archived
                                  ? t("Restore project")
                                  : t("Archive project")
                              }
                              onClick={() =>
                                p.archived
                                  ? void mutate({
                                      action: "archive-project",
                                      id: p.id,
                                      archived: false,
                                    })
                                  : open({
                                      kind: "archive",
                                      action: "archive-project",
                                      item: p,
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
                                    ? t("{currency} · Rate not set", {
                                        currency: p.currencyCode,
                                      })
                                    : t("{rate} / hour", {
                                        rate: formatRate(
                                          rate.amount,
                                          p.currencyCode,
                                        ),
                                      })}
                                </strong>
                                <details>
                                  <summary>{t("Rate details")}</summary>
                                  <small>
                                    {rate == null
                                      ? t("Add a rate to prepare for invoicing")
                                      : t("{source} · excluding VAT", {
                                          source: t(
                                            rate.source === "project"
                                              ? "Project rate"
                                              : rate.source === "client"
                                                ? "Client rate"
                                                : "Business default",
                                          ),
                                        })}
                                  </small>
                                </details>
                              </>
                            );
                          })()}
                        </div>
                        <footer>
                          <span
                            className={`status-badge ${p.billable ? "unbilled" : "non_billable"}`}
                          >
                            {p.archived || p.client.archived
                              ? t("Archived")
                              : p.billable
                                ? t("Billable")
                                : t("Non-billable")}
                          </span>
                          <span>
                            {t(
                              p._count.entries === 1
                                ? "{count} entry"
                                : "{count} entries",
                              { count: p._count.entries },
                            )}
                          </span>
                        </footer>
                      </article>
                    ))}
                  {!visibleProjects.length && (
                    <Empty
                      icon={<FolderKanban size={27} />}
                      title={
                        projectFilterActive
                          ? t("No matching projects.")
                          : t("No projects")
                      }
                      text={
                        projectFilterActive
                          ? t("Try another client or project name.")
                          : activeClients.length
                            ? t("Add a project and assign it to a client.")
                            : t("Add a client before creating projects.")
                      }
                      action={
                        projectFilterActive ? (
                          <button
                            className="button secondary"
                            onClick={() => { setManageSearch(""); setClientFilter(""); }}
                          >
                            {t("Clear filters")}
                          </button>
                        ) : (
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
                              ? t("Add a project")
                              : t("Add a client")}
                          </button>
                        )
                      }
                    />
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>
      {notice && (
        <div className="toast" role="status">
          <Check size={17} />
          {errorText(notice)}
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
                ? t("Edit client")
                : t("Add a client")
              : modal.kind === "project"
                ? modal.item
                  ? t("Edit project")
                  : t("Add a project")
                : modal.kind === "entry"
                  ? modal.item
                    ? t("Edit time entry")
                    : t("Add time manually")
                  : modal.kind === "archive"
                    ? t(
                        modal.action === "archive-client"
                          ? "Archive client"
                          : "Archive project",
                      )
                    : t("Delete time entry?")
          }
          onClose={close}
        >
          {error && (
            <div className="error-message" role="alert">
              {errorText(error)}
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
              defaultClient={selectedClient?.archived ? undefined : selectedClient}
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
          ) : modal.kind === "archive" ? (
            <>
              <strong>{modal.item.name}</strong>
              <p className="delete-text">
                {t(
                  "Archiving keeps historical time and reports intact. Archived clients and projects cannot be used for new timers.",
                )}
              </p>
              <footer className="modal-footer">
                <button className="button secondary" onClick={close}>
                  {t("Cancel")}
                </button>
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await mutate({
                        action: modal.action,
                        id: modal.item.id,
                        archived: true,
                      })
                    )
                      setModal(null);
                  }}
                >
                  {t(
                    modal.action === "archive-client"
                      ? "Archive client"
                      : "Archive project",
                  )}
                </button>
              </footer>
            </>
          ) : (
            <>
              <p className="delete-text">
                {t("“{description}” will be permanently deleted.", {
                  description: modal.item.description,
                })}
                {!modal.item.endedAt
                  ? t(" This will also stop the running timer.")
                  : ""}
              </p>
              <footer className="modal-footer">
                <button className="button secondary" onClick={close}>
                  {t("Cancel")}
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
                  {t("Delete entry")}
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
