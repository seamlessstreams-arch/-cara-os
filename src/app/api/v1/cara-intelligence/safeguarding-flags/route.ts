import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { homeFor } from "@/lib/supabase/tenant";
import { getRequestIdentity, assertChildHomeAccess } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";
import type { CaraSafeguardingFlag, SafeguardingFlagType, SafeguardingFlagSeverity, SafeguardingFlagStatus } from "@/types/extended";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId = searchParams.get("child_id");

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const denied = assertChildHomeAccess(identity, childId);
  if (denied) return denied;
  const homeId  = homeFor(searchParams.get("home_id"));
  const status  = searchParams.get("status");

  let results = childId
    ? await intelligenceDal.caraSafeguardingFlags.findByChild(childId)
    : await intelligenceDal.caraSafeguardingFlags.findAll(homeId);

  if (status) results = results.filter((f) => f.status === status);

  const open     = results.filter((f) => f.status === "open").length;
  const critical = results.filter((f) => f.severity === "critical").length;

  return NextResponse.json({ data: results, meta: { total: results.length, open, critical } });
}

export const POST = saving("This safeguarding flag", async (req: NextRequest) => {

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  let body: Partial<CaraSafeguardingFlag>;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }

  const required = ["child_id","flag_type","severity","description","recommended_action"] as const;
  for (const field of required) {
    if (!body[field]) return NextResponse.json({ error: `Missing required field: ${field}` }, { status: 400 });
  }

  const flag = await intelligenceDal.caraSafeguardingFlags.create({
    home_id:            homeFor(body.home_id),
    child_id:           body.child_id!,
    source_type:        body.source_type,
    source_id:          body.source_id,
    flag_type:          body.flag_type as SafeguardingFlagType,
    severity:           body.severity as SafeguardingFlagSeverity,
    description:        body.description!,
    recommended_action: body.recommended_action!,
    reviewed_by:        body.reviewed_by,
    review_outcome:     body.review_outcome,
    status:             (body.status as SafeguardingFlagStatus) ?? "open",
    reviewed_at:        body.reviewed_at,
  });

  // Audit trail
  await intelligenceDal.caraAuditTrail.create({
    home_id:      flag.home_id,
    user_id:      identity.userId,
    child_id:     flag.child_id,
    action_type:  "safeguarding_flag_raised",
    source_table: "cara_safeguarding_flags",
    source_id:    flag.id,
  });

  // Auto-generate management oversight recommendation
  await intelligenceDal.caraRecommendations.create({
    home_id:             flag.home_id,
    child_id:            flag.child_id,
    source_type:         "cara_safeguarding_flag",
    source_id:           flag.id,
    recommendation_type: "management_oversight",
    title:               `Manager review required: ${flag.flag_type.replace(/_/g, " ")}`,
    reason:              `A ${flag.severity} severity safeguarding flag has been raised. Manager oversight is required.`,
    priority:            flag.severity === "critical" ? "urgent" : flag.severity === "high" ? "high" : "medium",
    assigned_role:       "registered_manager",
    task_created:        false,
    status:              "pending",
  });

  return NextResponse.json({ data: flag }, { status: 201 });
});
