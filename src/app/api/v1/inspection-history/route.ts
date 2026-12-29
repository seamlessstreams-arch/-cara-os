import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { dal } from "@/lib/db/dal";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { readInspection } from "@/lib/recording/inspection";

export const dynamic = "force-dynamic";

// GET /api/v1/inspection-history          → list (newest first)
// GET /api/v1/inspection-history?latest=true → single latest record (or null)
export const GET = loading("Inspection history", async (req: NextRequest) => {
  const latest = req.nextUrl.searchParams.get("latest") === "true";
  if (latest) return NextResponse.json({ data: await dal.inspectionHistory.latest() });
  const data = await dal.inspectionHistory.findAll();
  return NextResponse.json({ data, meta: { total: data.length } });
});

// POST /api/v1/inspection-history → create
export const POST = saving("This inspection", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_INSPECTION);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const record = await dal.inspectionHistory.create(readInspection(parsed.data));
  auditFromRequest(req, { entityType: "inspection", entityId: record.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: record }, { status: 201 });
});
