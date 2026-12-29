import { readJsonBody } from "@/lib/http/read-json";
import { homeFor } from "@/lib/supabase/tenant";
import { loading, saving } from "@/lib/http/storage-error";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { readInduction } from "@/lib/recording/workforce";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db";

export const GET = loading("Inductions", async (req: NextRequest) => {
  const { searchParams } = new URL(req.url);
  const staffId = searchParams.get("staff_id");
  const status = searchParams.get("status");

  if (staffId) {
    const record = await dal.inductionRecords.findByStaff(staffId);
    return NextResponse.json({ data: record ?? null });
  }

  let results = await dal.inductionRecords.findAll();
  if (status) results = await dal.inductionRecords.findByStatus(status);

  return NextResponse.json({
    data: results,
    meta: { total: results.length, in_progress: results.filter((r) => r.overall_status === "in_progress").length },
  });
});

export const POST = saving("This induction", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_SUPERVISION);
  if (auth instanceof NextResponse) return auth;
  const sent = await readJsonBody(req);
  if (!sent.ok) return sent.response;
  const induction = await dal.inductionRecords.create({
    ...(await readInduction(sent.data)),
    home_id: homeFor(sent.data.home_id),
    created_by: auth.userId,
  });
  auditFromRequest(req, { entityType: "induction", entityId: induction.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: induction }, { status: 201 });
});
