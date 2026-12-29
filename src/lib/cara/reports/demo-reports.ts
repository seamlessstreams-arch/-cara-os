// ─────────────────────────────────────────────────────────────────────────────
// Cara's reports in the demo, which has no database: a report lasts until the
// demo restarts. A live home's reports are in its database and never come here.
// ─────────────────────────────────────────────────────────────────────────────

import { seedDay } from "@/lib/seed-date";
import type { ChildReport, ChildReportAction, ChildReportEvidence, ChildReportSection } from "@/types/cara-reports";

export interface FullReport {
  report: ChildReport;
  sections: ChildReportSection[];
  evidence: ChildReportEvidence[];
  /** Cara's suggested follow-ups, once somebody has opened them. */
  actions?: ChildReportAction[];
}

// On globalThis because each route is bundled with its own copy of this module.
const shared = globalThis as typeof globalThis & { __caraDemoReports?: Map<string, FullReport> };
const kept = (shared.__caraDemoReports ??= new Map());

export const keepDemoReport = (full: FullReport): void => {
  kept.set(full.report.id, full);
};

export const keptDemoReport = (id: string): FullReport | null => kept.get(id) ?? null;

const sample = (id: string, childId: string, own: Partial<ChildReport>): ChildReport => {
  const now = new Date().toISOString();
  return {
    id, organisation_id: "demo-org", home_id: "demo-home", child_id: childId, report_type: "weekly_child_report",
    audience: "internal_manager", title: "", status: "draft", version: 1, parent_report_id: null,
    date_range_start: seedDay(-34), date_range_end: seedDay(-28), overall_summary: null, overall_confidence_score: null,
    risk_tier: "low", child_voice_included: true, evidence_gap_count: 0, agent_run_id: null, requested_by: "demo-user",
    generated_at: now, reviewed_by: null, reviewed_at: null, review_notes: null, approved_by: null, approved_at: null,
    rejection_reason: null, locked_by: null, locked_at: null, created_at: now, updated_at: now, ...own,
  };
};

/** What the demo's list opens with, newest first, after any report made since. */
export function demoReportList(): ChildReport[] {
  const now = new Date().toISOString();
  const samples = [
    sample("demo-report-1", "demo-child-1", {
      title: "Jayden Mitchell — Weekly Child Report", overall_confidence_score: 72, evidence_gap_count: 2,
      overall_summary: "Jayden has had a broadly positive week with engagement in routines and activities.",
    }),
    sample("demo-report-2", "demo-child-2", {
      title: "Mia Thompson — Weekly Child Report", status: "pending_review", overall_confidence_score: 65,
      risk_tier: "medium", child_voice_included: false, evidence_gap_count: 4,
      overall_summary: "Mia has had a mixed week. Good engagement with education but some difficulties at home.",
    }),
    sample("demo-report-3", "demo-child-1", {
      title: "Jayden Mitchell — Monthly Progress Summary", report_type: "monthly_progress_summary", audience: "social_worker",
      status: "approved", date_range_start: seedDay(-68), date_range_end: seedDay(-39), overall_confidence_score: 80,
      evidence_gap_count: 1, overall_summary: "Jayden has made steady progress across all areas during April.",
      reviewed_by: "demo-manager", reviewed_at: now, review_notes: "Well-evidenced report.",
      approved_by: "demo-manager", approved_at: now,
    }),
  ];
  return [...[...kept.values()].reverse().map((full) => full.report), ...samples.filter((report) => !kept.has(report.id))];
}
