import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { homeFor } from "@/lib/supabase/tenant";
import { getRequestIdentity, assertChildHomeAccess } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";
import type { KeyWorkSession, KeyWorkTheme, KeyWorkSessionStatus } from "@/types/extended";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId = searchParams.get("child_id");

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const denied = assertChildHomeAccess(identity, childId);
  if (denied) return denied;
  const homeId  = homeFor(searchParams.get("home_id"));
  const status  = searchParams.get("status");

  let results = childId
    ? await intelligenceDal.keyWorkSessions.findByChild(childId)
    : await intelligenceDal.keyWorkSessions.findAll(homeId);

  if (status) results = results.filter((s) => s.status === status);

  return NextResponse.json({ data: results, meta: { total: results.length } });
}

export const POST = saving("This key work session", async (req: NextRequest) => {

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  let body: Partial<KeyWorkSession>;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }

  const required = ["child_id","title","theme","reason","aims","desired_outcomes"] as const;
  for (const field of required) {
    if (!body[field]) return NextResponse.json({ error: `Missing required field: ${field}` }, { status: 400 });
  }

  const session = await intelligenceDal.keyWorkSessions.create({
    home_id:         homeFor(body.home_id),
    child_id:        body.child_id!,
    title:           body.title!,
    theme:           body.theme as KeyWorkTheme,
    reason:          body.reason!,
    aims:            body.aims!,
    desired_outcomes:body.desired_outcomes!,
    session_plan:    body.session_plan ?? null,
    resources:       body.resources ?? [],
    child_voice:     body.child_voice,
    staff_reflection:body.staff_reflection,
    cara_summary:    body.cara_summary,
    manager_oversight_id: body.manager_oversight_id,
    status:          (body.status as KeyWorkSessionStatus) ?? "planned",
    created_by:      identity.userId,
    completed_by:    body.completed_by,
    reviewed_by:     body.reviewed_by,
    completed_at:    body.completed_at,
    reviewed_at:     body.reviewed_at,
  });

  await intelligenceDal.caraAuditTrail.create({
    home_id:      session.home_id,
    user_id:      session.created_by,
    child_id:     session.child_id,
    action_type:  "keywork_session_created",
    source_table: "key_work_sessions",
    source_id:    session.id,
  });

  return NextResponse.json({ data: session }, { status: 201 });
});
