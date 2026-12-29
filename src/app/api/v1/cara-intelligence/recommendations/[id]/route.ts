import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";

interface RouteParams { params: Promise<{ id: string }>; }

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const rec = await intelligenceDal.caraRecommendations.findById(id);
  if (!rec) return NextResponse.json({ error: "Recommendation not found" }, { status: 404 });
  return NextResponse.json({ data: rec });
}

export const PATCH = saving("This recommendation", async (req: NextRequest, { params }: RouteParams) => {
  const { id } = await params;
  let body: Record<string, unknown>;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }

  const existing = await intelligenceDal.caraRecommendations.findById(id);
  if (!existing) return NextResponse.json({ error: "Recommendation not found" }, { status: 404 });
  // The actor on this record change is the authenticated caller; reject if unresolved.
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;

  const allowed = ["status","task_created","task_id","deadline","assigned_role","priority"];
  const patch: Record<string, unknown> = {};
  for (const key of allowed) {
    if (body[key] !== undefined) patch[key] = body[key];
  }

  const updated = await intelligenceDal.caraRecommendations.patch(id, patch);
  if (!updated) return NextResponse.json({ error: "Recommendation not found" }, { status: 404 });

  if (body.status === "actioned" || body.status === "task_created") {
    await intelligenceDal.caraAuditTrail.create({
      home_id: updated.home_id,
      user_id: identity.userId,
      child_id: updated.child_id,
      action_type: "recommendation_actioned",
      source_table: "cara_recommendations",
      source_id: id,
    });
  }

  return NextResponse.json({ data: updated });
});
