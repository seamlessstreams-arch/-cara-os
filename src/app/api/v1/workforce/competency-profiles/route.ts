import { readJsonBody } from "@/lib/http/read-json";
import { homeFor } from "@/lib/supabase/tenant";
import { requireFields } from "@/lib/http/require-fields";
import { loading, saving } from "@/lib/http/storage-error";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";

export const GET = loading("Competency profiles", async (req: NextRequest) => {
  const { searchParams } = new URL(req.url);
  const staffId = searchParams.get("staff_id");
  const asked = searchParams.get("home_id");

  let results = await dal.competencyProfiles.findAll();
  if (staffId) {
    const single = await dal.competencyProfiles.findByStaff(staffId);
    return NextResponse.json({ data: single ?? null });
  }
  if (asked) results = results.filter((p) => p.home_id === homeFor(asked));

  return NextResponse.json({
    data: results,
    meta: {
      total: results.length,
      avg_readiness: results.length
        ? Math.round(results.reduce((s, p) => s + p.overall_readiness_score, 0) / results.length)
        : 0,
    },
  });
});

export const POST = saving("This competency profile", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_SUPERVISION);
  if (auth instanceof NextResponse) return auth;
  const sent = await readJsonBody(req);
  if (!sent.ok) return sent.response;
  const body = sent.data;
  const missing = requireFields(body, ["staff_id", "current_stage"]);
  if (missing) return missing;
  const profile = await dal.competencyProfiles.create({
    ...body,
    home_id: homeFor(body.home_id),
    domain_scores: body.domain_scores ?? [],
    strengths: body.strengths ?? [],
    development_areas: body.development_areas ?? [],
  });
  auditFromRequest(req, { entityType: "competency_profile", entityId: profile.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: profile }, { status: 201 });
});
