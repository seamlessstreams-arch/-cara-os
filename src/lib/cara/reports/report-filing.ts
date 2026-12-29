// ══════════════════════════════════════════════════════════════════════════════
// Cara — REPORT FILING INTEGRATION
//
// Bridges Cara Reports to the existing Filing Cabinet system. When a report
// is locked, this service creates a filing record in the correct location
// within Cara's filing cabinet hierarchy.
//
// Filing paths follow the pattern:
//   young-people/{child_id}/cara-reports/{report_type}/{date}
//
// Server-side only — never import in client components.
// ══════════════════════════════════════════════════════════════════════════════

import { InputError } from "@/lib/http/input-error";
import { staffName } from "@/lib/staffing/staff-name";
import { createServerClient } from "@/lib/supabase/server";
import type { ChildReport, ReportType } from "@/types/cara-reports";
import { REPORT_TYPE_LABELS } from "@/types/cara-reports";
import { writeCaraAudit } from "@/lib/cara/audit/cara-audit";
import { todayStr } from "@/lib/utils";
import { keptDemoReport } from "./demo-reports";

// ── Filing Path Templates ──────────────────────────────────────────────────

const REPORT_FILING_PATHS: Record<ReportType, string> = {
  weekly_child_report: "young-people/{child_id}/cara-reports/weekly/{date}",
  child_review_report: "young-people/{child_id}/cara-reports/reviews/{date}",
  social_worker_update: "young-people/{child_id}/social-worker-updates/{date}",
  monthly_progress_summary: "young-people/{child_id}/cara-reports/monthly/{date}",
  risk_review_report: "young-people/{child_id}/risk-assessments/{date}",
  keywork_progress_report: "young-people/{child_id}/cara-reports/keywork/{date}",
  placement_stability_report: "young-people/{child_id}/cara-reports/placement/{date}",
  education_health_summary: "young-people/{child_id}/cara-reports/education-health/{date}",
  end_of_placement_transition_report: "young-people/{child_id}/cara-reports/transition/{date}",
};

// ── Build Filing Path ──────────────────────────────────────────────────────

export function buildReportFilingPath(report: ChildReport): string {
  const template = REPORT_FILING_PATHS[report.report_type]
    ?? "young-people/{child_id}/cara-reports/other/{date}";

  const date = (report.locked_at ?? report.created_at).slice(0, 10);

  return template
    .replace("{child_id}", report.child_id)
    .replace("{date}", date);
}

// ── File a Locked Report ───────────────────────────────────────────────────

export interface ReportFilingResult {
  success: boolean;
  filingPath: string | null;
  documentId: string | null;
}

/** Puts a locked report in the filing cabinet, once however often it is asked. */
export async function fileLockedReport(reportId: string, filedBy?: string): Promise<ReportFilingResult> {
  const sb = createServerClient();
  if (!sb) {
    // Demo mode — return a simulated filing result
    const documentId = `doc-demo-${Date.now()}`;
    const kept = keptDemoReport(reportId);
    if (kept) kept.report.filed_document_id = documentId;
    return { success: true, filingPath: `young-people/demo-child/cara-reports/weekly/${todayStr()}`, documentId };
  }

  const { data, error } = await sb.from("child_reports").select("*").eq("id", reportId).maybeSingle();
  if (error) throw error;
  if (!data) throw new InputError("That report can't be found.");
  if (data.status !== "locked" && data.status !== "archived") {
    throw new InputError("Only a locked report can be filed. Please lock it first.");
  }

  const report = data as ChildReport;
  const filingPath = buildReportFilingPath(report);
  if (data.filed_document_id) return { success: true, filingPath, documentId: data.filed_document_id };

  const approvedBy = report.approved_by ? await staffName(report.approved_by) : "a manager";
  const { data: doc, error: refused } = await sb.from("documents")
    .insert({
      home_id: report.home_id,
      title: report.title,
      description: `${REPORT_TYPE_LABELS[report.report_type] ?? report.report_type} covering ${report.date_range_start} to ${report.date_range_end}. Written with Cara and approved by ${approvedBy}.`,
      // A filed report is the report itself, not an uploaded copy: opening it goes
      // to the report, and size 0 marks "no file".
      file_url: `/cara/reports/${reportId}`,
      file_name: report.title,
      file_size: 0,
      mime_type: null,
      version: 1,
      previous_version_id: null,
      requires_read_sign: false,
      // The database has no document type for these, so the tag says what it is.
      category: "other",
      linked_child_id: report.child_id,
      linked_staff_id: null,
      linked_incident_id: null,
      expiry_date: null,
      tags: ["cara_report", `source:child_reports/${reportId}`],
      created_by: filedBy ?? report.locked_by ?? report.requested_by,
    })
    .select("id")
    .single();
  if (refused) throw refused;

  // Until this is on the report, filing it again would make a second copy.
  const { error: unlinked } = await sb.from("child_reports").update({ filed_document_id: doc.id }).eq("id", reportId);
  if (unlinked) {
    await sb.from("documents").delete().eq("id", doc.id);
    throw unlinked;
  }

  await writeCaraAudit({
    organisationId: report.organisation_id,
    homeId: report.home_id,
    childId: report.child_id,
    actorId: filedBy ?? report.locked_by ?? "system",
    eventType: "report_filed",
    entityType: "report",
    entityId: reportId,
    summary: `Report "${report.title}" filed to ${filingPath}`,
    metadata: { documentId: doc.id, filingPath },
  });

  return { success: true, filingPath, documentId: doc.id };
}

// ── Get Filing Path (preview) ──────────────────────────────────────────────

export function previewFilingPath(report: ChildReport): string {
  return buildReportFilingPath(report);
}
