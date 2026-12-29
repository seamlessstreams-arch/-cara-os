"use client";

import { api } from "@/hooks/use-api";
import { PrintButton } from "@/components/ui/print-button";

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
import React, { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ilFetch } from "@/lib/intelligence/il-fetch";
import { PageShell } from "@/components/layout/page-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn, localMonthKey, daysFromNow, formatDate } from "@/lib/utils";
import { isLiveTenant } from "@/lib/db/live-mode";
import { FeedError } from "@/components/audit/feed-error";
import { useStaff, useStaffName } from "@/components/staff/staff-select";
import { useChildren } from "@/components/young-people/child-select";
import {
  Building2,
  Shield,
  AlertTriangle,
  Users,
  FileText,
  CheckCircle2,
  Clock,
  Eye,
  MessageSquare,
  BarChart3,
  XCircle,
  UserCheck,
  GraduationCap,
  Calendar,
  Sparkles,
} from "lucide-react";

// ── inlined intelligence layer hooks ──────────────────────────────────────────

function useProviderSummaries(params?: { homeId?: string; providerId?: string }) {
  const query = new URLSearchParams();
  if (params?.homeId) query.set("homeId", params.homeId);
  if (params?.providerId) query.set("providerId", params.providerId);

  return useQuery({
    queryKey: ["il", "oversight", params],
    queryFn: () => ilFetch<{ ok: boolean; summaries: unknown[]; persisted: boolean }>(`/oversight?${query}`),
  });
}

function useCreateProviderSummary() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      ilFetch("/oversight", { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["il", "oversight"] });
    },
  });
}

function useAttentionItems(params?: {
  homeId?: string;
  status?: string;
  urgency?: string;
  category?: string;
}) {
  const query = new URLSearchParams();
  if (params?.homeId) query.set("homeId", params.homeId);
  if (params?.status) query.set("status", params.status);
  if (params?.urgency) query.set("urgency", params.urgency);
  if (params?.category) query.set("category", params.category);

  return useQuery({
    queryKey: ["il", "attention-items", params],
    queryFn: () => ilFetch<{ ok: boolean; items: unknown[]; persisted: boolean }>(`/attention-items?${query}`),
  });
}

function useReg44Visits(params?: { homeId?: string; status?: string }) {
  const query = new URLSearchParams();
  if (params?.homeId) query.set("homeId", params.homeId);
  if (params?.status) query.set("status", params.status);

  return useQuery({
    queryKey: ["il", "reg44", params],
    queryFn: () => ilFetch<{ ok: boolean; visits: unknown[]; persisted: boolean }>(`/reg44?${query}`),
  });
}

function useReg45Reviews(params?: { homeId?: string; status?: string }) {
  const query = new URLSearchParams();
  if (params?.homeId) query.set("homeId", params.homeId);
  if (params?.status) query.set("status", params.status);

  return useQuery({
    queryKey: ["il", "reg45", params],
    queryFn: () => ilFetch<{ ok: boolean; reviews: unknown[]; persisted: boolean }>(`/reg45?${query}`),
  });
}

function useCompetenceRecords(params?: { homeId?: string; staffId?: string }) {
  const query = new URLSearchParams();
  if (params?.homeId) query.set("homeId", params.homeId);
  if (params?.staffId) query.set("staffId", params.staffId);

  return useQuery({
    queryKey: ["il", "competence", params],
    queryFn: () => ilFetch<{ ok: boolean; records: unknown[]; persisted: boolean }>(`/competence?${query}`),
  });
}

function useVoiceEntries(params?: {
  childId?: string;
  homeId?: string;
  category?: string;
}) {
  const query = new URLSearchParams();
  if (params?.childId) query.set("childId", params.childId);
  if (params?.homeId) query.set("homeId", params.homeId);
  if (params?.category) query.set("category", params.category);

  return useQuery({
    queryKey: ["il", "voice", params],
    queryFn: () => ilFetch<{ ok: boolean; entries: unknown[]; persisted: boolean }>(`/voice?${query}`),
  });
}

function useEvidenceItems(params?: {
  homeId?: string;
  judgementArea?: string;
  category?: string;
}) {
  const query = new URLSearchParams();
  if (params?.homeId) query.set("homeId", params.homeId);
  if (params?.judgementArea) query.set("judgementArea", params.judgementArea);
  if (params?.category) query.set("category", params.category);

  return useQuery({
    queryKey: ["il", "evidence", params],
    queryFn: () => ilFetch<{ ok: boolean; items: unknown[]; persisted: boolean }>(`/evidence?${query}`),
  });
}

// ── Types ────────────────────────────────────────────────────────────────────

interface HomeData {
  id: string;
  name: string;
  manager: string;
  totalChildren: number;
  capacity: number | null;
  totalStaff: number;
  /** Null when the home's summary has no figure: shown as not recorded, never as 0. */
  inspectionReadiness: number | null;
  openRisks: number;
  seriousIncidents: number;
  reg44Status: string | null;
  reg45Status: string | null;
  supervisionCompliance: number | null;
  trainingCompliance: number | null;
  recruitmentCompliance: number | null;
  overdueActions: number;
  complaints: number;
  missingEpisodes: number;
  caraRiskFlags: string[];
  lastReviewed: string;
}

interface OversightEntry {
  id: string;
  date: string;
  home: string;
  type: "comment" | "action_request" | "review" | "escalation";
  content: string;
  author: string;
  status: "open" | "closed";
}

// ── Constants ────────────────────────────────────────────────────────────────

const REG_STATUS_META: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  completed: { label: "Completed", color: "bg-green-100 text-green-800", icon: <CheckCircle2 className="h-3.5 w-3.5 text-green-600" /> },
  overdue: { label: "Overdue", color: "bg-red-100 text-red-800", icon: <XCircle className="h-3.5 w-3.5 text-red-600" /> },
  due_soon: { label: "Due Soon", color: "bg-amber-100 text-amber-800", icon: <Clock className="h-3.5 w-3.5 text-amber-600" /> },
};

const ENTRY_TYPE_META: Record<string, { label: string; color: string }> = {
  comment: { label: "Comment", color: "bg-blue-100 text-blue-800" },
  action_request: { label: "Action Request", color: "bg-amber-100 text-amber-800" },
  review: { label: "Review", color: "bg-green-100 text-green-800" },
  escalation: { label: "Escalation", color: "bg-red-100 text-red-800" },
};

/** A home's summary can carry a status this page has no badge for ("current", "draft"), or none. */
const regStatus = (status: string | null) => (status && REG_STATUS_META[status]) || {
  label: status ? status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ") : "Not recorded",
  color: "bg-slate-100 text-slate-700", icon: null,
};

const readinessColor = (score: number | null) =>
  score === null ? "text-slate-500" : score >= 85 ? "text-green-600" : score >= 70 ? "text-amber-600" : "text-red-600";

const percentColor = (percent: number) => (percent >= 90 ? "bg-green-500" : percent >= 75 ? "bg-amber-500" : "bg-red-500");

function ComplianceBar({ icon: Icon, label, percent }: { icon: typeof Calendar; label: string; percent: number | null }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-sm">
        <span className="flex items-center gap-1"><Icon className="h-3.5 w-3.5" />{label}</span>
        <span className="font-medium">{percent === null ? "Not recorded" : `${percent}%`}</span>
      </div>
      <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
        {percent !== null && <div className={cn("h-full rounded-full", percentColor(percent))} style={{ width: `${percent}%` }} />}
      </div>
    </div>
  );
}

// ── Demo Data ────────────────────────────────────────────────────────────────


// ── Component ────────────────────────────────────────────────────────────────

export default function ProviderOversightPage() {
  const homeName = useHomeName();
  const live = isLiveTenant();
  const childCount = useChildren().children.length;
  const staffCount = useStaff().staff.length;
  const nameOf = useStaffName();
  const [selectedHome, setSelectedHome] = useState<string>("all");
  const [oversightComment, setOversightComment] = useState("");

  /* ── API hooks ─────────────────────────────────────────────────────────── */
  const { data: apiData, error } = useProviderSummaries();
  const createSummary = useCreateProviderSummary();
  const { data: attentionData } = useAttentionItems();
  const { data: reg44Data } = useReg44Visits();
  const { data: reg45Data } = useReg45Reviews();
  const { data: competenceData } = useCompetenceRecords();
  const { data: voiceData } = useVoiceEntries();
  const { data: evidenceData } = useEvidenceItems();

  /* One write, three entry types — the log's own vocabulary. The comment box
   * is cleared only on success, so a failed request keeps what the RI typed
   * rather than blanking it and looking like it saved. */
  const logOversight = (entryType: "comment" | "action_request" | "review") =>
    createSummary.mutate(
      {
        homeId: selectedHome === "all" ? "oak-house" : selectedHome,
        notes: oversightComment,
        entryType,
      },
      { onSuccess: () => setOversightComment("") },
    );

  const rich = apiData as unknown as { richSummaries?: unknown[]; oversightLog?: unknown[] } | undefined;
  const homes = useMemo<HomeData[]>(() => {
    if (apiData?.persisted && Array.isArray(rich?.richSummaries) && rich.richSummaries.length > 0) {
      return rich.richSummaries as HomeData[];
    }
    if (apiData?.persisted && Array.isArray(apiData.summaries) && apiData.summaries.length > 0) {
      // A row is kept for each period; the newest is the home as it stands.
      const row = apiData.summaries[0] as Record<string, unknown>;
      const figure = (value: unknown) => (value === null || value === undefined ? null : Number(value));
      return [{
        id: row.home_id as string,
        name: homeName,
        manager: "",
        totalChildren: childCount,
        capacity: null,
        totalStaff: staffCount,
        inspectionReadiness: figure(row.inspection_readiness_score),
        openRisks: figure(row.open_risks_count) ?? 0,
        seriousIncidents: figure(row.serious_incidents_count) ?? 0,
        reg44Status: (row.reg44_status as string) ?? null,
        reg45Status: (row.reg45_status as string) ?? null,
        supervisionCompliance: figure(row.supervision_compliance_pct),
        trainingCompliance: figure(row.training_compliance_pct),
        recruitmentCompliance: figure(row.recruitment_compliance_pct),
        overdueActions: figure(row.overdue_actions_count) ?? 0,
        complaints: figure(row.complaints_open) ?? 0,
        missingEpisodes: figure(row.missing_episodes) ?? 0,
        caraRiskFlags: (row.aria_risk_flags as string[]) ?? [],
        lastReviewed: (row.ri_reviewed_at as string) ?? "",
      }];
    }
    return [];
  // eslint-disable-next-line react-hooks/exhaustive-deps -- rich is derived from apiData
  }, [apiData, homeName, childCount, staffCount]);
  // The oversight log stands on its own — show it whenever the API returns one
  // (live: from ri_oversight_notes; demo: the seeded log). It no longer waits on
  // richSummaries, which only the demo response carries.
  const oversightLog = useMemo<OversightEntry[]>(
    () =>
      apiData?.persisted && Array.isArray(rich?.oversightLog)
        ? (rich.oversightLog as OversightEntry[])
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rich is derived from apiData
    [apiData],
  );

  const filteredHomes =
    selectedHome === "all"
      ? homes
      : homes.filter((h) => h.id === selectedHome);

  const totals = useMemo(() => {
    const children = homes.reduce((sum, h) => sum + h.totalChildren, 0);
    const staff = homes.reduce((sum, h) => sum + h.totalStaff, 0);
    const openRisks = homes.reduce((sum, h) => sum + h.openRisks, 0);
    const seriousIncidents = homes.reduce((sum, h) => sum + h.seriousIncidents, 0);

    // Compute inspection readiness from live cross-module data
    const reg44Visits = (reg44Data?.visits as Record<string, unknown>[]) ?? [];
    const currentMonth = localMonthKey();
    const hasReg44 = reg44Visits.some((v) => ((v.visit_date as string) ?? "").startsWith(currentMonth));

    const reg45Reviews = (reg45Data?.reviews as Record<string, unknown>[]) ?? [];
    const draftReg45 = reg45Reviews.filter((r) => r.status === "draft" || r.status === "in_progress").length;

    const competence = (competenceData?.records as Record<string, unknown>[]) ?? [];
    const mandatoryIncomplete = competence.filter((r) => !r.mandatory_training_complete).length;

    const voiceEntries = (voiceData?.entries as Record<string, unknown>[]) ?? [];
    const voiceLast30 = voiceEntries.filter((e) => {
      const d = (e.entry_date as string) ?? (e.created_at as string) ?? "";
      return d >= daysFromNow(-30);
    }).length;

    const evidence = (evidenceData?.items as Record<string, unknown>[]) ?? [];
    const evidenceCount = evidence.length;

    const attentionItems = (attentionData?.items as Record<string, unknown>[]) ?? [];
    const criticalOpen = attentionItems.filter(
      (i) => i.urgency === "critical" && i.status !== "closed" && i.status !== "reviewed"
    ).length;

    const factors = [
      hasReg44 ? 15 : 0,
      draftReg45 === 0 ? 15 : 7,
      mandatoryIncomplete === 0 ? 20 : Math.max(0, 20 - mandatoryIncomplete * 4),
      voiceLast30 >= 3 ? 15 : Math.round((voiceLast30 / 3) * 15),
      evidenceCount >= 10 ? 15 : Math.round((evidenceCount / 10) * 15),
      criticalOpen === 0 ? 20 : Math.max(0, 20 - criticalOpen * 5),
    ];
    // The sum gives a home with no records 55%, so a live home shows only the figure in its own summary.
    const overallReadiness = live ? homes[0]?.inspectionReadiness ?? null : factors.reduce((a, b) => a + b, 0);

    return { children, staff, openRisks, seriousIncidents, overallReadiness };
  }, [live, homes, reg44Data, reg45Data, competenceData, voiceData, evidenceData, attentionData]);

  return (
    <PageShell
      title="RI / Provider Oversight"
      subtitle="Strategic view across all homes — compliance, risks, and readiness"
      caraContext={{ pageTitle: "Strategic view across all homes — compliance, risks, and readiness", sourceType: "child_record" }}
    >
      <div className="space-y-6">
        {/* Home Selector */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          {live ? <p className="text-sm font-medium">{homeName}</p> : <Select value={selectedHome} onValueChange={setSelectedHome}>
            <SelectTrigger className="w-[220px]">
              <SelectValue placeholder="Select home" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Homes</SelectItem>
              <SelectItem value="oak-house">{`${homeName}`}</SelectItem>
              <SelectItem value="birch-lodge">Birch Lodge</SelectItem>
              <SelectItem value="willow-place">Willow Place</SelectItem>
            </SelectContent>
          </Select>}
          <div className="flex items-center gap-2">
            <PrintButton title="Provider Oversight" label="Export Report" variant="outline" size="sm" />
          </div>
        </div>

        {error && <Card><FeedError error={error} /></Card>}

        {/* Provider-Level Summary */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Card>
            <CardContent className="p-4 text-center">
              <Users className="h-5 w-5 text-blue-600 mx-auto mb-1" />
              <p className="text-2xl font-bold">{live ? childCount : totals.children}</p>
              <p className="text-xs text-muted-foreground">Total Children</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <UserCheck className="h-5 w-5 text-indigo-600 mx-auto mb-1" />
              <p className="text-2xl font-bold">{live ? staffCount : totals.staff}</p>
              <p className="text-xs text-muted-foreground">Total Staff</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <AlertTriangle className="h-5 w-5 text-amber-600 mx-auto mb-1" />
              <p className="text-2xl font-bold">{homes.length ? totals.openRisks : "—"}</p>
              <p className="text-xs text-muted-foreground">Open Risks</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <Shield className="h-5 w-5 text-red-600 mx-auto mb-1" />
              <p className="text-2xl font-bold">{homes.length ? totals.seriousIncidents : "—"}</p>
              <p className="text-xs text-muted-foreground">Serious Incidents</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 text-center">
              <BarChart3 className={cn("h-5 w-5 mx-auto mb-1", readinessColor(totals.overallReadiness))} />
              <p className={cn("text-2xl font-bold", readinessColor(totals.overallReadiness))}>
                {totals.overallReadiness === null ? "—" : `${totals.overallReadiness}%`}
              </p>
              <p className="text-xs text-muted-foreground">Overall Readiness</p>
            </CardContent>
          </Card>
        </div>

        {/* Per-Home Cards */}
        <div className="grid gap-4 lg:grid-cols-1">
          {apiData && homes.length === 0 && (
            <Card><CardContent className="p-4 text-sm text-muted-foreground">No summary has been recorded for this home yet.</CardContent></Card>
          )}
          {filteredHomes.map((home) => (
            <Card
              key={home.id}
              className={cn(
                home.inspectionReadiness !== null && home.inspectionReadiness < 70 && "border-red-200",
                home.inspectionReadiness !== null && home.inspectionReadiness >= 85 && "border-green-200"
              )}
            >
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2">
                    <Building2 className="h-5 w-5 text-[var(--cs-text-secondary)]" />
                    {home.name}
                  </CardTitle>
                  <div className="flex items-center gap-2">
                    {home.manager && <Badge variant="outline" className="text-xs">
                      Manager: {home.manager}
                    </Badge>}
                    <Badge variant="outline" className="text-xs">
                      {home.capacity === null ? `${home.totalChildren} children` : `${home.totalChildren}/${home.capacity} occupancy`}
                    </Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Inspection Readiness */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">Inspection Readiness</span>
                    <span className={cn("text-sm font-bold", readinessColor(home.inspectionReadiness))}>
                      {home.inspectionReadiness === null ? "Not recorded" : `${home.inspectionReadiness}%`}
                    </span>
                  </div>
                  <div className="h-3 bg-gray-100 rounded-full overflow-hidden">
                    {home.inspectionReadiness !== null && <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        home.inspectionReadiness >= 85
                          ? "bg-green-500"
                          : home.inspectionReadiness >= 70
                          ? "bg-amber-500"
                          : "bg-red-500"
                      )}
                      style={{ width: `${home.inspectionReadiness}%` }}
                    />}
                  </div>
                </div>

                {/* Key Metrics Grid */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="border rounded-lg p-3 space-y-1">
                    <p className="text-xs text-muted-foreground">Open Risks</p>
                    <p className={cn("text-lg font-bold", home.openRisks > 3 ? "text-red-600" : "text-[var(--cs-navy)]")}>
                      {home.openRisks}
                    </p>
                  </div>
                  <div className="border rounded-lg p-3 space-y-1">
                    <p className="text-xs text-muted-foreground">Serious Incidents</p>
                    <p className={cn("text-lg font-bold", home.seriousIncidents > 0 ? "text-red-600" : "text-[var(--cs-navy)]")}>
                      {home.seriousIncidents}
                    </p>
                  </div>
                  <div className="border rounded-lg p-3 space-y-1">
                    <p className="text-xs text-muted-foreground">Overdue Actions</p>
                    <p className={cn("text-lg font-bold", home.overdueActions > 5 ? "text-red-600" : "text-[var(--cs-navy)]")}>
                      {home.overdueActions}
                    </p>
                  </div>
                  <div className="border rounded-lg p-3 space-y-1">
                    <p className="text-xs text-muted-foreground">Missing Episodes</p>
                    <p className={cn("text-lg font-bold", home.missingEpisodes > 2 ? "text-red-600" : "text-[var(--cs-navy)]")}>
                      {home.missingEpisodes}
                    </p>
                  </div>
                </div>

                {/* Regulation Status */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex items-center justify-between border rounded-lg p-3">
                    <span className="text-sm">Reg 44 Visit</span>
                    <Badge className={cn("text-xs flex items-center gap-1", regStatus(home.reg44Status).color)}>
                      {regStatus(home.reg44Status).icon}
                      {regStatus(home.reg44Status).label}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between border rounded-lg p-3">
                    <span className="text-sm">Reg 45 Report</span>
                    <Badge className={cn("text-xs flex items-center gap-1", regStatus(home.reg45Status).color)}>
                      {regStatus(home.reg45Status).icon}
                      {regStatus(home.reg45Status).label}
                    </Badge>
                  </div>
                </div>

                {/* Compliance Bars */}
                <div className="space-y-3">
                  <ComplianceBar icon={Calendar} label="Supervision Compliance" percent={home.supervisionCompliance} />
                  <ComplianceBar icon={GraduationCap} label="Training Compliance" percent={home.trainingCompliance} />
                  <ComplianceBar icon={UserCheck} label="Recruitment Compliance" percent={home.recruitmentCompliance} />
                </div>

                {/* Complaints */}
                <div className="flex items-center gap-4 text-sm">
                  <span className="text-muted-foreground">Complaints: <span className="font-medium text-[var(--cs-navy)]">{home.complaints}</span></span>
                  <span className="text-muted-foreground">Last reviewed: <span className="font-medium text-[var(--cs-navy)]">{formatDate(home.lastReviewed) || "not yet"}</span></span>
                </div>

                {/* Cara Risk Flags */}
                {home.caraRiskFlags.length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-amber-600" />
                      <span className="text-xs font-semibold text-amber-800">Cara Risk Flags</span>
                    </div>
                    <ul className="space-y-1">
                      {home.caraRiskFlags.map((flag, idx) => (
                        <li key={idx} className="flex items-start gap-2 text-sm text-amber-900">
                          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-600" />
                          {flag}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>

        {/* RI Oversight Actions */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Eye className="h-5 w-5 text-blue-600" />
              RI Oversight Actions
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="e8cd-add-oversight-comment" className="text-sm font-medium">Add Oversight Comment</label>
              <textarea id="e8cd-add-oversight-comment"
                className="w-full min-h-[80px] p-3 text-sm border rounded-md resize-y focus:outline-none focus:ring-2 focus:ring-blue-200"
                placeholder="Record oversight observation, action request, or review note..."
                value={oversightComment}
                onChange={(e) => setOversightComment(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!oversightComment.trim() || createSummary.isPending}
                onClick={() => logOversight("comment")}
              >
                <MessageSquare className="h-4 w-4 mr-1" />
                {createSummary.isPending ? "Saving..." : "Add Oversight Comment"}
              </Button>
              {/* The oversight log already distinguishes comment /
                  action_request / review / escalation, and the route already
                  reads body.entryType — these two were the same write as the
                  button beside them with a different type, and simply never
                  sent it. All three use the one comment box above, so what is
                  filed is what the RI actually wrote. */}
              <Button
                variant="outline"
                size="sm"
                disabled={!oversightComment.trim() || createSummary.isPending}
                onClick={() => logOversight("action_request")}
              >
                <AlertTriangle className="h-4 w-4 mr-1" />
                Request Action
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!oversightComment.trim() || createSummary.isPending}
                onClick={() => logOversight("review")}
              >
                <CheckCircle2 className="h-4 w-4 mr-1" />
                Mark Reviewed
              </Button>
              <PrintButton title="Provider Oversight" label="Export Report" variant="outline" size="sm" />
            </div>
          </CardContent>
        </Card>

        {/* Oversight Log */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-[var(--cs-text-secondary)]" />
              Oversight Log
            </CardTitle>
          </CardHeader>
          <CardContent>
            {apiData && oversightLog.length === 0 && <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>}
            <div className="space-y-3">
              {oversightLog.map((entry) => (
                <div
                  key={entry.id}
                  className={cn(
                    "border rounded-lg p-3 space-y-2",
                    entry.status === "open" && "border-l-4 border-l-blue-400"
                  )}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <Badge className={cn("text-xs", ENTRY_TYPE_META[entry.type].color)}>
                        {ENTRY_TYPE_META[entry.type].label}
                      </Badge>
                      <span className="text-xs text-muted-foreground font-medium">{entry.home}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatDate(entry.date)}
                      </span>
                    </div>
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-xs",
                        entry.status === "open" ? "text-blue-600" : "text-gray-500"
                      )}
                    >
                      {entry.status === "open" ? "Open" : "Closed"}
                    </Badge>
                  </div>
                  <p className="text-sm">{entry.content}</p>
                  <p className="text-xs text-muted-foreground">By: {live ? nameOf(entry.author) : entry.author}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
