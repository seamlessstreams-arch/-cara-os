import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { auditFromRequest } from "@/lib/audit/audit-recorder";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const record = await intelligenceDal.riAlerts.findById(id);
  if (!record) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ data: record });
}

export const PATCH = saving("This alert", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const before = { ...(await intelligenceDal.riAlerts.findById(id)) };
  const updated = await intelligenceDal.riAlerts.patch(id, body);
  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });
  auditFromRequest(req, { entityType: "ri_alert", entityId: id, action: "update", performedBy: __parsed.userId, before, after: { ...updated } });
  return NextResponse.json({ data: updated });
});
