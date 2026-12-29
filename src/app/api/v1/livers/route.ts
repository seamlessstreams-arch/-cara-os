import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { getRequestIdentity } from "@/lib/auth-guard";
import { homeFor } from "@/lib/supabase/tenant";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";
import type { LiversAnalysis } from "@/types/extended";
import { canPerformLiversAction, resolveLiversRole } from "@/lib/livers-access";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId = searchParams.get("child_id");
  const homeId = homeFor(searchParams.get("home_id"));

  const results = childId
    ? await intelligenceDal.liversAnalyses.findByChild(childId)
    : await intelligenceDal.liversAnalyses.findAll(homeId);

  return NextResponse.json({ data: results, meta: { total: results.length } });
}

export const POST = saving("This analysis", async (req: NextRequest) => {
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data as Partial<LiversAnalysis> & { user_role?: string };
  // Practice record: author is the authenticated caller; an unresolved live
  // session records unattributed ('') rather than blocking or guessing.
  const __identity = await getRequestIdentity(req);
  const recordedBy = __identity instanceof NextResponse ? "" : __identity.userId;
  const role = await resolveLiversRole(req, body.user_role);

  if (!canPerformLiversAction(role, "analysis:create")) {
    return NextResponse.json({ error: "Forbidden for your role" }, { status: 403 });
  }

  if (!body.child_id) {
    return NextResponse.json({ error: "child_id is required" }, { status: 400 });
  }

  const record = await intelligenceDal.liversAnalyses.create({
    home_id: homeFor(body.home_id),
    child_id: body.child_id,
    linked_record_id: body.linked_record_id,
    linked_record_type: body.linked_record_type,
    lived_experience_summary: body.lived_experience_summary,
    immediate_cumulative_risk: body.immediate_cumulative_risk,
    risk_pattern: body.risk_pattern,
    viability_of_change: body.viability_of_change,
    viability_rating: body.viability_rating,
    environment_system_forces: body.environment_system_forces,
    relational_psychological_drivers: body.relational_psychological_drivers,
    sustainability_independence_safety: body.sustainability_independence_safety,
    sustainability_rating: body.sustainability_rating,
    cara_summary: body.cara_summary,
    cara_confidence: body.cara_confidence,
    recommended_intervention_type: body.recommended_intervention_type,
    escalation_required: body.escalation_required ?? false,
    escalation_actions: body.escalation_actions ?? [],
    management_oversight: body.management_oversight,
    quality_check_passed: body.quality_check_passed ?? false,
    quality_check_notes: body.quality_check_notes,
    status: body.status ?? "draft",
    review_date: body.review_date,
    created_by: recordedBy,
    reviewed_by: body.reviewed_by,
    approved_by: body.approved_by,
    reviewed_at: body.reviewed_at,
    approved_at: body.approved_at,
  });

  return NextResponse.json({ data: record }, { status: 201 });
});
