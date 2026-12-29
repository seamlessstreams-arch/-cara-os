import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";

interface RouteParams { params: Promise<{ id: string }>; }

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const session = await intelligenceDal.keyWorkSessions.findById(id);
  if (!session) return NextResponse.json({ error: "Session not found" }, { status: 404 });
  return NextResponse.json({ data: session });
}

export const PATCH = saving("This key work session", async (req: NextRequest, { params }: RouteParams) => {
  const { id } = await params;
  let body: Record<string, unknown>;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;

  const existing = await intelligenceDal.keyWorkSessions.findById(id);
  if (!existing) return NextResponse.json({ error: "Session not found" }, { status: 404 });

  const allowed = ["status","session_plan","resources","child_voice","staff_reflection","cara_summary","completed_by","completed_at","reviewed_by","reviewed_at","manager_oversight_id","title","theme","reason","aims","desired_outcomes"];  // seed-actor-ok: keywork/prompt category, not a person
  const patch: Record<string, unknown> = {};
  for (const key of allowed) {
    if (body[key] !== undefined) patch[key] = body[key];
  }

  const updated = await intelligenceDal.keyWorkSessions.patch(id, patch);
  if (!updated) return NextResponse.json({ error: "Session not found" }, { status: 404 });

  if (body.status === "completed") {
    await intelligenceDal.caraAuditTrail.create({
      home_id: updated.home_id,
      user_id: identity.userId,
      child_id: updated.child_id,
      action_type: "keywork_session_completed",
      source_table: "key_work_sessions",
      source_id: id,
    });
  } else if (body.status === "reviewed") {
    await intelligenceDal.caraAuditTrail.create({
      home_id: updated.home_id,
      user_id: identity.userId,
      child_id: updated.child_id,
      action_type: "keywork_session_reviewed",
      source_table: "key_work_sessions",
      source_id: id,
    });
  }

  return NextResponse.json({ data: updated });
});
