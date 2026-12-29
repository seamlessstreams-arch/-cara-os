// ══════════════════════════════════════════════════════════════════════════════
// CARA — A CANDIDATE AS THE RECRUITMENT SCREENS SHOW THEM
// ══════════════════════════════════════════════════════════════════════════════

import { evaluateCandidateRules } from "@/lib/recruitment-rules";
import type { CandidateFile } from "@/lib/safer-recruitment/command-data";
import type { CandidateCheck, CandidateReference, CandidateProfile } from "@/types/recruitment";
import { londonDateStr, todayStr } from "@/lib/utils";

export function checkView(c: CandidateCheck, home_id: string) {
  return {
    id: c.id, candidate_id: c.candidate_id, check_type: c.check_type, status: c.status,
    owner: c.owner_id ?? null,
    requested_date: c.requested_at ?? null, received_date: c.received_at ?? null,
    verified_by: c.verified_by ?? null, verified_at: c.verified_at ?? null,
    expiry_date: c.document_expiry ?? null,
    certificate_number: c.certificate_number ?? null, document_type: c.document_type ?? null,
    concern_flag: c.concern_flag ?? false, concern_notes: c.concern_summary ?? null,
    override_reason: c.override_reason ?? null, override_by: c.overridden_by ?? null, override_at: c.overridden_at ?? null,
    risk_mitigation: c.risk_mitigation ?? null, notes: c.notes ?? null,
    home_id, created_at: c.created_at, updated_at: c.updated_at,
  };
}

export function referenceView(r: CandidateReference, home_id: string) {
  const said = r.structured_response;
  return {
    id: r.id, candidate_id: r.candidate_id,
    referee_name: r.referee_name, referee_org: r.organisation_name || null, referee_role: r.referee_role ?? null,
    referee_email: r.email ?? null, referee_phone: r.phone ?? null,
    relationship: r.relationship_to_candidate, is_most_recent_employer: r.is_most_recent_employer ?? false,
    status: r.status, requested_date: r.requested_at ?? null, received_date: r.received_at ?? null,
    employment_dates_confirmed: said?.dates_of_employment_confirmed ?? null,
    role_confirmed: said?.role_confirmed ?? null,
    performance_rating: said?.performance_rating ?? null,
    safeguarding_concerns: said?.safeguarding_concerns ?? null,
    safeguarding_detail: said?.safeguarding_detail ?? null,
    would_re_employ: said?.would_re_employ ?? null,
    would_re_employ_reason: said?.additional_comments ?? null,
    discrepancy_flag: r.discrepancy_flag ?? false, discrepancy_notes: r.discrepancy_notes ?? null,
    home_id, created_at: r.created_at, updated_at: r.updated_at,
  };
}

export function roleAppliedFor(profile: CandidateProfile, vacancy: { title: string } | null): string {
  return vacancy?.title ?? (profile.role_applied || "Role not recorded");
}

export function candidateRules({ profile, checks, references, gaps, offer }: CandidateFile, stage = profile.current_stage) {
  return evaluateCandidateRules({ ...profile, current_stage: stage }, checks, references, gaps, offer);
}

const daysSince = (stamp: string) =>
  Math.max(0, Math.floor((Date.parse(todayStr()) - Date.parse(londonDateStr(new Date(stamp)))) / 86_400_000));

export function candidateView(file: CandidateFile) {
  const { profile, vacancy, checks, references, employment_history, gaps, interviews, offer, audit } = file;
  const home_id = profile.home_id;
  const role_applied = roleAppliedFor(profile, vacancy);
  const rules = candidateRules(file);
  const required = checks.filter((c) => c.required);
  const passed = required.filter((c) => c.status === "verified" || c.status === "override_approved");

  return {
    id: profile.id,
    first_name: profile.first_name,
    last_name: profile.last_name,
    email: profile.email,
    phone: profile.phone ?? null,
    role_applied,
    stage: profile.current_stage,
    source: profile.source ?? null,
    cv_url: profile.cv_url ?? null,
    compliance_score: required.length > 0 ? Math.round((passed.length / required.length) * 100) : 0,
    risk_level: profile.risk_level,
    days_in_stage: daysSince(profile.updated_at),
    days_total: daysSince(profile.created_at),
    manager_assigned: profile.assigned_manager_id ?? null,
    interview_date: interviews[0]?.scheduled_at ?? null,
    interview_notes: null,
    offer_date: offer?.conditional_offer_sent_at ?? null,
    start_date: offer?.proposed_start_date ?? null,
    notes: profile.notes ?? null,
    blocker_summary: rules.blockers.map((b) => b.message),
    next_actions: rules.auto_tasks.map((t) => t.title),
    checks: checks.map((c) => checkView(c, home_id)),
    references: references.map((r) => referenceView(r, home_id)),
    employment_history: employment_history.map((h) => ({
      id: h.id, candidate_id: h.candidate_id,
      employer: h.employer_name, role_title: h.role_title,
      start_date: h.start_date, end_date: h.end_date ?? null,
      is_current: !h.end_date, reason_for_leaving: h.reason_for_leaving ?? null,
      verified: h.verified, verified_by: h.verified_by ?? null, verified_at: h.verified_at ?? null,
      notes: h.notes ?? null, home_id, created_at: h.created_at,
    })),
    employment_gaps: gaps.map((g) => ({
      id: g.id, candidate_id: g.candidate_id,
      gap_start: g.gap_start, gap_end: g.gap_end, gap_days: g.gap_days,
      explanation: g.explanation_text ?? null,
      review_status: g.status === "satisfactory" ? "satisfactory"
        : g.status === "unsatisfactory" || g.status === "escalated" ? "concern"
        : "unreviewed",
      reviewed_by: g.reviewed_by ?? null, reviewed_at: g.reviewed_at ?? null, home_id,
    })),
    interviews: interviews.map((i) => ({
      id: i.id, candidate_id: i.candidate_id,
      scheduled_at: i.scheduled_at, mode: i.mode, location: i.location ?? null,
      status: i.completed_at ? "completed" : "scheduled",
      panel_members: i.panel.map((p) => p.staff_id),
      safer_recruitment_trained: i.panel.some((p) => p.safer_recruitment_trained),
      recommendation: i.recommendation
        ? (["strongly_recommend", "recommend"].includes(i.recommendation) ? "proceed"
          : i.recommendation === "do_not_recommend" ? "decline" : "hold")
        : null,
      overall_score: null, scores_by_category: null,
      notes: i.rationale ?? null, home_id, created_at: i.created_at,
    })),
    offer: offer && {
      id: offer.id, candidate_id: offer.candidate_id,
      status: ["conditional_sent", "conditional_accepted"].includes(offer.status) ? "conditional"
        : ["final_sent", "final_accepted"].includes(offer.status) ? "unconditional"
        : offer.status === "withdrawn" ? "withdrawn" : "not_made",
      offer_date: offer.conditional_offer_sent_at ?? null,
      proposed_start_date: offer.proposed_start_date ?? null,
      role_title: role_applied, salary: offer.salary ?? null, hours_per_week: offer.hours ?? null,
      exceptional_start: offer.exceptional_start,
      exceptional_start_risk_mitigation: offer.exceptional_start_risk_mitigation ?? null,
      final_clearance_given: !!offer.final_clearance_completed_at,
      final_clearance_date: offer.final_clearance_completed_at ?? null,
      final_clearance_by: offer.final_clearance_by ?? null,
      contract_generated: false, contract_generated_at: null,
      home_id, created_at: offer.created_at,
    },
    audit: audit.map((a) => ({
      id: a.id, candidate_id: a.candidate_id ?? profile.id,
      event_type: a.event_type, actor: a.actor_id,
      summary: a.notes ?? `${a.event_type.replace(/_/g, " ")} recorded`,
      changes: null, performed_at: a.created_at, home_id,
    })),
    home_id,
    created_at: profile.created_at,
    updated_at: profile.updated_at,
    created_by: profile.created_by,
    updated_by: profile.created_by,
  };
}
