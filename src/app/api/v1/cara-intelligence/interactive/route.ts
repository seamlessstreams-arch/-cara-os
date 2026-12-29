import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { homeFor } from "@/lib/supabase/tenant";
import { getRequestIdentity, assertChildHomeAccess } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";
import type { InteractiveSession, InteractiveSessionMode, InteractiveSessionStatus } from "@/types/extended";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId = searchParams.get("child_id");

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const denied = assertChildHomeAccess(identity, childId);
  if (denied) return denied;
  const homeId  = homeFor(searchParams.get("home_id"));

  const results = childId
    ? await intelligenceDal.interactiveSessions.findByChild(childId)
    : await intelligenceDal.interactiveSessions.findAll(homeId);

  return NextResponse.json({ data: results, meta: { total: results.length } });
}

export const POST = saving("This session", async (req: NextRequest) => {
  let body: Partial<InteractiveSession>;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }

  if (!body.child_id) return NextResponse.json({ error: "Missing required field: child_id" }, { status: 400 });
  if (body.consent_recorded === undefined) return NextResponse.json({ error: "Missing required field: consent_recorded" }, { status: 400 });

  // Author is the authenticated caller — this records a child interaction, so
  // reject an unresolved session rather than attribute it to a seed default.
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;

  const session = await intelligenceDal.interactiveSessions.create({
    home_id:              homeFor(body.home_id),
    child_id:             body.child_id,
    key_work_session_id:  body.key_work_session_id,
    consent_recorded:     body.consent_recorded,
    consent_notes:        body.consent_notes,
    session_mode:         (body.session_mode as InteractiveSessionMode) ?? "guided",
    responses:            body.responses ?? [],
    child_voice:          body.child_voice,
    staff_notes:          body.staff_notes,
    cara_summary:         body.cara_summary,
    safeguarding_flags:   body.safeguarding_flags ?? [],
    follow_up_actions:    body.follow_up_actions ?? [],
    status:               (body.status as InteractiveSessionStatus) ?? "active",
    created_by:           identity.userId,
    completed_at:         body.completed_at,
  });

  return NextResponse.json({ data: session }, { status: 201 });
});
