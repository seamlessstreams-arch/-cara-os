import { readJsonBody } from "@/lib/http/read-json";
import { homeFor } from "@/lib/supabase/tenant";
import { loading, saving } from "@/lib/http/storage-error";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { readQualification } from "@/lib/recording/workforce";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db";

export const GET = loading("Qualifications", async (req: NextRequest) => {
  const { searchParams } = new URL(req.url);
  const staffId = searchParams.get("staff_id");
  const expiring = searchParams.get("expiring_days");

  if (staffId) {
    const results = await dal.qualifications.findByStaff(staffId);
    return NextResponse.json({ data: results, meta: { total: results.length } });
  }

  if (expiring) {
    const results = await dal.qualifications.findExpiring(parseInt(expiring));
    return NextResponse.json({ data: results, meta: { total: results.length } });
  }

  const results = await dal.qualifications.findAll();
  return NextResponse.json({
    data: results,
    meta: {
      total: results.length,
      not_started: results.filter((q) => q.status === "not_started").length,
      in_progress: results.filter((q) => q.status === "in_progress").length,
      expired: results.filter((q) => q.status === "expired").length,
    },
  });
});

export const POST = saving("This qualification", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_TRAINING);
  if (auth instanceof NextResponse) return auth;
  const sent = await readJsonBody(req);
  if (!sent.ok) return sent.response;
  const qualification = await dal.qualifications.create({
    ...(await readQualification(sent.data)),
    home_id: homeFor(sent.data.home_id),
    created_by: auth.userId,
  });
  auditFromRequest(req, { entityType: "qualification", entityId: qualification.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: qualification }, { status: 201 });
});
