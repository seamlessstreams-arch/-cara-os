"use client";

// ══════════════════════════════════════════════════════════════════════════════
// CARA — SIDEBAR (redesigned)
// 3-domain grouped navigation. Calm, premium, role-aware.
// ══════════════════════════════════════════════════════════════════════════════

import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { DOMAIN_NAV } from "@/config/navigation";
import { usePermissions } from "@/hooks/use-permissions";
import { currentUserId } from "@/lib/auth/current-user";
import { isLiveTenant } from "@/lib/db/live-mode";
import { useAuthContext } from "@/contexts/auth-context";
import { useSidebar } from "@/contexts/sidebar-context";
import { APP_ROLE_LABELS, type AppRole } from "@/lib/permissions";
import { api } from "@/hooks/use-api";
import type { StaffMember } from "@/types";

// ── useStaff (inlined from use-staff) ───────────────────────────────────────

interface StaffEnriched extends StaffMember {
  is_on_shift_today: boolean;
  today_shift_type: string | null;
  today_shift_status: string | null;
  supervision_overdue: boolean;
  supervision_days_until_due: number | null;
  training_total_count: number;
  training_expired_count: number;
  training_expiring_count: number;
  active_tasks: number;
  overdue_tasks: number;
  is_on_leave_today: boolean;
  notifications_unread: number;
}

function useStaff(params?: { role?: string; status?: string; employment_type?: string }) {
  const query = new URLSearchParams();
  if (params?.role) query.set("role", params.role);
  if (params?.status) query.set("status", params.status);
  if (params?.employment_type) query.set("employment_type", params.employment_type);

  return useQuery({
    queryKey: ["staff", params],
    queryFn: () =>
      api.get<{ data: StaffEnriched[]; meta: Record<string, number> }>(`/staff?${query}`),
  });
}

// ── useHomeName (inlined from use-home-profile) ─────────────────────────────

interface HomeProfile {
  id: string;
  name: string;
  address: string;
  ofsted_urn: string | null;
}

interface HomeProfileResult {
  provisioned: boolean;
  home: HomeProfile | null;
}

function useHomeProfile() {
  return useQuery({
    queryKey: ["home-profile"],
    // apiFetch returns the route's envelope verbatim — {data: {...}} — so the
    // payload must be unwrapped here. Shipped without this, the hook read
    // undefined and served the fallback in BOTH modes: live looked correct by
    // coincidence (fallback is right there pre-provisioning), and the demo
    // sidebar quietly said "This home" instead of the seeded name.
    queryFn: () =>
      api.get<{ data: HomeProfileResult }>("/home-profile").then((r) => r.data),
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
  });
}

function useHomeName(fallback = "This home"): string {
  const { data } = useHomeProfile();
  return data?.home?.name?.trim() || fallback;
}
import { Badge } from "@/components/ui/badge";
import { CaraStatusBadge } from "@/components/cara/cara-health-panel";
import { OnDutyBar } from "@/components/layout/on-duty-bar";
import {
  ChevronDown, ChevronRight, ChevronUp,
  PanelLeftClose, PanelLeft,
  // Primary nav icons
  LayoutDashboard, Heart, Users, Building2, ShieldCheck, BarChart3, Sparkles, Settings,
  // Child icons
  HeartHandshake, HeartPulse, ClipboardList, BookOpen, AlertTriangle, ShieldAlert, MessageCircle,
  MapPin, Shield, Pill, PhoneCall, ScrollText, FileText, FileCheck, FileSignature,
  // Team icons
  Calendar, MessageSquare, GraduationCap, UserCheck, Fingerprint, TrendingUp,
  Network, Milestone, CalendarDays, CalendarClock, CalendarRange, Clock,
  // Home icons
  Car, Wrench, Receipt, Lock,
  // Compliance icons
  Gavel, Gauge, Scale, Eye, Flag, ClipboardCheck, Award,
  // Reports icons
  BarChart2,
  // Cara icons
  Brain, Radar, ListChecks, Layers, Puzzle, PlayCircle, Lightbulb, Activity, BookMarked,
  Wand2,
  // Other
  Ear, EarOff, BellOff, ScanEye, Sprout, DoorOpen, Target, ArrowRightLeft, CheckSquare, User, Moon, Share2, FolderArchive, GitCompare, LineChart,
  // Domain nav icons
  Zap, CalendarCheck, Sunrise,
} from "lucide-react";

function userId(): string {
  if (typeof window === "undefined") return "staff_darren";
  return currentUserId();
}

const OPTS = { refetchInterval: 60_000, staleTime: 30_000 };

function get(url: string) {
  return fetch(url, { headers: { "X-User-Id": userId() } }).then((r) =>
    r.ok ? r.json() : null
  );
}

interface SidebarCounts {
  /** Overdue (past due + not completed) task count */
  tasks: number;
  /** Open incident count */
  incidents: number;
  /** Care forms currently awaiting review/approval */
  forms: number;
  /** Unread notifications count */
  notifications: number;
  /** Care events awaiting manager review */
  care_events_review: number;
  /** Live action items needing the user (emergencies / acks / staffing / sign-offs) */
  action_center: number;
}

function useSidebarCounts(): SidebarCounts {
  const tasksQ = useQuery<{ meta: { overdue: number; urgent: number } } | null>({
    queryKey: ["sidebar", "tasks"],
    queryFn: () => get("/api/v1/tasks"),
    ...OPTS,
  });

  const incidentsQ = useQuery<{ meta: { open: number } } | null>({
    queryKey: ["sidebar", "incidents"],
    queryFn: () => get("/api/v1/incidents"),
    ...OPTS,
  });

  const formsQ = useQuery<{ meta: { pending_review: number } } | null>({
    queryKey: ["sidebar", "forms"],
    queryFn: () => get("/api/v1/forms"),
    ...OPTS,
  });

  const notifsQ = useQuery<Notification[] | null>({
    queryKey: ["sidebar", "notifications"],
    queryFn: () => get(`/api/v1/notifications?recipient_id=${userId()}&unread_only=true`),
    ...OPTS,
  });

  const careEventsReviewQ = useQuery<{ meta: { status_counts: Record<string, number> } } | null>({
    queryKey: ["sidebar", "care-events-review"],
    queryFn: () => get("/api/v1/care-events?status=manager_review_required&limit=1"),
    ...OPTS,
  });

  const actionCenterQ = useQuery<{ data: { total: number } } | null>({
    queryKey: ["sidebar", "action-center"],
    queryFn: () => get("/api/v1/action-center"),
    ...OPTS,
  });

  // Show overdue + urgent for tasks — the most actionable number
  const taskOverdue = tasksQ.data?.meta?.overdue ?? 0;
  const taskUrgent  = tasksQ.data?.meta?.urgent  ?? 0;

  return {
    tasks:              Math.max(taskOverdue, taskUrgent),
    incidents:          incidentsQ.data?.meta?.open          ?? 0,
    forms:              formsQ.data?.meta?.pending_review    ?? 0,
    notifications:      Array.isArray(notifsQ.data) ? notifsQ.data.length : 0,
    care_events_review: careEventsReviewQ.data?.meta?.status_counts?.manager_review_required ?? 0,
    action_center:      actionCenterQ.data?.data?.total ?? 0,
  };
}

// ── Icon lookup ───────────────────────────────────────────────────────────────

const ICON_MAP: Record<string, React.ElementType> = {
  LayoutDashboard, Heart, Users, Building2, ShieldCheck, BarChart3, Sparkles, Settings,
  HeartHandshake, HeartPulse, ClipboardList, BookOpen, AlertTriangle, ShieldAlert, MessageCircle,
  MapPin, Shield, Pill, PhoneCall, ScrollText, FileText, FileCheck, FileSignature,
  Calendar, MessageSquare, GraduationCap, UserCheck, Fingerprint, TrendingUp,
  Network, Milestone, CalendarDays, CalendarClock, CalendarRange, Clock,
  Car, Wrench, Receipt, Lock,
  Gavel, Gauge, Scale, Eye, Flag, ClipboardCheck, Award,
  BarChart2,
  Brain, Radar, ListChecks, Layers, Puzzle, PlayCircle, Lightbulb, Activity, BookMarked,
  Wand2,
  Ear, EarOff, BellOff, ScanEye, Sprout, DoorOpen, Target, ArrowRightLeft, CheckSquare, User, Moon, Share2, FolderArchive, GitCompare, LineChart,
  Zap, CalendarCheck, Sunrise,
};

// ── Primary section icons ─────────────────────────────────────────────────────

const PRIMARY_ICONS: Record<string, React.ElementType> = {
  today:        LayoutDashboard,
  children:     HeartHandshake,
  team:         Users,
  home:         Building2,
  compliance:   ShieldCheck,
  reports:      BarChart3,
  cara:         Sparkles,
  settings:     Settings,
  // Domain nav IDs
  young_person: HeartHandshake,
  employee:     Users,
};

// ── Role Switcher ─────────────────────────────────────────────────────────────

function RoleSwitcher({ collapsed }: { collapsed: boolean }) {
  const { currentUser, currentRole, setCurrentUserId, identityUnresolved } = useAuthContext();
  const [open, setOpen] = useState(false);
  // On a live tenant this is an identity DISPLAY, not a switcher: you are who
  // the session says you are. Leaving the dropdown up would offer a list of
  // real colleagues to "become" — inert since setCurrentUserId no-ops on live,
  // but it reads as an invitation to act as someone else, in the one product
  // where who did what is a regulated record.
  const live = isLiveTenant();
  const canSwitch = !live;
  const staffQuery = useStaff();
  const staffByRole = (staffQuery.data?.data ?? [])
    .filter((s: StaffEnriched) => s.is_active)
    .reduce<Record<string, StaffEnriched[]>>((acc, s: StaffEnriched) => {
      if (!acc[s.role]) acc[s.role] = [];
      acc[s.role].push(s);
      return acc;
    }, {});

  const initials = `${currentUser?.first_name?.[0] ?? ""}${currentUser?.last_name?.[0] ?? ""}`;

  return (
    <div className="relative border-t border-white/10">
      <button
        onClick={() => canSwitch && setOpen((v) => !v)}
        aria-expanded={canSwitch ? open : undefined}
        disabled={!canSwitch}
        className={cn(
          "w-full flex items-center gap-3 px-4 py-3.5 text-sm transition-colors",
          canSwitch ? "hover:bg-white/5" : "cursor-default",
          collapsed && "justify-center px-0 py-3",
        )}
        title={collapsed ? currentUser?.full_name : undefined}
      >
        <div className="cara-spark-grad h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold text-[#08131f] shrink-0">
          {initials || "?"}
        </div>
        {!collapsed && (
          <>
            <div className="flex-1 min-w-0 text-left">
              <p className="text-sm font-medium text-[var(--cs-navy)] truncate leading-tight">
                {currentUser?.full_name ?? (identityUnresolved ? "Not signed in" : "Loading…")}
              </p>
              <p className="text-[11px] text-[var(--cs-text-muted)] truncate">
                {identityUnresolved
                  ? "Your login is not linked to a staff record"
                  : currentUser && (APP_ROLE_LABELS[currentRole as AppRole] ?? currentRole)}
              </p>
            </div>
            {canSwitch && (open
              ? <ChevronUp className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              : <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            )}
          </>
        )}
      </button>

      {canSwitch && open && !collapsed && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden />
          <div className="cara-chrome absolute bottom-full left-0 right-0 mb-1 z-50 mx-3 rounded-2xl border border-white/10 bg-[#0e1730] shadow-2xl py-2 max-h-[55vh] overflow-y-auto">
            <div className="px-4 py-2 border-b border-white/10">
              <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                Switch demo user
              </p>
            </div>
            {Object.entries(staffByRole).map(([role, members]) => (
              <div key={role}>
                <div className="px-4 pt-3 pb-1">
                  <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-widest">
                    {APP_ROLE_LABELS[role as AppRole] ?? role}
                  </p>
                </div>
                {members.map((member: StaffEnriched) => (
                  <button
                    key={member.id}
                    onClick={() => { setCurrentUserId(member.id); setOpen(false); }}
                    className={cn(
                      "w-full flex items-center gap-2.5 px-4 py-2 text-sm text-[var(--cs-text-secondary)] hover:bg-white/5 transition-colors",
                      currentUser?.id === member.id && "bg-white/10 text-white",
                    )}
                  >
                    <div className={cn(
                      "h-6 w-6 rounded-full flex items-center justify-center text-[10px] font-semibold shrink-0",
                      currentUser?.id === member.id
                        ? "bg-indigo-500/30 text-indigo-100"
                        : "bg-white/10 text-slate-400",
                    )}>
                      {member.first_name[0]}{member.last_name[0]}
                    </div>
                    <span className="truncate">{member.full_name}</span>
                    {currentUser?.id === member.id && (
                      <span className="ml-auto text-[9px] text-indigo-300 font-medium">Active</span>
                    )}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ── Main Sidebar ──────────────────────────────────────────────────────────────

export function Sidebar() {
  const pathname = usePathname();
  const { collapsed, setCollapsed } = useSidebar();
  const [expandedGroup, setExpandedGroup] = useState<string | null>(() => {
    // Auto-expand the active section on first render — best effort (SSR safe)
    return null;
  });
  const { canAccess } = usePermissions();
  const counts = useSidebarCounts();
  const { currentRole, currentUser } = useAuthContext();
  const homeName = useHomeName();

  // Determine active top-level group from pathname (uses DOMAIN_NAV)
  function getActiveGroup(): string | null {
    for (const group of DOMAIN_NAV) {
      if (group.children.some((c) => pathname === c.href || pathname.startsWith(c.href + "/"))) {
        return group.id;
      }
    }
    return null;
  }

  const activeGroup = getActiveGroup();

  function toggleGroup(id: string) {
    setExpandedGroup((prev) => (prev === id ? null : id));
  }

  // Which group is "open" for display
  const openGroup = expandedGroup ?? activeGroup;

  return (
    <aside
      className={cn(
        "cara-chrome cara-rail fixed left-0 top-0 z-40 hidden md:flex h-screen flex-col transition-all duration-300 ease-in-out",
        "border-r border-[var(--cs-border)]",
        collapsed ? "w-[64px]" : "w-[256px]",
      )}
    >
      {/* ── Logo & Home ──────────────────────────────────────────────────── */}
      <div className={cn(
        "flex h-[60px] items-center border-b border-[var(--cs-border)] shrink-0",
        collapsed ? "justify-center px-0" : "gap-3 px-4",
      )}>
        <Link href="/dashboard" className="flex items-center gap-3 min-w-0">
          {/* Cara logo — the brand mark stays; the spark lives on the Ask CARA pill */}
          <Image src="/icon-192.png" alt="Cara" width={32} height={32} className="h-8 w-8 shrink-0 rounded-xl" />
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-sm font-bold text-[var(--cs-navy)] leading-tight tracking-tight">
                Cara
              </p>
              <p className="text-[11px] text-[var(--cs-text-secondary)] truncate">{homeName}</p>
            </div>
          )}
        </Link>

        {!collapsed && (
          <button
            onClick={() => setCollapsed(true)}
            className="ml-auto rounded-lg p-1.5 text-[var(--cs-text-muted)] hover:bg-[var(--cs-bg)] hover:text-[var(--cs-navy)] transition-colors shrink-0"
            title="Collapse sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Expand toggle when collapsed */}
      {collapsed && (
        <button
          onClick={() => setCollapsed(false)}
          className="mx-auto mt-2 mb-1 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--cs-text-muted)] hover:bg-[var(--cs-bg)] hover:text-[var(--cs-navy)] transition-colors"
          title="Expand sidebar"
        >
          <PanelLeft className="h-4 w-4" />
        </button>
      )}

      {/* ── Domain Navigation ───────────────────────────────────────────── */}
      <nav className="flex-1 overflow-y-auto py-3 space-y-0.5">
        {DOMAIN_NAV.map((group) => {
          const PrimaryIcon = PRIMARY_ICONS[group.id] ?? LayoutDashboard;

          // Filter children by permission
          const visibleChildren = group.children.filter(
            (c) => !c.module || canAccess(c.module)
          );
          if (!canAccess(group.module ?? "dashboard") && visibleChildren.length === 0) {
            return null;
          }

          const isOpen    = group.id === openGroup && !collapsed;

          // Any child active?
          const childActive = visibleChildren.some(
            (c) => pathname === c.href || pathname.startsWith(c.href + "/")
          );

          if (collapsed) {
            // ── Collapsed: just icon ────────────────────────────────────
            return (
              <div key={group.id} className="px-2">
                <Link
                  href={group.href}
                  title={group.label}
                  className={cn(
                    "flex h-10 w-10 mx-auto items-center justify-center rounded-xl transition-all",
                    childActive
                      ? "bg-[var(--cs-teal)]/15 text-[var(--cs-teal-strong)]"
                      : "text-[var(--cs-text-secondary)] hover:bg-[var(--cs-bg)] hover:text-[var(--cs-navy)]",
                  )}
                >
                  <PrimaryIcon className="h-5 w-5" />
                </Link>
              </div>
            );
          }

          // ── Expanded ─────────────────────────────────────────────────
          return (
            <div key={group.id} className="px-3">
              {/* Primary button row */}
              <div className="flex items-center gap-1">
                <button
                  onClick={() => toggleGroup(group.id)}
                  className={cn(
                    "flex-1 flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all",
                    childActive
                      ? "bg-[var(--cs-teal-bg)] text-[var(--cs-navy)] font-semibold shadow-[inset_2px_0_0_var(--cs-teal)]"
                      : "text-[var(--cs-text-secondary)] hover:bg-[var(--cs-bg)] hover:text-[var(--cs-navy)]",
                  )}
                >
                  <PrimaryIcon className={cn(
                    "h-[18px] w-[18px] shrink-0 transition-colors",
                    childActive ? "text-[var(--cs-teal-strong)]" : "text-[var(--cs-text-muted)]",
                  )} />
                  <span className="flex-1 text-left truncate">{group.label}</span>
                  {isOpen
                    ? <ChevronDown className="h-3.5 w-3.5 text-[var(--cs-text-gentle)] shrink-0" />
                    : <ChevronRight className="h-3.5 w-3.5 text-[var(--cs-text-gentle)] shrink-0" />
                  }
                </button>
              </div>

              {/* Children */}
              {isOpen && visibleChildren.length > 0 && (
                <div className="mt-0.5 ml-3 pl-3 border-l border-[var(--cs-border)] space-y-0.5 pb-1">
                  {visibleChildren.map((child) => {
                    const ChildIcon: React.ElementType = (child.icon ? ICON_MAP[child.icon] : null) ?? ChevronRight;
                    const isChildActive =
                      pathname === child.href ||
                      (child.href !== "/dashboard" && pathname.startsWith(child.href + "/"));

                    // Badge count
                    const badgeCount = child.badgeKey
                      ? counts[child.badgeKey] ?? 0
                      : (child.badge ?? 0);

                    return (
                      <Link
                        key={`${group.id}_${child.href}`}
                        href={child.href}
                        className={cn(
                          "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-all",
                          isChildActive
                            ? "bg-[var(--cs-teal)]/10 text-[var(--cs-teal-strong)] font-medium"
                            : "text-[var(--cs-text-secondary)] hover:bg-[var(--cs-bg)] hover:text-[var(--cs-navy)]",
                        )}
                      >
                        <ChildIcon className={cn(
                          "h-3.5 w-3.5 shrink-0",
                          isChildActive ? "text-[var(--cs-teal-strong)]" : "text-[var(--cs-text-gentle)]",
                        )} />
                        <span className="flex-1 truncate">{child.label}</span>
                        {badgeCount > 0 && (
                          <Badge
                            variant="destructive"
                            className="h-4 min-w-4 justify-center rounded-full px-1 text-[9px] font-bold"
                          >
                            {badgeCount}
                          </Badge>
                        )}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {/* ── Settings (standalone link) ───────────────────────────────── */}
        <div className={cn("px-3 mt-2 pt-2 border-t border-[var(--cs-border)]", collapsed && "px-2")}>
          {collapsed ? (
            <Link
              href="/settings"
              title="Settings"
              className={cn(
                "flex h-10 w-10 mx-auto items-center justify-center rounded-xl transition-all",
                pathname.startsWith("/settings")
                  ? "bg-[var(--cs-teal)]/15 text-[var(--cs-teal-strong)]"
                  : "text-[var(--cs-text-muted)] hover:bg-[var(--cs-bg)] hover:text-[var(--cs-navy)]",
              )}
            >
              <Settings className="h-5 w-5" />
            </Link>
          ) : (
            <Link
              href="/settings"
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all",
                pathname.startsWith("/settings")
                  ? "bg-white/10 text-[var(--cs-navy)]"
                  : "text-[var(--cs-text-secondary)] hover:bg-[var(--cs-bg)] hover:text-[var(--cs-navy)]",
              )}
            >
              <Settings className={cn(
                "h-[18px] w-[18px] shrink-0 transition-colors",
                pathname.startsWith("/settings") ? "text-[var(--cs-teal-strong)]" : "text-[var(--cs-text-gentle)]",
              )} />
              <span className="flex-1 text-left truncate">Settings</span>
            </Link>
          )}
        </div>
      </nav>

      {/* ── On-Duty Status Bar ───────────────────────────────────────────── */}
      <OnDutyBar collapsed={collapsed} />

      {/* ── Cara Status Badge (managers only) ────────────────────────────── */}
      {!collapsed && (
        <CaraStatusBadge
          userRole={currentRole ?? ""}
          userId={currentUser?.id ?? "current_user"}
        />
      )}

      {/* ── User / Role Switcher ─────────────────────────────────────────── */}
      <RoleSwitcher collapsed={collapsed} />
    </aside>
  );
}
