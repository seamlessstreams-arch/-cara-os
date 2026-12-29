import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";
import { saveFailure } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";

const NOT_EDITABLE = ["id", "home_id", "created_at", "created_by", "updated_at", "updated_by"];

// Anyone who can see the list can tick a job off: the button is on every row.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_MAINTENANCE);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const changes = Object.fromEntries(Object.entries(parsed.data).filter(([field]) => !NOT_EDITABLE.includes(field)));

  try {
    const item = await dal.maintenance.findById(id);
    if (!item) return NextResponse.json({ error: "Maintenance job not found" }, { status: 404 });
    const before = { ...item };
    const updated = await dal.maintenance.update(id, { ...changes, updated_by: auth.userId });
    auditFromRequest(req, { entityType: "maintenance_item", entityId: id, action: "update", before, after: { ...updated }, performedBy: auth.userId });
    return NextResponse.json({ data: updated });
  } catch (err) {
    return saveFailure("This change to the maintenance job", err);
  }
}
