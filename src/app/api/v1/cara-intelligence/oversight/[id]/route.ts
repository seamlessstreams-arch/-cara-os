import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";

interface RouteParams { params: Promise<{ id: string }>; }

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const record = await intelligenceDal.caraOversight.findById(id);
  if (!record) return NextResponse.json({ error: "Oversight not found" }, { status: 404 });
  return NextResponse.json({ data: record });
}

export const PATCH = saving("This oversight", async (req: NextRequest, { params }: RouteParams) => {
  const { id } = await params;
  let body: Record<string, unknown>;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }

  const existing = await intelligenceDal.caraOversight.findById(id);
  if (!existing) return NextResponse.json({ error: "Oversight not found" }, { status: 404 });
  // The actor on this record change is the authenticated caller; reject if unresolved.
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;

  const patch: Record<string, unknown> = {};
  const allowed = ["edited_version","final_version","approval_status","manager_id","quality_rating","approved_at","oversight_style"];
  for (const key of allowed) {
    if (body[key] !== undefined) patch[key] = body[key];
  }

  const updated = await intelligenceDal.caraOversight.patch(id, patch);
  if (!updated) return NextResponse.json({ error: "Oversight not found" }, { status: 404 });

  if (body.approval_status === "approved") {
    await intelligenceDal.caraAuditTrail.create({
      home_id: updated.home_id,
      user_id: identity.userId,
      child_id: updated.child_id,
      action_type: "cara_oversight_approved",
      source_table: "cara_oversight",
      source_id: id,
    });
  }

  return NextResponse.json({ data: updated });
});
