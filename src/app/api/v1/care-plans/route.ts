import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { homeFor } from "@/lib/supabase/tenant";
import { requireFields } from "@/lib/http/require-fields";
import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity, assertChildHomeAccess } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { todayStr } from "@/lib/utils";
import { auditFromRequest } from "@/lib/audit/audit-recorder";

export async function GET(req: NextRequest) {
  const homeId  = homeFor(req.nextUrl.searchParams.get("home_id"));
  const childId = req.nextUrl.searchParams.get("child_id");

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const denied = assertChildHomeAccess(identity, childId);
  if (denied) return denied;

  if (childId) {
    const plan = await intelligenceDal.carePlans.findByChild(childId);
    if (!plan) return NextResponse.json({ data: null });
    return NextResponse.json({ data: plan });
  }

  const plans = await intelligenceDal.carePlans.findAll(homeId);

  // Headline counts must reflect LIVE plans only. An archived plan (child
  // discharged, or a superseded version) keeps its old next_lac_review date —
  // by definition in the past — so counting it produced a phantom statutory
  // breach that could never be cleared. Mirrors the service-layer convention
  // (care-planning-service.ts excludes "archived").
  const livePlans = plans.filter((p) => p.status !== "archived");

  const attentionCount = livePlans.reduce(
    (n, p) => n + p.goals.filter((g) => g.status === "attention_needed").length,
    0,
  );
  const lacOverdue = livePlans.filter((p) => {
    if (!p.next_lac_review) return false;
    return new Date(p.next_lac_review) < new Date();
  }).length;

  return NextResponse.json({
    data: plans,
    meta: { total: plans.length, attention_needed: attentionCount, lac_overdue: lacOverdue },
  });
}

export const POST = saving("This care plan", async (req: NextRequest) => {
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;

  const missing = requireFields(body, ["child_id"]);
  if (missing) return missing;
  // Author is the authenticated caller — a care plan is a formal record, so
  // reject an unresolved session rather than attribute it to a seed default.
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const record = await intelligenceDal.carePlans.create({
    home_id:                   homeFor(body.home_id),
    child_id:                  body.child_id ?? "",
    version:                   body.version ?? 1,
    status:                    "active",
    placement_start:           body.placement_start ?? todayStr(),
    current_placement_type:    body.current_placement_type ?? "Full-time residential",
    legal_status:              body.legal_status ?? "",
    goals:                     body.goals ?? [],
    last_lac_review:           body.last_lac_review ?? null,
    next_lac_review:           body.next_lac_review ?? null,
    lac_review_frequency_months: body.lac_review_frequency_months ?? 6,
    keyworker_id:              body.keyworker_id ?? null,
    rm_id:                     body.rm_id ?? null,
    rm_sign_off_date:          null,
    rm_sign_off_by:            null,
    strengths_summary:         null,
    concerns_summary:          null,
    cara_overview:             null,
    created_by:                identity.userId,
  });
  auditFromRequest(req, { entityType: "care_plan", entityId: record.id, action: "create", performedBy: identity.userId, after: { ...record } });
  return NextResponse.json({ data: record }, { status: 201 });
});
