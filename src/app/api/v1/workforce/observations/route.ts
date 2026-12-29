import { readJsonBody } from "@/lib/http/read-json";
import { homeFor } from "@/lib/supabase/tenant";
import { loading, saving } from "@/lib/http/storage-error";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { readObservation } from "@/lib/recording/workforce";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db";

export const GET = loading("Practice observations", async (req: NextRequest) => {
  const { searchParams } = new URL(req.url);
  const staffId = searchParams.get("staff_id");

  const results = staffId
    ? await dal.practiceObservations.findByStaff(staffId)
    : await dal.practiceObservations.findAll();

  return NextResponse.json({
    data: results.sort((a, b) => (b.observation_date ?? "").localeCompare(a.observation_date ?? "")),
    meta: { total: results.length },
  });
});

export const POST = saving("This observation", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_SUPERVISION);
  if (auth instanceof NextResponse) return auth;
  const sent = await readJsonBody(req);
  if (!sent.ok) return sent.response;
  const observation = await dal.practiceObservations.create({
    ...(await readObservation(sent.data, auth.userId)),
    home_id: homeFor(sent.data.home_id),
  });
  auditFromRequest(req, { entityType: "practice_observation", entityId: observation.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: observation }, { status: 201 });
});
