// Changing a record about a colleague (server only): an appraisal, a development
// plan, a competency profile. It takes somebody who supervises staff, it never
// moves the record to another person, and it cannot sign in that person's place.

import { NextResponse, type NextRequest } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { readSignedBody } from "@/lib/http/read-signed";
import { PERMISSIONS } from "@/lib/permissions";

const FIXED = ["id", "staff_id", "home_id", "created_by", "created_at", "updated_at", "signed_by_staff", "signed_at"];

interface StaffRecords<T> {
  findById(id: string): Promise<T | null>;
  update(id: string, data: Partial<T>): Promise<T | null>;
}

export async function changeStaffRecord<T extends { id: string }>(
  req: NextRequest, params: Promise<{ id: string }>, records: StaffRecords<T>, entityType: string,
): Promise<NextResponse> {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_SUPERVISION);
  if (auth instanceof NextResponse) return auth;
  const sent = await readSignedBody(req);
  if (!sent.ok) return sent.response;

  const { id } = await params;
  const found = await records.findById(id);
  if (!found) return NextResponse.json({ error: "That record isn't in Cara. Please refresh the page." }, { status: 404 });
  const before = { ...found };

  const changes = Object.fromEntries(Object.entries(sent.data).filter(([field]) => !FIXED.includes(field))) as Partial<T>;
  const updated = await records.update(id, changes);
  if (!updated) return NextResponse.json({ error: "That record isn't in Cara. Please refresh the page." }, { status: 404 });
  auditFromRequest(req, { entityType, entityId: id, action: "update", performedBy: auth.userId, before, after: { ...updated } });
  return NextResponse.json({ data: updated });
}
