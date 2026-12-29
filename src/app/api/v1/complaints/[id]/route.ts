import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { auditFromRequest } from "@/lib/audit/audit-recorder";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const record = await intelligenceDal.complaints.findById(id);
  if (!record) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ data: record });
}

export const PATCH = saving("This complaint", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_COMPLAINTS);
  if (auth instanceof NextResponse) return auth;

  const { id }  = await params;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const before = { ...(await intelligenceDal.complaints.findById(id)) };
  const updated = await intelligenceDal.complaints.patch(id, body);
  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });
  auditFromRequest(req, { entityType: "complaint", entityId: id, action: "update", performedBy: __parsed.userId, before, after: { ...updated } });
  return NextResponse.json({ data: updated });
});
