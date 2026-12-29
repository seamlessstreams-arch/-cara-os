import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";

interface RouteParams { params: Promise<{ id: string }>; }

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const session = await intelligenceDal.interactiveSessions.findById(id);
  if (!session) return NextResponse.json({ error: "Session not found" }, { status: 404 });
  return NextResponse.json({ data: session });
}

export const PATCH = saving("This session", async (req: NextRequest, { params }: RouteParams) => {
  const { id } = await params;
  let body: Record<string, unknown>;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }

  const existing = await intelligenceDal.interactiveSessions.findById(id);
  if (!existing) return NextResponse.json({ error: "Session not found" }, { status: 404 });

  const allowed = ["responses","child_voice","staff_notes","cara_summary","status","safeguarding_flags","follow_up_actions","completed_at","consent_notes"];
  const patch: Record<string, unknown> = {};
  for (const key of allowed) {
    if (body[key] !== undefined) patch[key] = body[key];
  }

  const updated = await intelligenceDal.interactiveSessions.patch(id, patch);
  if (!updated) return NextResponse.json({ error: "Session not found" }, { status: 404 });

  if (body.status === "completed") {
    await intelligenceDal.caraAuditTrail.create({
      home_id: updated.home_id,
      user_id: __parsed.userId,
      child_id: updated.child_id,
      action_type: "interactive_session_completed",
      source_table: "interactive_sessions",
      source_id: id,
    });
  }

  return NextResponse.json({ data: updated });
});
