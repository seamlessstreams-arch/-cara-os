import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, readDueDate, readPastDate, readTexts, requireDate, requireText, textOf } from "@/lib/recording/read-input";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { generateId, todayStr } from "@/lib/utils";
import type { Reg44Recommendation } from "@/types/extended";

export const dynamic = "force-dynamic";

const PROGRESS = ["outstanding", "in_progress", "completed"] as const;

// GET /api/v1/reg44 → the independent visitor's reports, newest visit first.
export const GET = loading("Regulation 44 visits", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_INSPECTION);
  if (auth instanceof NextResponse) return auth;
  const visits = await dal.reg44VisitReports.findAll();
  return NextResponse.json({ data: [...visits].sort((a, b) => b.visit_date.localeCompare(a.visit_date)) });
});

function readRecommendations(value: unknown): Reg44Recommendation[] {
  return (Array.isArray(value) ? value : []).map((item) => ({
    id: generateId("rec"),
    recommendation: requireText(item?.recommendation, "What the visitor recommended"),
    priority: readChoice(item?.priority, ["low", "medium", "high"] as const, "priority of this recommendation", "medium"),
    rm_response: textOf(item?.rm_response),
    status: "outstanding", evidence_notes: null, completed_at: null,
  }));
}

export const POST = saving("This visit report", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_INSPECTION);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const visit = await dal.reg44VisitReports.create({
    home_id: tenantHomeId(),
    visit_date: readPastDate(requireDate(body.visit_date, "The date of the visit")),
    visitor: requireText(body.visitor, "The visitor's name"),
    duration: textOf(body.duration),
    children_spoken: textOf(body.children_spoken),
    staff_spoken: Math.max(0, Math.round(Number(body.staff_spoken)) || 0),
    records_reviewed: readTexts(body.records_reviewed),
    overall_judgement: textOf(body.overall_judgement),
    strengths: readTexts(body.strengths),
    areas_for_development: readTexts(body.areas_for_development),
    recommendations: readRecommendations(body.recommendations),
    previous_actions_status: textOf(body.previous_actions_status),
    report_sent_to_ofsted: body.report_sent_to_ofsted === true,
    report_sent_date: readDueDate(body.report_sent_date, "The date the report was sent") ?? "",
    notes: textOf(body.notes),
  });
  auditFromRequest(req, { entityType: "reg44_visit", entityId: visit.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: visit }, { status: 201 });
});

// PATCH /api/v1/reg44 { visit_id, recommendation_id, status, evidence_notes? }
export const PATCH = saving("This change", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_INSPECTION);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const visitId = textOf(body.visit_id);
  const recommendationId = textOf(body.recommendation_id);
  const status = readChoice(body.status, PROGRESS, "new status");
  const evidence = textOf(body.evidence_notes);
  const updated = await dal.reg44VisitReports.updateRecommendation(visitId, recommendationId, {
    // Evidence somebody has already written is only replaced by more evidence.
    status, completed_at: status === "completed" ? todayStr() : null, ...(evidence ? { evidence_notes: evidence } : {}),
  });
  if (!updated) return NextResponse.json({ error: "That recommendation no longer exists. Please refresh the page." }, { status: 404 });
  auditFromRequest(req, {
    entityType: "reg44_visit", entityId: visitId, action: "update", performedBy: auth.userId,
    metadata: { recommendation_id: recommendationId, status },
  });
  return NextResponse.json({ data: updated });
});
