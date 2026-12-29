"use client";

import React, { useState, useMemo } from "react";
import { PageShell } from "@/components/layout/page-shell";
import { CaraPanel } from "@/components/cara/cara-panel";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Award,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldAlert,
  ChevronRight,
  X,
  Search,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { getStaffName } from "@/lib/seed-data";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/hooks/use-api";
import { SmartUploadButton } from "@/components/documents/smart-upload-button";
import { PrintButton } from "@/components/common/print-button";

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
    avg_days_to_appoint: number;
  };
}

function useRecruitment() {
  return useQuery({
    queryKey: ["recruitment"],
    queryFn: () => api.get<RecruitmentOverview>("/recruitment"),
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDate(d: string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-GB");
}

function offerStatusLabel(status: Offer["status"]): string {
  const map: Record<Offer["status"], string> = {
    not_made: "Not Made",
    conditional: "Conditional Sent",
    unconditional: "Unconditional",
    accepted: "Accepted",
    declined: "Declined",
    withdrawn: "Withdrawn",
  };
  return map[status] ?? status;
}

function offerStatusColor(status: Offer["status"]): string {
  switch (status) {
    case "accepted": return "bg-emerald-100 text-emerald-700";
    case "conditional": return "bg-blue-100 text-blue-700";
    case "unconditional": return "bg-teal-100 text-teal-700";
    case "declined": return "bg-red-100 text-red-700";
    case "withdrawn": return "bg-slate-200 text-[var(--cs-text-secondary)]";
    default: return "bg-slate-100 text-[var(--cs-text-muted)]";
  }
}

function stageLabel(stage: string): string {
  return stage.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
}

// ── Final clearance checklist items ──────────────────────────────────────────

const CLEARANCE_ITEMS = [
  { key: "dbs", label: "Enhanced DBS received and reviewed by authorised person" },
  { key: "rtw", label: "Right to work verified" },
  { key: "refs", label: "2 satisfactory references received (incl. most recent employer)" },
  { key: "barred", label: "Barred list check completed" },
  { key: "identity", label: "Identity verified" },
  { key: "medical", label: "Medical fitness confirmed" },
  { key: "gaps", label: "All employment gaps explained and accepted" },
  { key: "safeguarding", label: "Safeguarding declaration signed" },
];

// ── Offer Row ─────────────────────────────────────────────────────────────────

interface OfferRowProps {
  candidate: CandidateDetail;
  offer: Offer;
  onSelect: () => void;
  isSelected: boolean;
}

function OfferRow({ candidate, offer, onSelect, isSelected }: OfferRowProps) {
  return (
    <tr
      className={cn(
        "border-b border-[var(--cs-border-subtle)] last:border-0 cursor-pointer transition-colors",
        isSelected ? "bg-blue-50" : "hover:bg-[var(--cs-surface)]"
      )}
      onClick={onSelect}
    >
      <td className="px-4 py-3">
        <div className="text-sm font-medium text-[var(--cs-navy)]">{candidate.first_name} {candidate.last_name}</div>
        <div className="text-[10px] text-[var(--cs-text-muted)]">{candidate.role_applied}</div>
      </td>
      <td className="px-4 py-3">
        <Badge className="text-[9px] rounded-full bg-slate-100 text-[var(--cs-text-secondary)]">{stageLabel(candidate.stage)}</Badge>
      </td>
      <td className="px-4 py-3 text-xs text-[var(--cs-text-secondary)]">{formatDate(offer.offer_date)}</td>
      <td className="px-4 py-3 text-xs text-[var(--cs-text-secondary)]">{formatDate(offer.proposed_start_date)}</td>
      <td className="px-4 py-3">
        <Badge className={cn("text-[10px] rounded-full px-2.5 py-0.5", offerStatusColor(offer.status))}>
          {offerStatusLabel(offer.status)}
        </Badge>
      </td>
      <td className="px-4 py-3">
        {offer.exceptional_start ? (
          <Badge className="text-[9px] rounded-full bg-amber-100 text-amber-700 flex items-center gap-0.5 w-fit">
            <ShieldAlert className="h-2.5 w-2.5" />Exceptional Start
          </Badge>
        ) : (
          <span className="text-[10px] text-[var(--cs-text-muted)]">—</span>
        )}
      </td>
      <td className="px-4 py-3">
        {offer.final_clearance_given ? (
          <Badge className="text-[9px] rounded-full bg-emerald-100 text-emerald-700 flex items-center gap-0.5 w-fit">
            <CheckCircle2 className="h-2.5 w-2.5" />Cleared
          </Badge>
        ) : (
          <Badge className="text-[9px] rounded-full bg-slate-100 text-[var(--cs-text-muted)]">Pending</Badge>
        )}
      </td>
      <td className="px-4 py-3">
        <ChevronRight className={cn("h-4 w-4 transition-colors", isSelected ? "text-blue-500" : "text-[var(--cs-text-gentle)]")} />
      </td>
    </tr>
  );
}

// ── Side Panel: Final Clearance Checklist ─────────────────────────────────────

interface ClearancePanelProps {
  candidate: CandidateDetail;
  offer: Offer;
  onClose: () => void;
}

function ClearancePanel({ candidate, offer, onClose }: ClearancePanelProps) {
  const [checked, setChecked] = useState<Record<string, boolean>>(
    Object.fromEntries(CLEARANCE_ITEMS.map(i => [i.key, false]))
  );
  const cleared = offer.final_clearance_given;
  const qc = useQueryClient();
  const grant = useMutation({
    mutationFn: () => api.patch("/recruitment/offers", { candidate_id: candidate.id, action: "grant_final_clearance" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["recruitment"] }),
  });

  const allChecked = Object.values(checked).every(Boolean);

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-full max-w-sm bg-white border-l border-[var(--cs-border)] shadow-xl flex flex-col">
      <div className="flex items-center justify-between p-4 border-b border-[var(--cs-border-subtle)]">
        <div>
          <div className="text-sm font-semibold text-[var(--cs-navy)]">Final Clearance</div>
          <div className="text-xs text-[var(--cs-text-muted)]">{candidate.first_name} {candidate.last_name}</div>
        </div>
        <button onClick={onClose} className="rounded-lg p-1.5 text-[var(--cs-text-muted)] hover:text-[var(--cs-text-secondary)] hover:bg-[var(--cs-surface)]">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--cs-text-muted)] mb-2">
          Clearance Checklist
        </div>
        {CLEARANCE_ITEMS.map(item => (
          <label
            key={item.key}
            className={cn(
              "flex items-start gap-3 rounded-xl border p-3 cursor-pointer transition-colors",
              checked[item.key] ? "border-emerald-200 bg-emerald-50" : "border-[var(--cs-border)] bg-white"
            )}
          >
            <input
              type="checkbox"
              checked={checked[item.key]}
              onChange={e => setChecked(prev => ({ ...prev, [item.key]: e.target.checked }))}
              className="mt-0.5 accent-emerald-600"
            />
            <span className="text-xs text-[var(--cs-text-secondary)]">{item.label}</span>
          </label>
        ))}

        {offer.exceptional_start && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3">
            <div className="text-xs font-semibold text-amber-800 mb-1 flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5" />Exceptional Start Active
            </div>
            <div className="text-xs text-amber-700">
              {offer.exceptional_start_risk_mitigation
                ? <><span className="font-medium">Mitigation: </span>{offer.exceptional_start_risk_mitigation}</>
                : <span className="text-red-600 font-medium">Risk mitigation plan NOT documented — required before start</span>}
            </div>
          </div>
        )}

        <div className="pt-2">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--cs-text-muted)] mb-2">Offer Details</div>
          <div className="space-y-1.5 text-xs text-[var(--cs-text-secondary)]">
            <div className="flex justify-between"><span>Offer Date</span><span className="font-medium">{formatDate(offer.offer_date)}</span></div>
            <div className="flex justify-between"><span>Proposed Start</span><span className="font-medium">{formatDate(offer.proposed_start_date)}</span></div>
            <div className="flex justify-between"><span>Status</span>
              <Badge className={cn("text-[9px] rounded-full", offerStatusColor(offer.status))}>{offerStatusLabel(offer.status)}</Badge>
            </div>
            {offer.salary && (
              <div className="flex justify-between"><span>Salary</span><span className="font-medium">£{offer.salary.toLocaleString()}</span></div>
            )}
            {offer.hours_per_week && (
              <div className="flex justify-between"><span>Hours/week</span><span className="font-medium">{offer.hours_per_week}h</span></div>
            )}
          </div>
        </div>
      </div>
      <div className="p-4 border-t border-[var(--cs-border-subtle)] space-y-2">
        {cleared ? (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800 font-medium flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            Given {formatDate(offer.final_clearance_date)} by {getStaffName(offer.final_clearance_by ?? "")}
          </div>
        ) : (
          <p className="text-xs text-[var(--cs-text-muted)]">This is recorded in your name. Each check also has to be recorded as verified on the candidate&apos;s page.</p>
        )}
        <Button
          size="sm"
          disabled={!allChecked || cleared || grant.isPending}
          onClick={() => grant.mutate()}
          className={cn("w-full", allChecked && !cleared ? "bg-emerald-600 hover:bg-emerald-700" : "opacity-60")}
        >
          {cleared
            ? "Final Clearance Given"
            : grant.isPending
              ? "Saving…"
            : allChecked
              ? "Grant Final Clearance"
              : `Complete checklist (${Object.values(checked).filter(Boolean).length}/${CLEARANCE_ITEMS.length})`}
        </Button>
      </div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

interface CandidateWithOffer {
  candidate: CandidateDetail;
  offer: Offer;
}

export default function OffersPage() {
  const { data, isLoading, isError, error } = useRecruitment();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const candidatesWithOffers = useMemo<CandidateWithOffer[]>(() => {
    if (!data?.candidates) return [];
    let list = (data.candidates as CandidateDetail[])
      .filter(c => c.offer !== null)
      .map(c => ({ candidate: c, offer: c.offer! }));
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(({ candidate: c }) =>
        `${c.first_name} ${c.last_name} ${c.role_applied} ${c.stage}`.toLowerCase().includes(q)
      );
    }
    return list;
  }, [data, search]);

  const stats = useMemo(() => ({
    conditional: candidatesWithOffers.filter(r => r.offer.status === "conditional").length,
    final_clearance: candidatesWithOffers.filter(r => r.offer.final_clearance_given).length,
    exceptional: candidatesWithOffers.filter(r => r.offer.exceptional_start).length,
    started: (data?.candidates ?? []).filter((c: CandidateDetail) => c.stage === "appointed").length,
  }), [candidatesWithOffers, data]);

  const exceptionalStarts = candidatesWithOffers.filter(r => r.offer.exceptional_start);

  const selectedEntry = selectedId
    ? candidatesWithOffers.find(r => r.candidate.id === selectedId) ?? null
    : null;

  return (
    <PageShell
      title="Offers & Final Clearance"
      subtitle="Conditional offers, outstanding conditions, and final pre-start clearance"
      caraContext={{ pageTitle: "Offers & Pre-Start Clearance", sourceType: "staff" }}
      showQuickCreate={false}
      actions={
        <div className="flex items-center gap-2">
          <PrintButton title="Offers & Final Clearance" subtitle="Pre-Start Clearance" targetId="offers-content" />
          <SmartUploadButton variant="inline" label="Upload Offer Letter" uploadContext="Safer Recruitment — offer letter or clearance document upload" />
        </div>
      }
    >
      <div id="offers-content" className="space-y-0">
      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        <Card className="rounded-2xl">
          <CardContent className="pt-4 pb-4">
            <div className="text-2xl font-bold text-blue-600">{stats.conditional}</div>
            <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">Conditional Sent</div>
          </CardContent>
        </Card>
        <Card className="rounded-2xl">
          <CardContent className="pt-4 pb-4">
            <div className="text-2xl font-bold text-emerald-600">{stats.final_clearance}</div>
            <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">Final Clearance</div>
          </CardContent>
        </Card>
        <Card className="rounded-2xl">
          <CardContent className="pt-4 pb-4">
            <div className={cn("text-2xl font-bold", stats.exceptional > 0 ? "text-amber-600" : "text-[var(--cs-text-muted)]")}>
              {stats.exceptional}
            </div>
            <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">Exceptional Starts</div>
          </CardContent>
        </Card>
        <Card className="rounded-2xl">
          <CardContent className="pt-4 pb-4">
            <div className="text-2xl font-bold text-[var(--cs-navy)]">{stats.started}</div>
            <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">Appointed / Started</div>
          </CardContent>
        </Card>
      </div>

      {/* Search */}
      <div className="relative max-w-sm mb-4">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--cs-text-muted)]" />
        <Input
          placeholder="Search candidates by name or role…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-8 h-8 text-xs rounded-lg"
        />
      </div>

      {/* Exceptional starts alert banner */}
      {exceptionalStarts.length > 0 && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 mb-6">
          <div className="flex items-start gap-3">
            <ShieldAlert className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <div className="text-sm font-semibold text-amber-800 mb-2">
                {exceptionalStarts.length} Exceptional Start{exceptionalStarts.length > 1 ? "s" : ""} Active
              </div>
              <div className="space-y-2">
                {exceptionalStarts.map(({ candidate, offer }) => (
                  <div key={candidate.id} className="flex items-center gap-3">
                    <div className="flex-1">
                      <span className="text-xs font-medium text-amber-800">
                        {candidate.first_name} {candidate.last_name}
                      </span>
                      {" "}
                      <span className="text-xs text-amber-700">
                        — Start: {formatDate(offer.proposed_start_date)}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <Badge className={cn(
                        "text-[9px] rounded-full",
                        offer.exceptional_start_risk_mitigation
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-red-100 text-red-700"
                      )}>
                        {offer.exceptional_start_risk_mitigation ? "Mitigation documented" : "Mitigation MISSING"}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {isError && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 flex items-center gap-3 text-red-600 mb-5">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <p className="text-sm">{(error as Error)?.message || "Failed to load data"}</p>
        </div>
      )}

      {/* Table */}
      <Card className="rounded-2xl">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex items-center justify-center py-20 text-[var(--cs-text-muted)]">
              <Loader2 className="h-8 w-8 animate-spin mr-2" />
              <span className="text-sm">Loading offers...</span>
            </div>
          ) : candidatesWithOffers.length === 0 ? (
            <div className="py-12 text-center text-[var(--cs-text-muted)]">
              <Award className="h-10 w-10 mx-auto mb-3 text-slate-200" />
              <div className="text-sm">No offers made yet</div>
              <div className="text-xs mt-1 text-[var(--cs-text-muted)]">Offers are created from the candidate profile</div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--cs-border-subtle)]">
                    <th className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-wide text-[var(--cs-text-muted)]">Candidate</th>
                    <th className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-wide text-[var(--cs-text-muted)]">Stage</th>
                    <th className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-wide text-[var(--cs-text-muted)]">Offer Sent</th>
                    <th className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-wide text-[var(--cs-text-muted)]">Proposed Start</th>
                    <th className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-wide text-[var(--cs-text-muted)]">Status</th>
                    <th className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-wide text-[var(--cs-text-muted)]">Exceptional Start</th>
                    <th className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-wide text-[var(--cs-text-muted)]">Final Clearance</th>
                    <th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {candidatesWithOffers.map(({ candidate, offer }) => (
                    <OfferRow
                      key={candidate.id}
                      candidate={candidate}
                      offer={offer}
                      isSelected={selectedId === candidate.id}
                      onSelect={() => setSelectedId(prev => prev === candidate.id ? null : candidate.id)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Side panel */}
      {selectedEntry && (
        <>
          <div className="fixed inset-0 z-40 bg-black/20" onClick={() => setSelectedId(null)} />
          <ClearancePanel
            candidate={selectedEntry.candidate}
            offer={selectedEntry.offer}
            onClose={() => setSelectedId(null)}
          />
        </>
      )}
      </div>{/* close #offers-content */}
      <CaraPanel
        mode="assist"
        pageContext="Offers & Pre-Start Clearance — conditional offers, clearance checklist, DBS clearance, references cleared, right to work confirmed, start date, induction planning, safer recruitment compliance"
        recordType="staff_training"
        className="mt-6"
      />
    </PageShell>
  );
}
