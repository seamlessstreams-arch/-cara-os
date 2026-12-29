"use client";

// ══════════════════════════════════════════════════════════════════════════════
// CARA — RECRUITMENT PIPELINE CARD
// Dashboard widget showing active vacancies, candidate funnel, SCR alerts,
// and time-to-appoint metrics at a glance.
// Critical for RMs under constant staffing pressure — Reg 32/33 compliance.
// ══════════════════════════════════════════════════════════════════════════════

import React from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/hooks/use-api";
import { cn } from "@/lib/utils";
import {
  UserCheck, Users, Briefcase, AlertTriangle, Clock, ChevronRight,
  Shield, Loader2, CheckCircle2, Zap,
} from "lucide-react";
import { usePermissions } from "@/hooks/use-permissions";
import { PERMISSIONS } from "@/lib/permissions";

// ── Inlined from use-recruitment ─────────────────────────────────────────────

type CheckStatus =
  | "not_started"
  | "requested"
  | "in_progress"
  | "received"
  | "verified"
  | "concern_flagged"
  | "override_approved"
  | "not_required";

type CheckType =
  | "enhanced_dbs"
  | "right_to_work"
  | "identity"
  | "references"
  | "overseas_criminal_record"
  | "qualifications"
  | "employment_history"
  | "medical_fitness"
  | "prohibition_from_teaching"
  | "disqualification_by_association"
  | "section_128"
  | "childcare_disqualification";

type RiskLevel = "low" | "medium" | "high" | "critical";

interface RecruitmentCheck {
  id: string;
  candidate_id: string;
  check_type: CheckType;
  status: CheckStatus;
  owner: string | null;
  requested_date: string | null;
  received_date: string | null;
  verified_by: string | null;
  verified_at: string | null;
  expiry_date: string | null;
  certificate_number: string | null;
  document_type: string | null;
  concern_flag: boolean;
  concern_notes: string | null;
  override_reason: string | null;
  override_by: string | null;
  override_at: string | null;
  risk_mitigation: string | null;
  notes: string | null;
  home_id: string;
  created_at: string;
  updated_at: string;
}

interface RecruitmentReference {
  id: string;
  candidate_id: string;
  referee_name: string;
  referee_org: string | null;
  referee_role: string | null;
  referee_email: string | null;
  referee_phone: string | null;
  relationship: string;
  is_most_recent_employer: boolean;
  status: "not_requested" | "requested" | "received" | "satisfactory" | "unsatisfactory" | "uncontactable";
  requested_date: string | null;
  received_date: string | null;
  employment_dates_confirmed: boolean | null;
  role_confirmed: boolean | null;
  performance_rating: string | null;
  safeguarding_concerns: boolean | null;
  safeguarding_detail: string | null;
  would_re_employ: boolean | null;
  would_re_employ_reason: string | null;
  discrepancy_flag: boolean;
  discrepancy_notes: string | null;
  home_id: string;
  created_at: string;
  updated_at: string;
}

interface EmploymentHistoryEntry {
  id: string;
  candidate_id: string;
  employer: string;
  role_title: string;
  start_date: string;
  end_date: string | null;
  is_current: boolean;
  reason_for_leaving: string | null;
  verified: boolean;
  verified_by: string | null;
  verified_at: string | null;
  notes: string | null;
  home_id: string;
  created_at: string;
}

interface EmploymentGap {
  id: string;
  candidate_id: string;
  gap_start: string;
  gap_end: string;
  gap_days: number;
  explanation: string | null;
  review_status: "unreviewed" | "satisfactory" | "concern" | "override";
  reviewed_by: string | null;
  reviewed_at: string | null;
  home_id: string;
}

interface Interview {
  id: string;
  candidate_id: string;
  scheduled_at: string;
  mode: "in_person" | "video" | "phone";
  location: string | null;
  status: "scheduled" | "completed" | "cancelled" | "rescheduled";
  panel_members: string[];
  safer_recruitment_trained: boolean;
  recommendation: "proceed" | "decline" | "hold" | null;
  overall_score: number | null;
  scores_by_category: Record<string, number> | null;
  notes: string | null;
  home_id: string;
  created_at: string;
}

interface Offer {
  id: string;
  candidate_id: string;
  status: "not_made" | "conditional" | "unconditional" | "accepted" | "declined" | "withdrawn";
  offer_date: string | null;
  proposed_start_date: string | null;
  role_title: string;
  salary: number | null;
  hours_per_week: number | null;
  exceptional_start: boolean;
  exceptional_start_risk_mitigation: string | null;
  final_clearance_given: boolean;
  final_clearance_date: string | null;
  final_clearance_by: string | null;
  contract_generated: boolean;
  contract_generated_at: string | null;
  home_id: string;
  created_at: string;
}

interface RecruitmentAuditEntry {
  id: string;
  candidate_id: string;
  event_type: string;
  actor: string;
  actor_role: string;
  summary: string;
  changes: Record<string, { old: unknown; new: unknown }> | null;
  performed_at: string;
  home_id: string;
}

interface Vacancy {
  id: string;
  home_id: string;
  role_title: string;
  employment_type: "permanent" | "fixed_term" | "bank" | "agency";
  salary_min: number | null;
  salary_max: number | null;
  hours_per_week: number | null;
  status: "draft" | "active" | "filled" | "closed";
  posted_date: string | null;
  applications_count: number;
  days_open: number;
  created_at: string;
}

interface CandidateDetail {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  role_applied: string;
  stage: string;
  source: string | null;
  cv_url: string | null;
  compliance_score: number;
  risk_level: RiskLevel;
  days_in_stage: number;
  days_total: number;
  manager_assigned: string | null;
  interview_date: string | null;
  interview_notes: string | null;
  offer_date: string | null;
  start_date: string | null;
  notes: string | null;
  blocker_summary: string[];
  next_actions: string[];
  checks: RecruitmentCheck[];
  references: RecruitmentReference[];
  employment_history: EmploymentHistoryEntry[];
  employment_gaps: EmploymentGap[];
  interviews: Interview[];
  offer: Offer | null;
  audit: RecruitmentAuditEntry[];
  home_id: string;
  created_at: string;
  updated_at: string;
  created_by: string;
  updated_by: string;
}

interface ComplianceAlert {
  candidate_id: string;
  candidate_name: string;
  issue: string;
  severity: "warning" | "critical";
  check_type: CheckType | null;
}

interface RecruitmentOverview {
  candidates: CandidateDetail[];
  vacancies: Vacancy[];
  alerts: ComplianceAlert[];
  stats: {
    total_active: number;
    blocked: number;
    exceptional_starts: number;
    avg_days_to_appoint: number | null;
  };
}

/** Only asks for people who may see candidates' details: nobody else has a card to fill. */
function useRecruitment() {
  const { can } = usePermissions();
  return useQuery({
    queryKey: ["recruitment"],
    queryFn: () => api.get<RecruitmentOverview>("/recruitment"),
    enabled: can(PERMISSIONS.VIEW_RECRUITMENT),
  });
}

// ── Stage config ─────────────────────────────────────────────────────────────

const FUNNEL_STAGES: { key: string; label: string; color: string }[] = [
  { key: "enquiry",               label: "Enquiry",        color: "bg-[var(--cs-text-gentle)]" },
  { key: "application_received",  label: "Application",    color: "bg-blue-300" },
  { key: "sift",                  label: "Sift",           color: "bg-blue-400" },
  { key: "interview_scheduled",   label: "Interview",      color: "bg-[var(--cs-cara-gold)]" },
  { key: "interview_completed",   label: "Interviewed",    color: "bg-[var(--cs-cara-gold-bg)]0" },
  { key: "references_requested",  label: "References",     color: "bg-amber-400" },
  { key: "conditional_offer",     label: "Offer",          color: "bg-emerald-400" },
  { key: "pre_start_checks",     label: "Pre-Start",      color: "bg-emerald-500" },
  { key: "onboarding",           label: "Onboarding",     color: "bg-emerald-600" },
];

const TERMINAL_STAGES = new Set(["appointed", "unsuccessful", "withdrawn", "started"]);

// ── Component ────────────────────────────────────────────────────────────────

export function RecruitmentPipelineCard() {
  const { data, isLoading } = useRecruitment();

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-[13px]">
            <UserCheck className="h-4 w-4 text-blue-500" />
            Recruitment
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-[var(--cs-text-muted)]" />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!data) return null;

  const candidates = data.candidates ?? [];
  const vacancies  = data.vacancies ?? [];
  const alerts     = data.alerts ?? [];
  const stats      = data.stats;

  const activeVacancies = vacancies.filter((v) => v.status === "active");
  const activeCandidates = candidates.filter((c) => !TERMINAL_STAGES.has(c.stage));
  const criticalAlerts = alerts.filter((a) => a.severity === "critical");

  // Build funnel counts
  const funnelCounts = FUNNEL_STAGES.map((stage) => ({
    ...stage,
    count: activeCandidates.filter((c) => c.stage === stage.key).length,
  })).filter((s) => s.count > 0);

  const maxCount = Math.max(...funnelCounts.map((s) => s.count), 1);
  const hasCritical = criticalAlerts.length > 0;
  const hasBlockers = stats?.blocked > 0;

  return (
    <Card className={cn(hasCritical && "border-red-200")}>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-[13px]">
            <UserCheck className="h-4 w-4 text-blue-500" />
            Recruitment Pipeline
          </CardTitle>
          <Link href="/recruitment">
            <Badge className="text-[9px] bg-[--cs-info-bg] text-[--cs-info] border-0 rounded-full hover:bg-blue-200 cursor-pointer">
              {activeCandidates.length} active
            </Badge>
          </Link>
        </div>
      </CardHeader>
      <CardContent className="pt-0 space-y-3">
        {/* KPI row */}
        <div className="grid grid-cols-4 gap-2">
          <div className="rounded-xl bg-blue-50 p-2 text-center">
            <Briefcase className="h-3 w-3 text-blue-500 mx-auto mb-0.5" />
            <div className="text-sm font-bold text-blue-700 tabular-nums">{activeVacancies.length}</div>
            <div className="text-[9px] text-blue-500">Vacancies</div>
          </div>
          <div className="rounded-xl bg-[var(--cs-cara-gold-bg)] p-2 text-center">
            <Users className="h-3 w-3 text-[var(--cs-cara-gold)] mx-auto mb-0.5" />
            <div className="text-sm font-bold text-[var(--cs-cara-gold)] tabular-nums">{activeCandidates.length}</div>
            <div className="text-[9px] text-[var(--cs-cara-gold)]">In Pipeline</div>
          </div>
          <div className={cn("rounded-xl p-2 text-center", hasBlockers ? "bg-red-50" : "bg-emerald-50")}>
            <Shield className={cn("h-3 w-3 mx-auto mb-0.5", hasBlockers ? "text-red-500" : "text-emerald-500")} />
            <div className={cn("text-sm font-bold tabular-nums", hasBlockers ? "text-red-700" : "text-emerald-700")}>{stats?.blocked ?? 0}</div>
            <div className={cn("text-[9px]", hasBlockers ? "text-red-500" : "text-emerald-500")}>Blocked</div>
          </div>
          <div className="rounded-xl bg-[var(--cs-surface)] p-2 text-center">
            <Clock className="h-3 w-3 text-[var(--cs-text-muted)] mx-auto mb-0.5" />
            <div className="text-sm font-bold text-[var(--cs-text-secondary)] tabular-nums">{stats?.avg_days_to_appoint == null ? "—" : `${stats.avg_days_to_appoint}d`}</div>
            <div className="text-[9px] text-[var(--cs-text-muted)]">Avg Appoint</div>
          </div>
        </div>

        {/* Pipeline funnel */}
        {funnelCounts.length > 0 && (
          <div className="space-y-1">
            {funnelCounts.map((stage) => (
              <div key={stage.key} className="flex items-center gap-2">
                <span className="text-[10px] text-[var(--cs-text-muted)] w-20 text-right truncate">{stage.label}</span>
                <div className="flex-1 h-3 bg-[var(--cs-surface)] rounded-full overflow-hidden">
                  <div
                    className={cn("h-full rounded-full transition-all", stage.color)}
                    style={{ width: `${Math.max(10, (stage.count / maxCount) * 100)}%` }}
                  />
                </div>
                <span className="text-[10px] font-semibold text-[var(--cs-text-secondary)] w-4 text-right tabular-nums">{stage.count}</span>
              </div>
            ))}
          </div>
        )}

        {funnelCounts.length === 0 && (
          <div className="py-3 text-center">
            <CheckCircle2 className="h-6 w-6 text-[var(--cs-text-gentle)] mx-auto mb-1" />
            <p className="text-[11px] text-[var(--cs-text-muted)]">No active candidates in pipeline</p>
          </div>
        )}

        {/* Exceptional starts warning */}
        {(stats?.exceptional_starts ?? 0) > 0 && (
          <div className="rounded-lg bg-amber-50 border border-amber-100 p-2 flex items-start gap-2">
            <Zap className="h-3 w-3 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-[10px] font-semibold text-amber-700">
                {stats!.exceptional_starts} exceptional start{stats!.exceptional_starts > 1 ? "s" : ""}
              </p>
              <p className="text-[10px] text-amber-600">
                Staff working before full SCR clearance — risk mitigation required
              </p>
            </div>
          </div>
        )}

        {/* SCR compliance alerts */}
        {criticalAlerts.length > 0 && (
          <div className="rounded-lg bg-red-50 border border-red-100 p-2">
            <div className="flex items-center gap-1.5 mb-1">
              <AlertTriangle className="h-3 w-3 text-red-500" />
              <p className="text-[10px] font-semibold text-red-700">SCR Compliance Alerts</p>
            </div>
            {criticalAlerts.slice(0, 3).map((alert) => (
              <p key={`${alert.candidate_id}_${alert.issue}`} className="text-[10px] text-red-600 ml-4">
                {alert.candidate_name} — {alert.issue}
              </p>
            ))}
            {criticalAlerts.length > 3 && (
              <p className="text-[10px] text-red-400 ml-4 mt-0.5">
                +{criticalAlerts.length - 3} more alert{criticalAlerts.length - 3 > 1 ? "s" : ""}
              </p>
            )}
          </div>
        )}

        {/* Active vacancies list */}
        {activeVacancies.length > 0 && (
          <div className="space-y-1">
            {activeVacancies.slice(0, 3).map((v) => (
              <Link key={v.id} href={`/recruitment/vacancies/${v.id}`}>
                <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--cs-surface)] transition-colors">
                  <Briefcase className="h-3 w-3 text-[var(--cs-text-muted)] shrink-0" />
                  <span className="text-[11px] font-medium text-[var(--cs-text-secondary)] flex-1 truncate">{v.role_title}</span>
                  <span className="text-[10px] text-[var(--cs-text-muted)]">{v.applications_count} apps</span>
                  <span className="text-[10px] text-[var(--cs-text-muted)]">{v.days_open}d</span>
                  <ChevronRight className="h-3 w-3 text-[var(--cs-text-gentle)]" />
                </div>
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
