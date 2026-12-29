import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";

interface RouteParams { params: Promise<{ id: string }>; }

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const flag = await intelligenceDal.caraSafeguardingFlags.findById(id);
  if (!flag) return NextResponse.json({ error: "Flag not found" }, { status: 404 });
  return NextResponse.json({ data: flag });
}

export const PATCH = saving("This safeguarding flag", async (req: NextRequest, { params }: RouteParams) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_SAFEGUARDING_FLAGS);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  let body: Record<string, unknown>;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }

  const existing = await intelligenceDal.caraSafeguardingFlags.findById(id);
  if (!existing) return NextResponse.json({ error: "Flag not found" }, { status: 404 });

  const allowed = ["status","reviewed_by","reviewed_at","review_outcome"];
  const patch: Record<string, unknown> = {};
  for (const key of allowed) {
    if (body[key] !== undefined) patch[key] = body[key];
  }

  const updated = await intelligenceDal.caraSafeguardingFlags.patch(id, patch);
  if (!updated) return NextResponse.json({ error: "Flag not found" }, { status: 404 });

  if (body.status === "reviewed" || body.status === "escalated" || body.status === "closed") {
    await intelligenceDal.caraAuditTrail.create({
      home_id: updated.home_id,
      user_id: auth.userId,
      child_id: updated.child_id,
      action_type: "safeguarding_flag_reviewed",
      source_table: "cara_safeguarding_flags",
      source_id: id,
    });
  }

  return NextResponse.json({ data: updated });
});
