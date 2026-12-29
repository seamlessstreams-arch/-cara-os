import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { homeFor } from "@/lib/supabase/tenant";
import { getRequestIdentity, assertChildHomeAccess } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";
import type { CaraAuditEntry, AuditActionType } from "@/types/extended";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId = searchParams.get("child_id");

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const denied = assertChildHomeAccess(identity, childId);
  if (denied) return denied;
  const homeId  = homeFor(searchParams.get("home_id"));
  const limit   = parseInt(searchParams.get("limit") ?? "100", 10);

  let results = childId
    ? await intelligenceDal.caraAuditTrail.findByChild(childId)
    : await intelligenceDal.caraAuditTrail.findAll(homeId);

  results = results.slice(0, limit);

  return NextResponse.json({ data: results, meta: { total: results.length } });
}

export const POST = saving("This audit entry", async (req: NextRequest) => {
  let body: Partial<CaraAuditEntry>;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }

  if (!body.action_type) return NextResponse.json({ error: "Missing required field: action_type" }, { status: 400 });

  const entry = await intelligenceDal.caraAuditTrail.create({
    home_id:        homeFor(body.home_id),
    user_id:        __parsed.userId,
    child_id:       body.child_id,
    action_type:    body.action_type as AuditActionType,
    source_table:   body.source_table,
    source_id:      body.source_id,
    ai_prompt:      body.ai_prompt,
    ai_response:    body.ai_response,
    human_edit:     body.human_edit,
    approval_status:body.approval_status,
  });

  return NextResponse.json({ data: entry }, { status: 201 });
});
