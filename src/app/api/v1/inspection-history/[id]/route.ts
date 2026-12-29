import { readJsonBody } from "@/lib/http/read-json";
import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { dal } from "@/lib/db";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readInspection } from "@/lib/recording/inspection";

// PATCH /api/v1/inspection-history/[id] → changes what was sent, and nothing else
export const PATCH = saving("This inspection", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_INSPECTION);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const found = (await dal.inspectionHistory.findAll()).find((record) => record.id === id);
  if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const before = { ...found };
  const updated = await dal.inspectionHistory.update(id, readInspection({ ...found, ...parsed.data }));
  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });
  auditFromRequest(req, { entityType: "inspection", entityId: id, action: "update", performedBy: auth.userId, before, after: { ...updated } });
  return NextResponse.json({ data: updated });
});
