import { readJsonBody } from "@/lib/http/read-json";
import { homeFor } from "@/lib/supabase/tenant";
import { loading, saving } from "@/lib/http/storage-error";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { readDevelopmentPlan } from "@/lib/recording/workforce";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";

export const GET = loading("Development plans", async (req: NextRequest) => {
  const { searchParams } = new URL(req.url);
  const staffId = searchParams.get("staff_id");
  const status = searchParams.get("status");

  let results = await dal.developmentPlans.findAll();
  if (staffId) results = await dal.developmentPlans.findByStaff(staffId);
  if (status) results = results.filter((p) => p.status === status);

  return NextResponse.json({
    data: results.sort((a, b) => b.created_at.localeCompare(a.created_at)),
    meta: { total: results.length, active: results.filter((p) => p.status === "active").length },
  });
});

export const POST = saving("This development plan", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_SUPERVISION);
  if (auth instanceof NextResponse) return auth;
  const sent = await readJsonBody(req);
  if (!sent.ok) return sent.response;
  const plan = await dal.developmentPlans.create({
    ...(await readDevelopmentPlan(sent.data)),
    home_id: homeFor(sent.data.home_id),
    created_by: auth.userId,
  });
  auditFromRequest(req, { entityType: "development_plan", entityId: plan.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: plan }, { status: 201 });
});
