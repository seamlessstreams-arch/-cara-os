// ══════════════════════════════════════════════════════════════════════════════
// POST /api/cara/practice-intelligence/threshold
//
// Supports a manager's safeguarding-threshold consultation. Cara structures the
// thinking and drafts the formulation — it does NOT make the statutory decision.
// Role-gated via cara.analyse_risk. Persists a consultation record (audit trail).
// ══════════════════════════════════════════════════════════════════════════════

import { saveFailure } from "@/lib/http/storage-error";
import { dal } from "@/lib/db";
import { NextResponse, type NextRequest } from "next/server";
import { analyzePractice } from "@/lib/cara-practice/cara-practice-engine";
import { getRequestIdentity } from "@/lib/auth-guard";
import { appRoleToCaraRole, checkCaraAccess } from "@/lib/cara/cara-permissions";
import { readJsonBody } from "@/lib/http/read-json";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    return await record(req);
  } catch (err) {
    return saveFailure("This threshold consultation", err);
  }
}

async function record(req: NextRequest) {
  let body: { childId?: string; concern?: string; context?: Record<string, unknown>; homeId?: string; tenantId?: string; persist?: boolean };
  try {
    const __parsed = await readJsonBody(req);
    if (!__parsed.ok) return __parsed.response;
    body = __parsed.data;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof body?.concern !== "string" || body.concern.trim().length === 0) {
    return NextResponse.json({ error: "`concern` is required" }, { status: 400 });
  }

  // Session identity in activated mode (401 without one); header only in demo.
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const { userId, role: appRole } = identity;
  // Activated mode: the home is the session's, whatever the body says.
  if (identity.homeId) body.homeId = identity.homeId;
  const caraRole = appRoleToCaraRole(appRole);
  const decision = checkCaraAccess(
    { userId, role: caraRole, homeId: body.homeId, staffSelfId: userId },
    { permission: "cara.analyse_risk", homeId: body.homeId, childId: body.childId, isSafeguardingSensitive: true },
  );
  if (!decision.allowed) {
    return NextResponse.json({ error: decision.reason ?? "Not permitted" }, { status: 403 });
  }

  const output = analyzePractice({
    text: body.concern,
    sourceType: "safeguarding_concern",
    assessmentType: "threshold",
    childId: body.childId ?? null,
    homeId: body.homeId ?? null,
    tenantId: body.tenantId ?? null,
  });

  const t = output.threshold;
  let consultationId: string | null = null;
  if (body.persist !== false && body.childId) {
    const rec = await dal.caraThresholdConsultations.create({
      tenant_id: body.tenantId ?? null,
      child_id: body.childId,
      concern_type: "safeguarding",
      source_type: "safeguarding_concern",
      source_id: null,
      child_lived_experience: t?.childLivedExperience ?? "",
      evidence_and_harm_analysis: t?.evidenceAndHarm ?? "",
      family_functioning_parental_capacity: "<manager to complete — parental capacity and family functioning>",
      threshold_and_escalation_analysis: t?.managerSummary ?? output.summary,
      decision_rationale: "<manager to complete — Cara does not make the statutory decision>",
      recommended_next_step: output.recommendations.map((r) => r.title).join("; ") || "Complete a threshold consultation",
      reasonable_cause_to_suspect_significant_harm: null,
      strategy_discussion_recommended: t?.strategyDiscussionRecommended ?? false,
      lado_consultation_recommended: t?.ladoConsultationRecommended ?? false,
      emergency_action_recommended: t?.emergencyActionRecommended ?? false,
      cara_summary: output.summary,
      manager_decision: null,
      manager_rationale: null,
      created_by: userId,
    });
    consultationId = rec.id;
  }

  return NextResponse.json({
    data: {
      consultationId,
      summary: output.summary,
      threshold: output.threshold,
      flags: output.flags,
      questions: output.questions.filter((q) => q.domain === "threshold" || q.domain === "livers"),
      recommendations: output.recommendations,
      requiresManagerReview: output.requiresManagerReview,
      requiresRiReview: output.requiresRiReview,
      highestSeverity: output.highestSeverity,
      note: "Cara structures the consultation and drafts the formulation. The manager makes the statutory decision.",
      meta: { engine: "cara-practice-threshold", version: "1.0.0", ranBy: userId, role: caraRole },
    },
  });
}
