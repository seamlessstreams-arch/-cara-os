import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { getRequestIdentity } from "@/lib/auth-guard";
import { homeFor } from "@/lib/supabase/tenant";
import { requireFields } from "@/lib/http/require-fields";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { auditFromRequest } from "@/lib/audit/audit-recorder";

export async function GET(req: NextRequest) {
  const homeId = homeFor(req.nextUrl.searchParams.get("home_id"));
  const reports = await intelligenceDal.riGovernanceReports.findAll(homeId);
  return NextResponse.json({
    data: reports,
    meta: { total: reports.length, published: reports.filter((r) => r.status === "published").length },
  });
}

export const POST = saving("This governance report", async (req: NextRequest) => {
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  // Statutory/formal record: the author must be the authenticated caller.
  // Reject rather than file it under a seed default or an anonymous author.
  const __identity = await getRequestIdentity(req);
  if (__identity instanceof NextResponse) return __identity;
  const __missing = requireFields(body, ["content"]);
  if (__missing) return __missing;
  const record = await intelligenceDal.riGovernanceReports.create({
    home_id: homeFor(body.home_id),
    report_type: body.report_type ?? "strategic_summary",
    // absence-ok: unstated provenance defaults to Cara-generated — over-declaring AI authorship is the safe direction for governance transparency
    generated_by_cara: body.generated_by_cara ?? true,
    content: body.content ?? {},
    status: body.status ?? "draft",
    ...body,
    created_by: __identity.userId,
  });
  auditFromRequest(req, { entityType: "governance_report", entityId: record.id, action: "create", performedBy: __identity.userId, after: { ...record } });
  return NextResponse.json({ data: record }, { status: 201 });
});
