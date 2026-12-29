import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";

interface RouteParams { params: Promise<{ id: string }>; }

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const resource = await intelligenceDal.childResources.findById(id);
  if (!resource) return NextResponse.json({ error: "Resource not found" }, { status: 404 });
  return NextResponse.json({ data: resource });
}

export const PATCH = saving("This resource", async (req: NextRequest, { params }: RouteParams) => {
  const { id } = await params;
  let body: Record<string, unknown>;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;

  const existing = await intelligenceDal.childResources.findById(id);
  if (!existing) return NextResponse.json({ error: "Resource not found" }, { status: 404 });

  const allowed = ["content","printable_html","pdf_url","status","approved_by","approved_at","title","theme","age_range","reading_level","tone"];
  const patch: Record<string, unknown> = {};
  for (const key of allowed) {
    if (body[key] !== undefined) patch[key] = body[key];
  }

  const updated = await intelligenceDal.childResources.patch(id, patch);
  if (!updated) return NextResponse.json({ error: "Resource not found" }, { status: 404 });

  if (body.status === "approved") {
    await intelligenceDal.caraAuditTrail.create({
      home_id: updated.home_id,
      user_id: identity.userId,
      child_id: updated.child_id,
      action_type: "child_resource_approved",
      source_table: "child_resources",
      source_id: id,
    });
  }

  return NextResponse.json({ data: updated });
});
