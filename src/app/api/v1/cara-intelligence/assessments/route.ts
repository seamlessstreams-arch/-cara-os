import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { homeFor } from "@/lib/supabase/tenant";
import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity, assertChildHomeAccess } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";
import type { CaraAssessment, CaraAssessmentType, CaraRiskLevel, CaraConfidenceLevel, CaraAssessmentStatus } from "@/types/extended";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId = searchParams.get("child_id");

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const denied = assertChildHomeAccess(identity, childId);
  if (denied) return denied;
  const homeId = homeFor(searchParams.get("home_id"));

  let results: CaraAssessment[];

  if (childId) {
    results = await intelligenceDal.caraAssessments.findByChild(childId);
  } else {
    results = await intelligenceDal.caraAssessments.findAll(homeId);
  }

  return NextResponse.json({
    data: results,
    meta: { total: results.length },
  });
}

export const POST = saving("This assessment", async (req: NextRequest) => {

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data as Partial<CaraAssessment>;

  const required = ["child_id", "assessment_type", "ai_generated_text"] as const;
  for (const field of required) {
    if (!body[field]) {
      return NextResponse.json({ error: `Missing required field: ${field}` }, { status: 400 });
    }
  }

  const validTypes: CaraAssessmentType[] = ["situation_review", "pattern_scan", "safeguarding_scan", "reflective_debrief"];
  if (!validTypes.includes(body.assessment_type as CaraAssessmentType)) {
    return NextResponse.json({ error: `assessment_type must be one of: ${validTypes.join(", ")}` }, { status: 400 });
  }

  const assessment = await intelligenceDal.caraAssessments.create({
    home_id: homeFor(body.home_id),
    child_id: body.child_id!,
    source_record_type: body.source_record_type,
    source_record_id: body.source_record_id,
    assessment_type: body.assessment_type as CaraAssessmentType,
    situation_summary: body.situation_summary,
    risk_level: (body.risk_level as CaraRiskLevel) ?? "not_identified",
    safeguarding_flags: body.safeguarding_flags ?? [],
    protective_factors: body.protective_factors ?? [],
    emotional_needs: body.emotional_needs ?? [],
    suggested_actions: body.suggested_actions ?? [],
    confidence_level: (body.confidence_level as CaraConfidenceLevel) ?? "needs_human_review",
    ai_generated_text: body.ai_generated_text!,
    human_reviewed_text: body.human_reviewed_text,
    status: (body.status as CaraAssessmentStatus) ?? "draft",
    created_by: identity.userId,
    reviewed_by: body.reviewed_by,
    approved_by: body.approved_by,
    reviewed_at: body.reviewed_at,
    approved_at: body.approved_at,
  });

  await intelligenceDal.caraAuditTrail.create({
    home_id: assessment.home_id,
    user_id: assessment.created_by,
    child_id: assessment.child_id,
    action_type: "cara_assessment_created",
    source_table: "cara_assessments",
    source_id: assessment.id,
  });

  return NextResponse.json({ data: assessment }, { status: 201 });
});
