// ══════════════════════════════════════════════════════════════════════════════
// Cara — REPORT APPROVAL WORKFLOW
//
// Manages the status lifecycle of a child report:
//   draft → pending_review → approved → locked → archived
//                          ↘ rejected (back to draft for edits)
//
// Every transition is checked, stored and audited. One that isn't allowed, or
// that somebody else has already made, is refused in words the screen can show.
//
// Server-side only — never import in client components.
// ══════════════════════════════════════════════════════════════════════════════

import { InputError } from "@/lib/http/input-error";
import { createServerClient } from "@/lib/supabase/server";
import type { ChildReport, ReportStatus } from "@/types/cara-reports";
import { getReport } from "./report-generator";
import { writeCaraAudit } from "@/lib/cara/audit/cara-audit";

import { seedDay } from "@/lib/seed-date";
// ── Valid Transitions ─────────────────────────────────────────────────────

const VALID_TRANSITIONS: Record<ReportStatus, ReportStatus[]> = {
  draft: ["pending_review"],
  pending_review: ["approved", "rejected"],
  approved: ["locked"],
  rejected: ["draft", "pending_review"],
  locked: ["archived"],
  archived: [],
};

/** How to say what somebody tried to do to a report. */
const DONE_TO_IT: Record<ReportStatus, string> = {
  draft: "turned back into a draft", pending_review: "submitted for review", approved: "approved", rejected: "sent back",
  locked: "locked", archived: "archived",
};

async function fetchReport(reportId: string): Promise<ChildReport> {
  const sb = createServerClient();
  if (!sb) return (await getReport(reportId))?.report ?? buildDemoReport(reportId, "draft");

  const { data, error } = await sb.from("child_reports").select("*").eq("id", reportId).maybeSingle();
  if (error) throw error;
  if (!data) throw new InputError("That report can't be found.");
  return data as ChildReport;
}

/** Moves a report on, stores it and audits it. Only from the status it had when it
 *  was read, so two people deciding at once can't overwrite each other. */
async function move(
  report: ChildReport, target: ReportStatus, actor: { userId: string; role?: string }, changes: Omit<Partial<ChildReport>, "created_at">,
  event: { type: string; summary: string; metadata?: Record<string, unknown> },
): Promise<ChildReport> {
  if (!VALID_TRANSITIONS[report.status]?.includes(target)) {
    const now = report.status === "pending_review" ? "waiting for review" : report.status === "draft" ? "a draft" : DONE_TO_IT[report.status];
    throw new InputError(report.status === target ? `This report has already been ${DONE_TO_IT[target]}.` : `This report is ${now}, so it can't be ${DONE_TO_IT[target]}.`);
  }

  const next = { ...changes, status: target, updated_at: new Date().toISOString() };
  const sb = createServerClient();
  if (!sb) return Object.assign(report, next);

  const { data, error } = await sb.from("child_reports").update(next)
    .eq("id", report.id).eq("status", report.status).select("*").maybeSingle();
  if (error) throw error;
  if (!data) throw new InputError("Somebody else has just changed this report. Please open it again.");

  await writeCaraAudit({
    organisationId: report.organisation_id, homeId: report.home_id, childId: report.child_id,
    actorId: actor.userId, actorRole: actor.role, eventType: event.type, entityType: "report", entityId: report.id,
    summary: event.summary, metadata: event.metadata,
  });
  return data as ChildReport;
}

/** Sections Cara said a manager has to write or check, and nobody has yet. */
async function sectionsStillNeeded(reportId: string): Promise<string[]> {
  const full = await getReport(reportId);
  return (full?.sections ?? []).filter((s) => s.evidence_status === "manager_input_required" && !s.manager_edited).map((s) => s.title);
}

// ══════════════════════════════════════════════════════════════════════════════
// SUBMIT FOR REVIEW
// ══════════════════════════════════════════════════════════════════════════════

export async function submitForReview(reportId: string, submittedBy: string, role?: string): Promise<ChildReport> {
  const report = await fetchReport(reportId);
  return move(report, "pending_review", { userId: submittedBy, role }, {}, {
    type: "report_submitted_for_review", summary: `Report "${report.title}" submitted for review`,
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// APPROVE REPORT
// ══════════════════════════════════════════════════════════════════════════════

export async function approveReport(reportId: string, approvedBy: string, reviewNote?: string, role?: string): Promise<ChildReport> {
  const report = await fetchReport(reportId);
  const needed = report.status === "pending_review" ? await sectionsStillNeeded(reportId) : [];
  if (needed.length > 0) {
    throw new InputError(`This report can't be approved until somebody has written: ${needed.join(", ")}.`);
  }
  const now = new Date().toISOString();
  return move(report, "approved", { userId: approvedBy, role }, {
    approved_by: approvedBy, approved_at: now, reviewed_by: approvedBy, reviewed_at: now,
    review_notes: reviewNote?.trim() || null, rejection_reason: null,
  }, {
    type: "report_approved", summary: `Report "${report.title}" approved`, metadata: reviewNote ? { reviewNote } : undefined,
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// REJECT REPORT
// ══════════════════════════════════════════════════════════════════════════════

export async function rejectReport(reportId: string, rejectedBy: string, reason: string, role?: string): Promise<ChildReport> {
  const report = await fetchReport(reportId);
  const why = reason?.trim();
  if (!why) throw new InputError("Please say what needs changing.");
  return move(report, "rejected", { userId: rejectedBy, role }, {
    reviewed_by: rejectedBy, reviewed_at: new Date().toISOString(), rejection_reason: why, approved_by: null, approved_at: null,
  }, { type: "report_rejected", summary: `Report "${report.title}" sent back: ${why}`, metadata: { reason: why } });
}

// ══════════════════════════════════════════════════════════════════════════════
// LOCK REPORT
// ══════════════════════════════════════════════════════════════════════════════

export async function lockReport(reportId: string, lockedBy: string, role?: string): Promise<ChildReport> {
  const report = await fetchReport(reportId);
  return move(report, "locked", { userId: lockedBy, role }, { locked_by: lockedBy, locked_at: new Date().toISOString() }, {
    type: "report_locked", summary: `Report "${report.title}" locked. No further edits are permitted.`,
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// ARCHIVE REPORT
// ══════════════════════════════════════════════════════════════════════════════

export async function archiveReport(reportId: string, archivedBy?: string, role?: string): Promise<ChildReport> {
  const report = await fetchReport(reportId);
  return move(report, "archived", { userId: archivedBy ?? report.locked_by ?? "system", role }, {}, {
    type: "report_archived", summary: `Report "${report.title}" archived.`,
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// DEMO DATA
// ══════════════════════════════════════════════════════════════════════════════

function buildDemoReport(
  reportId: string,
  status: ReportStatus,
  overrides?: Partial<ChildReport>,
): ChildReport {
  const now = new Date().toISOString();

  return {
    id: reportId,
    organisation_id: "demo-org",
    home_id: "demo-home",
    child_id: "demo-child",
    report_type: "weekly_child_report",
    audience: "internal_manager",
    title: "Jayden Mitchell — Weekly Child Report",
    status,
    version: 1,
    parent_report_id: null,
    date_range_start: seedDay(-34),
    date_range_end: seedDay(-28),
    overall_summary: "Jayden has had a broadly positive week.",
    overall_confidence_score: 72,
    risk_tier: "low",
    child_voice_included: true,
    evidence_gap_count: 2,
    agent_run_id: null,
    requested_by: "demo-user",
    generated_at: now,
    reviewed_by: null,
    reviewed_at: null,
    review_notes: null,
    approved_by: null,
    approved_at: null,
    rejection_reason: null,
    locked_by: null,
    locked_at: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}
