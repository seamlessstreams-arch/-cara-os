import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { getRequestIdentity } from "@/lib/auth-guard";
import { homeFor } from "@/lib/supabase/tenant";
import { requireFields } from "@/lib/http/require-fields";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { todayStr } from "@/lib/utils";
import { auditFromRequest } from "@/lib/audit/audit-recorder";

export async function GET(req: NextRequest) {
  const homeId = homeFor(req.nextUrl.searchParams.get("home_id"));
  const records = await intelligenceDal.riReg45Evidence.findAll(homeId);
  return NextResponse.json({
    data: records,
    meta: { total: records.length, submitted: records.filter((r) => r.submitted_to_ofsted).length },
  });
}

export const POST = saving("This Regulation 45 evidence", async (req: NextRequest) => {
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  // Statutory/formal record: the author must be the authenticated caller.
  // Reject rather than file it under a seed default or an anonymous author.
  const __identity = await getRequestIdentity(req);
  if (__identity instanceof NextResponse) return __identity;
  const __missing = requireFields(body, ["report_period"]);
  if (__missing) return __missing;
  const record = await intelligenceDal.riReg45Evidence.create({
    home_id: homeFor(body.home_id),
    report_period: body.report_period ?? "",
    period_start: body.period_start ?? todayStr(),
    period_end: body.period_end ?? todayStr(),
    evidence_items: body.evidence_items ?? [],
    status: body.status ?? "draft",
    submitted_to_ofsted: false,
    ...body,
    created_by: __identity.userId,
  });
  auditFromRequest(req, { entityType: "reg45_evidence", entityId: record.id, action: "create", performedBy: __identity.userId, after: { ...record } });
  return NextResponse.json({ data: record }, { status: 201 });
});
