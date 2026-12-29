"use client";

import React, { useState, useMemo } from "react";
import { currentUserId } from "@/lib/auth/current-user";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PageShell } from "@/components/layout/page-shell";
import { CaraPracticePanel } from "@/components/cara-practice/cara-practice-panel";
import { WritingToChildPanel } from "@/components/writing-to-child/writing-to-child-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CaraPanel } from "@/components/cara/cara-panel";
import { CaraCompose } from "@/components/cara/cara-compose";
import { CaraUsageBadge } from "@/components/cara/cara-usage-badge";
import { CaraIncidentAnalytics } from "@/components/cara/cara-incident-analytics";
import { appRoleToCaraRole } from "@/lib/cara/cara-permissions";
import {
  AlertTriangle,
  Shield,
  ShieldAlert,
  Eye,
  Clock,
  CheckCircle2,
  FileText,
  Users,
  MapPin,
  Calendar,
  Plus,
  Search,
  Sparkles,
  X,
  Bell,
  ClipboardList,
  Loader2,
  ArrowUpRight,
  Brain,
  Link as LinkIcon,
  ArrowUpDown,
} from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/hooks/use-api";
import { careToast } from "@/lib/toast";
import { InlinePracticeReasoning } from "@/components/cara-reasoning/inline-practice-reasoning";
import { InlinePracticeModules } from "@/components/intelligence/practice-module-panels";
import { WritingAssistantInline } from "@/components/writing-assistant/writing-assistant-inline";
import { ChildAccountField } from "@/components/safeguarding/child-account-field";
import { InlineCaraHeartPanel } from "@/components/cara-heart/inline-cara-heart-panel";
import { InlineNeuroProfilePanel } from "@/components/neurodiversity/inline-neuro-profile-panel";
import type { CaraPracticeRecord, CaraPracticeRecordType, ImmediateRisk, RecordSeverity } from "@/lib/cara-heart/types";
import { useAuthContext } from "@/contexts/auth-context";

interface YPEnriched extends YoungPerson {
  age: number;
  key_worker: StaffMember | null;
  secondary_worker: StaffMember | null;
  open_incidents: number;
  active_tasks: number;
  missing_episodes_total: number;
  last_log_date: string | null;
  active_medications: number;
  risk_flags_count: number;
}

function useYoungPeople(status = "current") {
  return useQuery({
    queryKey: ["young-people", status],
    queryFn: () =>
      api.get<{ data: YPEnriched[]; meta: Record<string, number> }>(
        `/young-people?status=${status}`
      ),
  });
}
import { SmartUploadButton } from "@/components/documents/smart-upload-button";
import { PrintButton } from "@/components/common/print-button";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";
import { ExportButton, type ExportColumn } from "@/components/common/export-button";
import { PageGuidance } from "@/components/ui/page-guidance";
import { ApprovalBanner } from "@/components/ui/approval-banner";
import { EvidenceLink } from "@/components/ui/evidence-link";
import { getStaffName, getYPName, getYPById } from "@/lib/seed-data";
import { INCIDENT_TYPE_LABELS, INCIDENT_TYPES, INCIDENT_SEVERITIES } from "@/lib/constants";
import { cn, formatDate, formatDateAndTime, londonTimeStr, todayStr } from "@/lib/utils";
import type { Incident, YoungPerson, StaffMember } from "@/types";
import type { TrainingNeed } from "@/types/extended";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";

import { EmptyState } from "@/components/ui/empty-state";
type SingleResponse<T> = { data: T };

function useCreateTrainingNeed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<TrainingNeed>) =>
      api.post<SingleResponse<TrainingNeed>>("/learning/training-needs", data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["learning", "training-needs"] });
    },
  });
}

// ── Incidents query (inlined from use-incidents) ──────────────────────────────

function useIncidents(params?: { status?: string; child_id?: string; needs_oversight?: boolean }) {
  const query = new URLSearchParams();
  if (params?.status) query.set("status", params.status);
  if (params?.child_id) query.set("child_id", params.child_id);
  if (params?.needs_oversight) query.set("needs_oversight", "true");

  return useQuery({
    queryKey: ["incidents", params],
    queryFn: () => api.get<{ data: Incident[]; meta: Record<string, number> }>(`/incidents?${query}`),
  });
}

// ── Config ────────────────────────────────────────────────────────────────────

const SEV_CONFIG = {
  critical: {
    color: "text-red-700", bg: "bg-red-50", border: "border-l-red-600",
    badge: "bg-red-100 text-red-800", dot: "bg-red-500",
  },
  high: {
    color: "text-orange-700", bg: "bg-orange-50", border: "border-l-orange-500",
    badge: "bg-orange-100 text-orange-800", dot: "bg-orange-500",
  },
  medium: {
    color: "text-amber-700", bg: "bg-amber-50", border: "border-l-amber-400",
    badge: "bg-amber-100 text-amber-800", dot: "bg-amber-400",
  },
  low: {
    color: "text-[var(--cs-text-secondary)]", bg: "bg-slate-50", border: "border-l-slate-300",
    badge: "bg-slate-100 text-[var(--cs-text-secondary)]", dot: "bg-slate-400",
  },
} as const;

const STATUS_CONFIG = {
  open: { badge: "bg-red-100 text-red-700", label: "Open" },
  under_review: { badge: "bg-amber-100 text-amber-700", label: "Under Review" },
  closed: { badge: "bg-emerald-100 text-emerald-700", label: "Closed" },
} as const;

const TABS = [
  { id: "all", label: "All Incidents", icon: ClipboardList },
  { id: "oversight", label: "Oversight Queue", icon: Shield },
  { id: "log", label: "Log New Incident", icon: Plus },
] as const;
type TabId = typeof TABS[number]["id"];

const NOTIF_ROLES = [
  "Social Worker", "Independent Reviewing Officer", "Registered Manager",
  "Deputy Manager", "Police", "Local Authority", "MASH",
  "CAMHS", "GP", "Parent / Carer", "School",
];

// ── Helpers ───────────────────────────────────────────────────────────────────

function YPAvatar({ childId, size = "sm" }: { childId: string; size?: "sm" | "md" }) {
  const yp = getYPById(childId);
  const name = yp?.preferred_name || yp?.first_name || "?";
  const cls = size === "sm"
    ? "h-7 w-7 rounded-full bg-[var(--cs-cara-gold-bg)] text-[var(--cs-cara-gold)] text-xs font-bold flex items-center justify-center shrink-0"
    : "h-9 w-9 rounded-full bg-[var(--cs-cara-gold-bg)] text-[var(--cs-cara-gold)] text-sm font-bold flex items-center justify-center shrink-0";
  return <div className={cls}>{name[0]}</div>;
}

// ── Severity → priority map ───────────────────────────────────────────────────

const SEV_TO_PRIORITY: Record<string, "urgent" | "high" | "medium" | "low"> = {
  critical: "urgent",
  high: "high",
  medium: "medium",
  low: "low",
};

const TYPE_TO_NEED: Record<string, string> = {
  physical_altercation: "de_escalation",
  restraint: "de_escalation",
  self_harm: "mental_health_first_aid",
  missing_person: "safeguarding",
  medication_error: "medication_management",
  safeguarding_concern: "safeguarding",
  property_damage: "behaviour_management",
  accident: "first_aid",
  verbal_aggression: "de_escalation",
  substance_misuse: "substance_misuse_awareness",
};

// ── Incident Card ─────────────────────────────────────────────────────────────

function IncidentCard({
  inc,
  onOversightClick,
  onCardClick,
}: {
  inc: Incident;
  onOversightClick?: (inc: Incident) => void;
  onCardClick?: () => void;
}) {
  const [needCreated, setNeedCreated] = useState(false);
  const createNeed = useCreateTrainingNeed();

  const sev = SEV_CONFIG[inc.severity] ?? SEV_CONFIG.low;
  const stat = STATUS_CONFIG[inc.status] ?? STATUS_CONFIG.open;
  const needsOversight = inc.requires_oversight && !inc.oversight_by;

  const handleCreateNeed = (e: React.MouseEvent) => {
    e.stopPropagation();
    createNeed.mutate({
      title: `Post-incident learning: ${INCIDENT_TYPE_LABELS[inc.type] || inc.type}`,
      need_type: TYPE_TO_NEED[inc.type] ?? "safeguarding",
      priority: SEV_TO_PRIORITY[inc.severity] ?? "medium",
      identified_by: "incident",
      status: "identified",
      description: `Created from incident ${inc.reference}. ${inc.description.slice(0, 200)}`,
      linked_incident_id: inc.id,
    }, { onSuccess: () => setNeedCreated(true) });
  };

  return (
    <div
      className={cn(
        "rounded-2xl border bg-white border-l-4 p-5 transition-all hover:bg-[var(--cs-surface)]",
        onCardClick && "cursor-pointer",
        sev.border,
      )}
      onClick={onCardClick}
    >
      {/* Header row */}
      <div className="flex items-start gap-4">
        <div className={cn("rounded-xl p-2.5 shrink-0 mt-0.5", sev.bg)}>
          <AlertTriangle className={cn("h-4 w-4", sev.color)} />
        </div>

        <div className="flex-1 min-w-0">
          {/* Top line */}
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold text-[var(--cs-navy)]">{inc.reference}</span>
              <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold", stat.badge)}>
                {stat.label}
              </span>
              <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize", sev.badge)}>
                {inc.severity}
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-[var(--cs-text-secondary)]">
                {INCIDENT_TYPE_LABELS[inc.type] || inc.type}
              </span>
              {inc.cara_oversight_used && (
                <CaraUsageBadge
                  caraAssisted
                  sourceTable="incidents"
                  recordId={inc.id}
                  size="sm"
                />
              )}
            </div>
          </div>

          {/* YP + date */}
          <div className="mt-2 flex items-center gap-4 flex-wrap">
            <div className="flex items-center gap-1.5">
              <YPAvatar childId={inc.child_id} />
              <span className="text-xs font-semibold text-[var(--cs-cara-gold)]">{getYPName(inc.child_id)}</span>
            </div>
            <span className="text-[11px] text-[var(--cs-text-muted)] flex items-center gap-1">
              <Calendar className="h-3 w-3" />
              {formatDateAndTime(inc.date, inc.time)}
            </span>
            {inc.location && (
              <span className="text-[11px] text-[var(--cs-text-muted)] flex items-center gap-1">
                <MapPin className="h-3 w-3" />
                {inc.location}
              </span>
            )}
            <span className="text-[11px] text-[var(--cs-text-muted)] flex items-center gap-1">
              <Users className="h-3 w-3" />
              {getStaffName(inc.reported_by)}
            </span>
          </div>

          {/* Description */}
          <p className="text-xs text-[var(--cs-text-secondary)] mt-2.5 leading-relaxed line-clamp-2">{inc.description}</p>

          {/* Notifications */}
          {inc.notifications.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {inc.notifications.map((n, i) => (
                <span
                  key={i}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium",
                    n.acknowledged
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-slate-100 text-[var(--cs-text-secondary)]"
                  )}
                >
                  <Bell className="h-2.5 w-2.5" />
                  {n.role}
                  {n.acknowledged && <CheckCircle2 className="h-2.5 w-2.5" />}
                </span>
              ))}
            </div>
          )}

          {/* Status chips + oversight */}
          <div className="mt-3 flex items-center gap-2 flex-wrap">
            {needsOversight && (
              <button
                onClick={(e) => { e.stopPropagation(); onOversightClick?.(inc); }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 transition-colors"
              >
                <Shield className="h-3.5 w-3.5" />
                Add Oversight
              </button>
            )}
            {inc.status !== "closed" && (
              needCreated ? (
                <a
                  href="/learning/training-needs"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100 transition-colors"
                >
                  <LinkIcon className="h-3.5 w-3.5" />
                  Training need created
                </a>
              ) : (
                <button
                  onClick={handleCreateNeed}
                  disabled={createNeed.isPending}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--cs-cara-gold-bg)] border border-[var(--cs-cara-gold-soft)] px-2.5 py-1 text-xs font-medium text-[var(--cs-cara-gold)] hover:bg-[var(--cs-cara-gold-bg)] transition-colors disabled:opacity-50"
                >
                  {createNeed.isPending
                    ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    : <Brain className="h-3.5 w-3.5" />
                  }
                  Create Training Need
                </button>
              )
            )}
            {inc.oversight_by && (
              <ApprovalBanner
                status="approved"
                reviewedBy={getStaffName(inc.oversight_by)}
                reviewedAt={formatDate(inc.oversight_at)}
                className="w-full mt-1"
              />
            )}
            {inc.linked_task_ids.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-[10px] font-medium text-blue-700">
                <FileText className="h-3 w-3" />
                {inc.linked_task_ids.length} task{inc.linked_task_ids.length > 1 ? "s" : ""}
              </span>
            )}
            {inc.body_map_required && (
              <span className={cn(
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium",
                inc.body_map_completed
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-red-50 text-red-700"
              )}>
                Body map {inc.body_map_completed ? "done" : "required"}
              </span>
            )}
            {(inc as never as { care_event_id?: string }).care_event_id && (
              <Link
                href={`/care-events/${(inc as never as { care_event_id: string }).care_event_id}`}
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1 rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-1 text-[10px] font-medium text-indigo-700 hover:bg-indigo-100 transition-colors"
              >
                <ArrowUpRight className="h-3 w-3" />
                From Care Event
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const INCIDENT_EXPORT_COLS: ExportColumn<Incident>[] = [
  { header: "Reference", accessor: (i) => i.reference },
  { header: "Date", accessor: (i) => i.date },
  { header: "Time", accessor: (i) => i.time },
  { header: "Type", accessor: (i) => INCIDENT_TYPE_LABELS[i.type] ?? i.type },
  { header: "Severity", accessor: (i) => i.severity },
  { header: "Young Person", accessor: (i) => getYPName(i.child_id) },
  { header: "Description", accessor: (i) => i.description },
  { header: "Immediate Action", accessor: (i) => i.immediate_action },
  { header: "Reported By", accessor: (i) => getStaffName(i.reported_by) },
  { header: "Location", accessor: (i) => i.location },
  { header: "Status", accessor: (i) => i.status },
  { header: "Oversight By", accessor: (i) => i.oversight_by ? getStaffName(i.oversight_by) : "" },
  { header: "Outcome", accessor: (i) => i.outcome },
];

// ── Tab 1: All Incidents ──────────────────────────────────────────────────────

function AllIncidentsTab({ onLogNew }: { onLogNew: () => void }) {
  const { currentUser } = useAuthContext();
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [filterSeverity, setFilterSeverity] = useState<string>("all");
  const [filterType, setFilterType] = useState<string>("all");
  const [filterChild, setFilterChild] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"severity" | "date" | "reference">("severity");
  const [oversightTarget, setOversightTarget] = useState<Incident | null>(null);
  const [oversightNote, setOversightNote] = useState("");
  const router = useRouter();

  // Inlined useIncidents
  const query = useQuery({
    queryKey: ["incidents", { status: undefined, child_id: undefined, needs_oversight: undefined }],
    queryFn: () => api.get<{ data: Incident[]; meta: Record<string, number> }>(`/incidents?`),
  });

  // Inlined useAddOversight
  const qc = useQueryClient();
  const addOversight = useMutation({
    mutationFn: ({ id, note, by, cara_assisted }: { id: string; note: string; by: string; cara_assisted?: boolean }) =>
      api.post(`/incidents/${id}/oversight`, { oversight_note: note, oversight_by: by, cara_assisted }),
    onSuccess: () => {
      careToast.oversightAdded();
      qc.invalidateQueries({ queryKey: ["incidents"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["health-check"] });
    },
    onError: (err) => careToast.actionFailed("Add oversight", err),
  });

  const ypQuery = useYoungPeople();
  const allYP = ypQuery.data?.data ?? [];

  const incidents: Incident[] = useMemo(() => query.data?.data ?? [], [query.data]);

  const stats = useMemo(() => ({
    total: incidents.length,
    open: incidents.filter((i) => i.status === "open").length,
    awaitingOversight: incidents.filter((i) => i.requires_oversight && !i.oversight_by).length,
    critical: incidents.filter((i) => i.severity === "critical" && i.status === "open").length,
  }), [incidents]);

  const filtered = useMemo(() => {
    let list = [...incidents];
    if (search) {
      const q = search.toLowerCase();
      list = list.filter((i) =>
        i.description.toLowerCase().includes(q) ||
        i.reference.toLowerCase().includes(q) ||
        getYPName(i.child_id).toLowerCase().includes(q)
      );
    }
    if (filterStatus !== "all") list = list.filter((i) => i.status === filterStatus);
    if (filterSeverity !== "all") list = list.filter((i) => i.severity === filterSeverity);
    if (filterType !== "all") list = list.filter((i) => i.type === filterType);
    if (filterChild !== "all") list = list.filter((i) => i.child_id === filterChild);
    return list.sort((a, b) => {
      switch (sortBy) {
        case "date": return (b.date ?? "").localeCompare(a.date ?? "");
        case "reference": return a.reference.localeCompare(b.reference);
        default: {
          const sevW: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
          const statusW = (s: string) => s === "open" ? 0 : s === "under_review" ? 1 : 2;
          return (statusW(a.status) * 10 + (sevW[a.severity] ?? 2)) -
                 (statusW(b.status) * 10 + (sevW[b.severity] ?? 2));
        }
      }
    });
  }, [incidents, search, filterStatus, filterSeverity, filterType, filterChild, sortBy]);

  function handleSubmitOversight() {
    if (!oversightTarget || !oversightNote.trim()) return;
    addOversight.mutate(
      { id: oversightTarget.id, note: oversightNote, by: currentUser?.id ?? currentUserId() },
      { onSuccess: () => { setOversightTarget(null); setOversightNote(""); } }
    );
  }

  if (query.isPending) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--cs-text-muted)]" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Critical alert */}
      {stats.critical > 0 && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
          <div>
            <div className="text-sm font-semibold text-red-800">
              {stats.critical} critical incident{stats.critical > 1 ? "s" : ""} — immediate manager oversight required
            </div>
            <div className="text-xs text-red-600 mt-0.5">
              Review and record oversight before end of shift. Ensure all statutory notifications have been made.
            </div>
          </div>
        </div>
      )}

      {/* Stats bar */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: "Total", value: stats.total, color: "text-[var(--cs-navy)]" },
          { label: "Open", value: stats.open, color: "text-red-600" },
          { label: "Needs Oversight", value: stats.awaitingOversight, color: "text-amber-600" },
          { label: "Critical Open", value: stats.critical, color: "text-red-700" },
        ].map((s) => (
          <div key={s.label} className="rounded-2xl border bg-white p-4 text-center">
            <div className={cn("text-2xl font-bold", s.color)}>{s.value}</div>
            <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">{s.label}</div>
          </div>
        ))}
      </div>

      {/* Filter bar */}
      <div className="rounded-2xl border bg-white p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--cs-text-muted)]" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search reference, description, young person…"
            className="pl-9 h-8 text-xs"
          />
        </div>

        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="h-8 rounded-lg border border-[var(--cs-border)] bg-white px-2.5 text-xs text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
        >
          <option value="all">All statuses</option>
          <option value="open">Open</option>
          <option value="under_review">Under Review</option>
          <option value="closed">Closed</option>
        </select>

        <select
          value={filterSeverity}
          onChange={(e) => setFilterSeverity(e.target.value)}
          className="h-8 rounded-lg border border-[var(--cs-border)] bg-white px-2.5 text-xs text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
        >
          <option value="all">All severities</option>
          {INCIDENT_SEVERITIES.map((s) => (
            <option key={s} value={s} className="capitalize">{s.charAt(0).toUpperCase() + s.slice(1)}</option>
          ))}
        </select>

        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="h-8 rounded-lg border border-[var(--cs-border)] bg-white px-2.5 text-xs text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
        >
          <option value="all">All types</option>
          {INCIDENT_TYPES.map((t) => <option key={t} value={t}>{INCIDENT_TYPE_LABELS[t]}</option>)}
        </select>

        <select
          value={filterChild}
          onChange={(e) => setFilterChild(e.target.value)}
          className="h-8 rounded-lg border border-[var(--cs-border)] bg-white px-2.5 text-xs text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
        >
          <option value="all">All young people</option>
          {allYP.map((yp) => (
            <option key={yp.id} value={yp.id}>{yp.preferred_name || yp.first_name}</option>
          ))}
        </select>

        <div className="flex items-center gap-1">
          <ArrowUpDown className="h-3.5 w-3.5 text-[var(--cs-text-muted)]" />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as "severity" | "date" | "reference")}
            className="h-8 rounded-lg border border-[var(--cs-border)] bg-white px-2.5 text-xs text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
          >
            <option value="severity">Priority</option>
            <option value="date">Date</option>
            <option value="reference">Reference</option>
          </select>
        </div>

        {(filterStatus !== "all" || filterSeverity !== "all" || filterType !== "all" || filterChild !== "all" || search) && (
          <button
            onClick={() => { setFilterStatus("all"); setFilterSeverity("all"); setFilterType("all"); setFilterChild("all"); setSearch(""); }}
            className="text-xs text-[var(--cs-text-muted)] hover:text-[var(--cs-text-secondary)] flex items-center gap-1"
          >
            <X className="h-3.5 w-3.5" /> Clear
          </button>
        )}
      </div>

      {/* Export */}
      <div className="flex items-center gap-2">
        <ExportButton<Incident>
          filename="incidents-export"
          data={filtered}
          columns={INCIDENT_EXPORT_COLS}
          label="Export CSV"
        />
        <span className="text-xs text-[var(--cs-text-muted)]">
          {filtered.length} incident{filtered.length !== 1 ? "s" : ""}
        </span>
      </div>

      {/* Results */}
      <div className="text-xs text-[var(--cs-text-muted)] font-medium">
        {filtered.length} incident{filtered.length !== 1 ? "s" : ""} shown
      </div>

      <div className="space-y-3">
        {incidents.length === 0 ? (
          <EmptyState
            icon={ShieldAlert}
            title="No incidents recorded"
            description="When something happens, log it here — incidents feed management oversight, post-incident debriefs and each child's chronology."
            actions={[{ label: "Log New Incident", icon: Plus, onClick: onLogNew }]}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            compact
            icon={CheckCircle2}
            title="No incidents match your filters"
            description="Try adjusting your filters to see more records."
          />
        ) : (
          filtered.map((inc) => (
            <IncidentCard
              key={inc.id}
              inc={inc}
              onOversightClick={setOversightTarget}
              onCardClick={() => router.push(`/incidents/${inc.id}`)}
            />
          ))
        )}
      </div>

      {/* Oversight drawer */}
      {oversightTarget && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-sm"
          onClick={() => setOversightTarget(null)}
        >
          <div
            className="w-full max-w-lg bg-white shadow-[var(--cs-shadow-elevated)] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 bg-white border-b px-6 py-4 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-amber-600" />
                  <span className="text-sm font-bold text-[var(--cs-navy)]">Add Management Oversight</span>
                </div>
                <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">{oversightTarget.reference}</div>
              </div>
              <button onClick={() => setOversightTarget(null)} className="text-[var(--cs-text-muted)] hover:text-[var(--cs-text-secondary)]">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {/* Incident summary */}
              <div className={cn("rounded-2xl border-l-4 p-4", SEV_CONFIG[oversightTarget.severity]?.border, "border border-[var(--cs-border)]")}>
                <div className="flex items-center gap-2 mb-2">
                  <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize", SEV_CONFIG[oversightTarget.severity]?.badge)}>
                    {oversightTarget.severity}
                  </span>
                  <span className="text-xs font-medium text-[var(--cs-text-secondary)]">{INCIDENT_TYPE_LABELS[oversightTarget.type]}</span>
                  <span className="text-xs text-[var(--cs-text-muted)]">— {getYPName(oversightTarget.child_id)}</span>
                </div>
                <p className="text-xs text-[var(--cs-text-secondary)] leading-relaxed">{oversightTarget.description}</p>
                {oversightTarget.immediate_action && (
                  <div className="mt-3 rounded-xl bg-slate-50 p-3">
                    <div className="text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wider mb-1">Immediate Action</div>
                    <p className="text-xs text-[var(--cs-text-secondary)]">{oversightTarget.immediate_action}</p>
                  </div>
                )}
              </div>

              {/* Cara write help */}
              <CaraPanel
                mode="oversee"
                pageContext="Incidents — oversight queue, management review, safeguarding triage, Regulation 40 notifications, behaviour and physical intervention monitoring"
                recordType="incident_oversight"
                sourceContent={`${oversightTarget.description}\n\nImmediate action: ${oversightTarget.immediate_action}`}
                onInsert={(text) => setOversightNote(text)}
                className="text-sm"
              />

              {/* Oversight textarea */}
              <div>
                <label className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-2">
                  Oversight note <span className="text-red-500">*</span>
                </label>
                <textarea
                  value={oversightNote}
                  onChange={(e) => setOversightNote(e.target.value)}
                  rows={5}
                  placeholder="Record your management oversight — what you have considered, any actions agreed, lessons identified…"
                  className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3.5 py-3 text-xs text-[var(--cs-text-secondary)] resize-none focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)] placeholder:text-[var(--cs-text-muted)] leading-relaxed"
                />
              </div>

              <div className="flex items-center gap-3">
                <Button
                  onClick={handleSubmitOversight}
                  disabled={!oversightNote.trim() || addOversight.isPending}
                  className="bg-amber-600 hover:bg-amber-700 flex-1"
                >
                  {addOversight.isPending ? (
                    <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving…</>
                  ) : (
                    <><Shield className="h-3.5 w-3.5" /> Record Oversight</>
                  )}
                </Button>
                <Button variant="outline" onClick={() => setOversightTarget(null)}>Cancel</Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Tab 2: Oversight Queue ────────────────────────────────────────────────────

function OversightQueueTab() {
  const { currentUser } = useAuthContext();

  // Inlined useIncidents with params
  const queryParams = { needs_oversight: true };
  const queryStr = new URLSearchParams();
  if (queryParams?.needs_oversight) queryStr.set("needs_oversight", "true");
  const query = useQuery({
    queryKey: ["incidents", queryParams],
    queryFn: () => api.get<{ data: Incident[]; meta: Record<string, number> }>(`/incidents?${queryStr}`),
  });

  // Inlined useAddOversight (reuse from above context)
  const qc = useQueryClient();
  const addOversight = useMutation({
    mutationFn: ({ id, note, by, cara_assisted }: { id: string; note: string; by: string; cara_assisted?: boolean }) =>
      api.post(`/incidents/${id}/oversight`, { oversight_note: note, oversight_by: by, cara_assisted }),
    onSuccess: () => {
      careToast.oversightAdded();
      qc.invalidateQueries({ queryKey: ["incidents"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["health-check"] });
    },
    onError: (err) => careToast.actionFailed("Add oversight", err),
  });

  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [submittedIds, setSubmittedIds] = useState<Set<string>>(new Set());
  const [caraPanelId, setCaraPanelId] = useState<string | null>(null);

  const queue: Incident[] = (query.data?.data ?? [])
    .filter((i) => i.requires_oversight && !i.oversight_by)
    .sort((a, b) => {
      const w = { critical: 0, high: 1, medium: 2, low: 3 };
      return (w[a.severity] ?? 2) - (w[b.severity] ?? 2);
    });

  if (query.isPending) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--cs-text-muted)]" />
      </div>
    );
  }

  if (queue.length === 0) {
    return (
      <div className="rounded-2xl border bg-white p-16 text-center">
        <div className="h-14 w-14 rounded-full bg-emerald-100 flex items-center justify-center mx-auto mb-4">
          <CheckCircle2 className="h-7 w-7 text-emerald-600" />
        </div>
        <div className="text-base font-bold text-[var(--cs-navy)]">All incidents have manager oversight</div>
        <div className="text-sm text-[var(--cs-text-muted)] mt-1">
          Every incident requiring oversight has been reviewed. Well done.
        </div>
      </div>
    );
  }

  function handleSubmit(inc: Incident) {
    const note = notesById[inc.id] ?? "";
    if (!note.trim()) return;
    addOversight.mutate(
      { id: inc.id, note, by: currentUser?.id ?? currentUserId() },
      {
        onSuccess: () => {
          setSubmittedIds((prev) => new Set([...prev, inc.id]));
        },
      }
    );
  }

  return (
    <div className="space-y-4">
      {/* Queue banner */}
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3">
        <Eye className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <div className="text-sm font-semibold text-amber-800">
            {queue.length} incident{queue.length !== 1 ? "s" : ""} awaiting management oversight
          </div>
          <div className="text-xs text-amber-700 mt-0.5">
            Oversight must be recorded by the Registered Manager. Cara can help you draft your comments.
          </div>
        </div>
      </div>

      {queue.map((inc) => {
        const sev = SEV_CONFIG[inc.severity] ?? SEV_CONFIG.low;
        const submitted = submittedIds.has(inc.id);
        const note = notesById[inc.id] ?? "";

        if (submitted) {
          return (
            <div key={inc.id} className="space-y-0">
              <ApprovalBanner
                status="approved"
                reviewedBy={currentUser?.full_name ?? "Manager"}
                reviewedAt="Just now"
                comment={`${inc.reference} — Oversight recorded. This incident will clear from the queue on refresh.`}
              />
            </div>
          );
        }

        return (
          <div key={inc.id} className={cn("rounded-2xl border bg-white border-l-4 overflow-hidden", sev.border)}>
            {/* Card header */}
            <div className="p-5 border-b border-[var(--cs-border-subtle)]">
              <div className="flex items-start gap-3">
                <div className={cn("rounded-xl p-2.5 shrink-0", sev.bg)}>
                  <AlertTriangle className={cn("h-4 w-4", sev.color)} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-[var(--cs-navy)]">{inc.reference}</span>
                    <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize", sev.badge)}>
                      {inc.severity}
                    </span>
                    <span className="text-xs font-medium text-[var(--cs-text-secondary)]">{INCIDENT_TYPE_LABELS[inc.type]}</span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-3">
                    <div className="flex items-center gap-1.5">
                      <YPAvatar childId={inc.child_id} />
                      <span className="text-xs font-semibold text-[var(--cs-cara-gold)]">{getYPName(inc.child_id)}</span>
                    </div>
                    <span className="text-[11px] text-[var(--cs-text-muted)]">{formatDateAndTime(inc.date, inc.time)}</span>
                    {inc.location && <span className="text-[11px] text-[var(--cs-text-muted)]">{inc.location}</span>}
                  </div>
                </div>
              </div>
            </div>

            {/* Incident body */}
            <div className="p-5 space-y-4">
              <div>
                <div className="text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wider mb-1.5">Description</div>
                <p className="text-sm text-[var(--cs-text-secondary)] leading-relaxed">{inc.description}</p>
              </div>

              {inc.immediate_action && (
                <div>
                  <div className="text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wider mb-1.5">Immediate Action Taken</div>
                  <p className="text-sm text-[var(--cs-text-secondary)] leading-relaxed">{inc.immediate_action}</p>
                </div>
              )}

              {inc.child_account && (
                <div>
                  <div className="text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wider mb-1.5">Child&apos;s Account (their words)</div>
                  <p className="text-sm text-[var(--cs-text-secondary)] leading-relaxed">{inc.child_account}</p>
                </div>
              )}

              {/* Notifications */}
              {inc.notifications.length > 0 && (
                <div>
                  <div className="text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wider mb-2">Notifications Made</div>
                  <div className="space-y-1.5">
                    {inc.notifications.map((n, i) => (
                      <div key={i} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                        <span className="text-xs text-[var(--cs-text-secondary)]">
                          <span className="font-medium">{n.role}:</span> {n.name} — {n.method}
                        </span>
                        {n.acknowledged
                          ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                          : <Clock className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                        }
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Linked evidence */}
              {(inc.body_map_required || inc.linked_task_ids.length > 0) && (
                <div>
                  <div className="text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wider mb-2">Linked Evidence</div>
                  <div className="space-y-1.5">
                    {inc.body_map_required && (
                      <EvidenceLink
                        type="document"
                        title={`Body map ${inc.body_map_completed ? "(completed)" : "(required)"}`}
                        href="/body-map"
                        date={inc.date}
                        author={getStaffName(inc.reported_by)}
                      />
                    )}
                    {inc.linked_task_ids.map((taskId, i) => (
                      <EvidenceLink
                        key={taskId}
                        type="log_entry"
                        title={`Follow-up task ${i + 1} of ${inc.linked_task_ids.length}`}
                        href={`/tasks/${taskId}`}
                        date={inc.date}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Cara panel */}
              <div>
                <button
                  onClick={() => setCaraPanelId(caraPanelId === inc.id ? null : inc.id)}
                  className="flex items-center gap-2 rounded-xl border border-[var(--cs-cara-gold-soft)] bg-[var(--cs-cara-gold-bg)] px-3 py-2 text-xs font-semibold text-[var(--cs-cara-gold)] hover:bg-[var(--cs-cara-gold-bg)] transition-colors"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {caraPanelId === inc.id ? "Close Cara" : "Ask Cara to help draft oversight"}
                </button>

                {caraPanelId === inc.id && (
                  <div className="mt-3">
                    <CaraPanel
                      mode="oversee"
                      pageContext="Incidents — oversight queue, management review, safeguarding triage, Regulation 40 notifications, behaviour and physical intervention monitoring"
                      recordType="incident_oversight"
                      sourceContent={`Description: ${inc.description}\n\nImmediate action: ${inc.immediate_action}\n\nSeverity: ${inc.severity}\nType: ${INCIDENT_TYPE_LABELS[inc.type]}\nYoung person: ${getYPName(inc.child_id)}`}
                      onInsert={(text) => setNotesById((prev) => ({ ...prev, [inc.id]: text }))}
                    />
                  </div>
                )}
              </div>

              {/* Oversight form */}
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-amber-600" />
                  <span className="text-sm font-semibold text-amber-800">Record Management Oversight</span>
                </div>
                <textarea
                  value={note}
                  onChange={(e) => setNotesById((prev) => ({ ...prev, [inc.id]: e.target.value }))}
                  rows={4}
                  placeholder="Record your oversight — considerations, actions agreed, lessons identified, follow-up required…"
                  className="w-full rounded-xl border border-[var(--cs-warning-soft)] bg-white px-3.5 py-3 text-xs text-[var(--cs-text-secondary)] resize-none focus:outline-none focus:ring-2 focus:ring-[var(--cs-warning-soft)] placeholder:text-[var(--cs-text-muted)] leading-relaxed"
                />
                <Button
                  onClick={() => handleSubmit(inc)}
                  disabled={!note.trim() || addOversight.isPending}
                  className="bg-amber-600 hover:bg-amber-700"
                  size="sm"
                >
                  {addOversight.isPending ? (
                    <><Loader2 className="h-3.5 w-3.5 animate-spin" />Saving…</>
                  ) : (
                    <><Shield className="h-3.5 w-3.5" />Record Oversight</>
                  )}
                </Button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Tab 3: Log New Incident ───────────────────────────────────────────────────

// Maps incident form values → CaraPracticeRecord fields for Cara Heart analysis
const INCIDENT_TYPE_TO_RECORD_TYPE: Record<string, CaraPracticeRecordType> = {
  missing_from_care: "missing_episode",
  physical_intervention: "physical_intervention",
  police_involvement: "police_contact",
  behaviour_incident: "behaviour_record",
};
const SEV_NUM: Record<string, RecordSeverity> = { low: 1, medium: 3, high: 4, critical: 5 };
const RISK_FROM_SEV: Record<string, ImmediateRisk> = { low: "low", medium: "medium", high: "high", critical: "critical" };

/** Made fresh for each incident: worked out once, the date and time would be
 *  whenever the page was first opened. */
const emptyForm = () => ({
  child_id: "",
  type: "",
  severity: "medium" as string,
  date: todayStr(),
  time: londonTimeStr(),
  location: "",
  description: "",
  immediate_action: "",
  child_account: "",
  notifications: [] as Array<{ role: string; name: string; method: string }>,
  body_map_required: false,
});

interface IncidentSaved { data: Incident; linked_updates: string[]; not_updated: string[] }

function LogIncidentTab() {
  const { currentUser, currentRole } = useAuthContext();
  const [form, setForm] = useState(emptyForm);
  const [notifRole, setNotifRole] = useState("");
  const [notifName, setNotifName] = useState("");
  const [notifMethod, setNotifMethod] = useState("Phone");
  const [saved, setSaved] = useState<IncidentSaved | null>(null);
  const [caraOpen, setCaraOpen] = useState(false);

  // Inlined useCreateIncident
  const qcLog = useQueryClient();
  const createIncident = useMutation({
    mutationFn: (data: Partial<Incident>) => api.post<IncidentSaved>("/incidents", data),
    onSuccess: (res) => {
      careToast.incidentLogged(res.data.reference);
      qcLog.invalidateQueries({ queryKey: ["incidents"] });
      qcLog.invalidateQueries({ queryKey: ["dashboard"] });
      qcLog.invalidateQueries({ queryKey: ["health-check"] });
    },
    onError: (err) => careToast.actionFailed("Log incident", err),
  });

  const logYpQuery = useYoungPeople();
  const logAllYP = logYpQuery.data?.data ?? [];

  function addNotif() {
    if (!notifRole) return;
    setForm((prev) => ({
      ...prev,
      notifications: [
        ...prev.notifications,
        { role: notifRole, name: notifName, method: notifMethod },
      ],
    }));
    setNotifRole(""); setNotifName(""); setNotifMethod("Phone");
  }

  function removeNotif(i: number) {
    setForm((prev) => ({
      ...prev,
      notifications: prev.notifications.filter((_, idx) => idx !== i),
    }));
  }

  function handleSubmit() {
    if (!form.child_id || !form.type || !form.description || !form.immediate_action) return;

    // child_account is sent ONLY when the child actually gave an account. An
    // empty value is omitted (the column is nullable — null means "not asked /
    // no account given", never a "" stand-in). Omitting it also keeps a normal
    // incident independent of the child_account column: a create without a
    // child account never references the column, so it cannot fail on a missing
    // or not-yet-cached column — only an incident that records a child account
    // needs it present.
    const { child_account, ...rest } = form;
    const childAccount = child_account.trim();

    createIncident.mutate(
      {
        ...rest,
        ...(childAccount ? { child_account: childAccount } : {}),
        type: form.type as Incident["type"],
        severity: form.severity as Incident["severity"],
        reported_by: currentUser?.id ?? "",
        witnesses: [],
        notifications: form.notifications.map((n) => ({
          ...n,
          notified_at: new Date().toISOString(),
          acknowledged: false,
        })),
        body_map_completed: false,
        requires_oversight: ["critical", "high"].includes(form.severity),
        status: "open",
        linked_task_ids: [],
        linked_document_ids: [],
      } as Partial<Incident>,
      {
        onSuccess: (res) => {
          setSaved(res);
          setForm(emptyForm());
        },
      }
    );
  }

  const isValid = form.child_id && form.type && form.description.length > 10 && form.immediate_action.length > 5;

  const heartRecord = React.useMemo<CaraPracticeRecord | null>(() => {
    if (!form.child_id || !form.type || form.description.length < 30) return null;
    return {
      id: "draft",
      childId: form.child_id,
      type: INCIDENT_TYPE_TO_RECORD_TYPE[form.type] ?? "incident",
      dateTime: `${form.date}T${form.time}:00`,
      severity: SEV_NUM[form.severity] ?? 3,
      description: form.description,
      staffResponse: form.immediate_action || undefined,
      immediateRisk: RISK_FROM_SEV[form.severity] ?? "medium",
      missingFromCare: form.type === "missing_from_care",
      restraintUsed: form.type === "physical_intervention",
      policeCalled:
        form.type === "police_involvement" ||
        form.notifications.some((n) => n.role?.toLowerCase().includes("police")),
      selfHarmConcern: form.type === "self_harm",
      exploitationConcern: form.type === "exploitation_concern",
    };
  }, [form.child_id, form.type, form.description, form.immediate_action, form.severity, form.date, form.time, form.notifications]);

  if (saved) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-8 text-center space-y-4">
        <div className="h-14 w-14 rounded-full bg-emerald-100 flex items-center justify-center mx-auto">
          <CheckCircle2 className="h-7 w-7 text-emerald-600" />
        </div>
        <div>
          <div className="text-base font-bold text-emerald-800">{saved.data.reference} — Incident logged</div>
          <div className="text-sm text-emerald-700 mt-1">
            {saved.data.requires_oversight
              ? "The incident is saved and is now in the oversight queue."
              : "The incident is saved."}
          </div>
        </div>
        {saved.not_updated.length > 0 && (
          <div role="alert" className="rounded-xl bg-amber-50 border border-amber-300 p-4 text-left">
            <div className="text-xs font-semibold text-amber-900 mb-2">
              Cara couldn&apos;t do these, so they still need doing by hand:
            </div>
            <ul className="space-y-1">
              {saved.not_updated.map((item) => (
                <li key={item} className="text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0 mt-0.5" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        )}
        {saved.linked_updates.length > 0 && (
          <div className="rounded-xl bg-white border border-emerald-200 p-4 text-left">
            <div className="text-xs font-semibold text-[var(--cs-text-secondary)] mb-2">Cara also did this:</div>
            <ul className="space-y-1">
              {saved.linked_updates.map((l, i) => (
                <li key={i} className="text-xs text-[var(--cs-text-secondary)] flex items-center gap-2">
                  <CheckCircle2 className="h-3 w-3 text-emerald-500 shrink-0" />
                  {l}
                </li>
              ))}
            </ul>
          </div>
        )}
        <Button
          onClick={() => setSaved(null)}
          className="bg-emerald-600 hover:bg-emerald-700"
        >
          Log Another Incident
        </Button>
      </div>
    );
  }

  return (
    <div className="max-w-2xl space-y-5">
      {/* Child + type + severity */}
      <div className="rounded-2xl border bg-white p-5 space-y-4">
        <div className="text-sm font-bold text-[var(--cs-navy)]">Incident Details</div>

        <div>
          <label className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1.5">
            Young Person <span className="text-red-500">*</span>
          </label>
          <select
            value={form.child_id}
            onChange={(e) => setForm((p) => ({ ...p, child_id: e.target.value }))}
            className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3 py-2.5 text-sm text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
          >
            <option value="">Select young person…</option>
            {logAllYP.map((yp) => (
              <option key={yp.id} value={yp.id}>
                {yp.preferred_name || yp.first_name} {yp.last_name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1.5">
              Incident Type <span className="text-red-500">*</span>
            </label>
            <select
              value={form.type}
              onChange={(e) => setForm((p) => ({ ...p, type: e.target.value }))}
              className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3 py-2.5 text-sm text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
            >
              <option value="">Select type…</option>
              {INCIDENT_TYPES.map((t) => <option key={t} value={t}>{INCIDENT_TYPE_LABELS[t]}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="d263-severity" className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1.5">Severity</label>
            <select id="d263-severity"
              value={form.severity}
              onChange={(e) => setForm((p) => ({ ...p, severity: e.target.value }))}
              className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3 py-2.5 text-sm text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <label htmlFor="d263-date" className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1.5">Date</label>
            <Input id="d263-date"
              type="date" max={todayStr()}
              value={form.date}
              onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
              className="text-sm"
            />
          </div>
          <div>
            <label htmlFor="d263-time" className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1.5">Time</label>
            <Input id="d263-time"
              type="time"
              value={form.time}
              onChange={(e) => setForm((p) => ({ ...p, time: e.target.value }))}
              className="text-sm"
            />
          </div>
          <div>
            <label htmlFor="d263-location" className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1.5">Location</label>
            <Input id="d263-location"
              value={form.location}
              onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))}
              placeholder="e.g. Bedroom, Community"
              className="text-sm"
            />
          </div>
        </div>
      </div>

      {/* Practice reasoning for the selected child — the engine heart at the point of recording */}
      {form.child_id && <InlinePracticeReasoning childId={form.child_id} childName={getYPName(form.child_id)} />}
      {form.child_id && <InlineNeuroProfilePanel childId={form.child_id} context="incident" />}
      {form.child_id && <InlinePracticeModules childId={form.child_id} modules={["reflection", "safe"]} />}

      {/* Description */}
      <div className="rounded-2xl border bg-white p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-bold text-[var(--cs-navy)]">Description & Actions</div>
          <button
            onClick={() => setCaraOpen(!caraOpen)}
            className="flex items-center gap-1.5 rounded-xl border border-[var(--cs-cara-gold-soft)] bg-[var(--cs-cara-gold-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--cs-cara-gold)] hover:bg-[var(--cs-cara-gold-bg)] transition-colors"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Cara Write
          </button>
        </div>

        {caraOpen && (
          <CaraPanel
            mode="write"
            pageContext="Log New Incident — describe what happened, who was involved, immediate actions taken, injuries, witnesses, safeguarding indicators, Regulation 40 triggers"
            recordType="incident"
            sourceContent={form.type ? `Incident type: ${INCIDENT_TYPE_LABELS[form.type as keyof typeof INCIDENT_TYPE_LABELS] || form.type}, severity: ${form.severity}, child: ${getYPName(form.child_id)}` : undefined}
            onInsert={(text) => setForm((p) => ({ ...p, description: text }))}
          />
        )}

        <CaraCompose
          value={form.description}
          onChange={(text) => setForm((p) => ({ ...p, description: text }))}
          actorUserId={currentUser?.id ?? currentUserId()}
          actorRole={appRoleToCaraRole(currentRole)}
          homeId={currentUser?.home_id ?? ""}
          childId={form.child_id || undefined}
          sourceModule="incident"
          sourceField="description"
          defaultCommand="draft_incident_record"
          commands={[
            { id: "draft_incident_record", label: "Draft incident record", permission: "cara.generate_drafts" },
            { id: "check_incident_chronology", label: "Check chronology", permission: "cara.analyse_risk" },
            { id: "incident_risk_analysis", label: "Risk analysis", permission: "cara.analyse_risk" },
            { id: "identify_missing_incident_information", label: "Missing information", permission: "cara.analyse_risk" },
            { id: "improve_writing", label: "Improve writing", permission: "cara.rewrite" },
          ]}
          label="Description *"
          placeholder="Describe what happened, what was observed, who was involved, any relevant context."
          rows={5}
        />
        <WritingAssistantInline
          value={form.description}
          onApplyText={(text) => setForm((p) => ({ ...p, description: text }))}
          recordType="incident"
          fieldName="description"
          childId={form.child_id || undefined}
          mode="standard"
        />

        <CaraCompose
          value={form.immediate_action}
          onChange={(text) => setForm((p) => ({ ...p, immediate_action: text }))}
          actorUserId={currentUser?.id ?? currentUserId()}
          actorRole={appRoleToCaraRole(currentRole)}
          homeId={currentUser?.home_id ?? ""}
          childId={form.child_id || undefined}
          sourceModule="incident"
          sourceField="immediate_action"
          defaultCommand="improve_writing"
          commands={[
            { id: "improve_writing", label: "Improve writing", permission: "cara.rewrite" },
            { id: "professionalise_record", label: "Professionalise", permission: "cara.rewrite" },
            { id: "extract_actions", label: "Extract follow-up actions", permission: "cara.summarise" },
          ]}
          label="Immediate Action Taken *"
          placeholder="What steps were taken immediately, who was informed, what support was provided."
          rows={3}
        />
        <WritingAssistantInline
          value={form.immediate_action}
          onApplyText={(text) => setForm((p) => ({ ...p, immediate_action: text }))}
          recordType="incident"
          fieldName="immediate_action"
          childId={form.child_id || undefined}
          mode="standard"
        />

        <ChildAccountField
          id="inc-child-account"
          label="Child's account — what they say happened (their words)"
          placeholder="Record the child's own account, in their words. Leave blank if they were not asked or gave none — never fill in on their behalf."
          rows={3}
          value={form.child_account}
          onChange={(v) => setForm((p) => ({ ...p, child_account: v }))}
        />
      </div>

      {/* Cara Heart — live practice intelligence as the record is written */}
      <InlineCaraHeartPanel record={heartRecord} />

      {/* Notifications */}
      <div className="rounded-2xl border bg-white p-5 space-y-4">
        <div className="text-sm font-bold text-[var(--cs-navy)]">Notifications</div>
        <div className="text-xs text-[var(--cs-text-muted)]">Record who has been informed of this incident.</div>

        <div className="flex items-end gap-2 flex-wrap">
          <div className="flex-1 min-w-[140px]">
            <label htmlFor="d263-role" className="text-xs font-medium text-[var(--cs-text-secondary)] block mb-1">Role</label>
            <select id="d263-role"
              value={notifRole}
              onChange={(e) => setNotifRole(e.target.value)}
              className="w-full h-9 rounded-lg border border-[var(--cs-border)] bg-slate-50 px-2.5 text-xs text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
            >
              <option value="">Select role…</option>
              {NOTIF_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <div className="flex-1 min-w-[140px]">
            <label htmlFor="d263-name-optional" className="text-xs font-medium text-[var(--cs-text-secondary)] block mb-1">Name (optional)</label>
            <Input id="d263-name-optional"
              value={notifName}
              onChange={(e) => setNotifName(e.target.value)}
              placeholder="Contact name"
              className="h-9 text-xs"
            />
          </div>
          <div className="w-28">
            <label htmlFor="d263-method" className="text-xs font-medium text-[var(--cs-text-secondary)] block mb-1">Method</label>
            <select id="d263-method"
              value={notifMethod}
              onChange={(e) => setNotifMethod(e.target.value)}
              className="w-full h-9 rounded-lg border border-[var(--cs-border)] bg-slate-50 px-2.5 text-xs text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
            >
              <option>Phone</option>
              <option>Email</option>
              <option>In person</option>
              <option>Text</option>
            </select>
          </div>
          <Button size="sm" variant="outline" onClick={addNotif} disabled={!notifRole}>
            <Plus className="h-3.5 w-3.5" /> Add
          </Button>
        </div>

        {form.notifications.length > 0 && (
          <div className="space-y-1.5">
            {form.notifications.map((n, i) => (
              <div key={i} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                <span className="text-xs text-[var(--cs-text-secondary)]">
                  <span className="font-medium">{n.role}</span>
                  {n.name && `: ${n.name}`}
                  <span className="text-[var(--cs-text-muted)]"> — {n.method}</span>
                </span>
                <button onClick={() => removeNotif(i)} className="text-[var(--cs-text-gentle)] hover:text-red-500 transition-colors">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Body map */}
      <div className="rounded-2xl border bg-white p-5">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-bold text-[var(--cs-navy)]">Body Map</div>
            <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">Required for any incident involving physical marks, injuries, or self-harm.</div>
          </div>
          <button
            onClick={() => setForm((p) => ({ ...p, body_map_required: !p.body_map_required }))}
            className={cn(
              "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
              form.body_map_required ? "bg-[var(--cs-navy)]" : "bg-slate-200"
            )}
          >
            <span className={cn("inline-block h-4 w-4 rounded-full bg-white shadow transition-transform", form.body_map_required ? "translate-x-6" : "translate-x-1")} />
          </button>
        </div>
        {form.body_map_required && (
          <div className="mt-3 rounded-xl bg-[var(--cs-cara-gold-bg)] border border-[var(--cs-cara-gold-soft)] p-3 text-xs text-[var(--cs-cara-gold)]">
            A body map will need to be completed alongside this incident record. You can upload this once the incident is saved.
          </div>
        )}
      </div>

      {/* Submit */}
      <div className="flex items-center gap-3">
        <Button
          onClick={handleSubmit}
          disabled={!isValid || createIncident.isPending}
          className="bg-rose-600 hover:bg-rose-700 px-6"
        >
          {createIncident.isPending ? (
            <><Loader2 className="h-4 w-4 animate-spin" />Saving…</>
          ) : (
            <><FileText className="h-4 w-4" />Submit Incident</>
          )}
        </Button>
        {!isValid && (
          <span className="text-xs text-[var(--cs-text-muted)]">
            Complete young person, type, description, and immediate action to submit
          </span>
        )}
      </div>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function IncidentsPage() {
  const [activeTab, setActiveTab] = useState<TabId>("all");
  const oversightQuery = useIncidents({ needs_oversight: true });
  const queueCount = (oversightQuery.data?.data ?? []).filter((i) => i.requires_oversight && !i.oversight_by).length;

  return (
    <PageShell
      darkBody
      sensitive
      title="Incidents"
      subtitle="Log, review, and oversee all incident records"
      caraContext={{ pageTitle: "Care Events — Behaviour &amp; Safeguarding", sourceType: "incident" }}
      quickCreateContext={{ module: "incidents", defaultTaskCategory: "safeguarding", defaultFormType: "safeguarding_referral" }}
      actions={
        <div className="flex items-center gap-2">
          <PrintButton title="Incident Report" subtitle="Incident Records" targetId="incidents-content" />
          <SmartUploadButton variant="inline" label="Upload Document" uploadContext="Incidents — evidence upload" />
          <CaraStudioQuickActionButton context={{ record_type: "incident" }} />
          <Button
            size="sm"
            className="bg-rose-600 hover:bg-rose-700"
            onClick={() => setActiveTab("log")}
          >
            <Plus className="h-3.5 w-3.5" />
            Log Incident
          </Button>
        </div>
      }
    >
      <div id="incidents-content" className="space-y-6">
        <PageGuidance
          title="Incident recording & oversight"
          description="Every incident must be logged promptly and reviewed by management within 24 hours. Critical incidents require immediate escalation and statutory notifications."
          evidenceTip="Inspectors assess whether oversight notes demonstrate professional curiosity — not just sign-off but reflective analysis of what happened and what will change."
          caraTip="Cara can detect incident patterns across children and time periods, flagging escalation risks before they become critical."
          regulationRef="Children's Homes Regulations 2015, Reg 40 — Notification of significant events"
          variant="safeguarding"
        />
        {/* Cara Incident Analytics */}
        <CaraIncidentAnalytics />

        {/* Tab bar */}
        <div className="flex items-center gap-1 rounded-2xl border bg-white p-1.5">
          {TABS.map(({ id, label, icon: Icon }) => {
            const isActive = activeTab === id;
            const showBadge = id === "oversight" && queueCount > 0;
            return (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={cn(
                  "flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-all",
                  isActive
                    ? "bg-slate-900 text-white shadow-sm"
                    : "text-[var(--cs-text-muted)] hover:text-[var(--cs-text-secondary)] hover:bg-[var(--cs-surface)]"
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
                {showBadge && (
                  <span className={cn(
                    "rounded-full px-1.5 py-0.5 text-[10px] font-bold",
                    isActive ? "bg-white text-[var(--cs-navy)]" : "bg-amber-500 text-white"
                  )}>
                    {queueCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Tab content */}
        {activeTab === "all" && <AllIncidentsTab onLogNew={() => setActiveTab("log")} />}
        {activeTab === "oversight" && <OversightQueueTab />}
        {activeTab === "log" && <LogIncidentTab />}

        {/* Care Events pipeline — behaviour, safeguarding events routed here */}
        <CareEventsPanel
          title="Care Events — Behaviour &amp; Safeguarding"
          category={["behaviour", "safeguarding", "missing_episode", "physical_intervention", "restraint"]}
          days={28}
          defaultCollapsed
        />
      </div>
      <CaraPracticePanel sourceType="incident" title="Run Cara on this incident" />
      <div className="mt-4">
        <WritingToChildPanel defaultRecordType="incident" showRecordTypeSelect={false} showAdvanced={false} title="Writing to the Child — check this incident record" />
      </div>
    </PageShell>
  );
}
