import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { homeFor, tenantHomeId } from "@/lib/supabase/tenant";
import { getRequestIdentity, assertChildHomeAccess } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { runPostSaveIntelligence } from "@/lib/cara/post-save-intelligence";
import type { CaraOversight, CaraOversightStyle, CaraOversightStatus } from "@/types/extended";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId = searchParams.get("child_id");

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const denied = assertChildHomeAccess(identity, childId);
  if (denied) return denied;
  const homeId  = homeFor(searchParams.get("home_id"));

  const results = childId
    ? await intelligenceDal.caraOversight.findByChild(childId)
    : await intelligenceDal.caraOversight.findAll(homeId);

  return NextResponse.json({ data: results, meta: { total: results.length } });
}

export const POST = saving("This oversight", async (req: NextRequest) => {
  let body: Partial<CaraOversight>;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }

  const required = ["record_type", "ai_draft", "oversight_style"] as const;
  for (const field of required) {
    if (!body[field]) return NextResponse.json({ error: `Missing required field: ${field}` }, { status: 400 });
  }

  // The oversight author is the authenticated caller; reject an unresolved
  // session. manager_id (the manager this oversight concerns) stays as supplied.
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;

  const record = await intelligenceDal.caraOversight.create({
    home_id:        homeFor(body.home_id),
    child_id:       body.child_id,
    record_type:    body.record_type!,
    record_id:      body.record_id,
    oversight_style:(body.oversight_style as CaraOversightStyle),
    ai_draft:       body.ai_draft!,
    edited_version: body.edited_version,
    final_version:  body.final_version,
    approval_status:(body.approval_status as CaraOversightStatus) ?? "draft",
    manager_id:     body.manager_id,
    quality_rating: body.quality_rating,
    approved_at:    body.approved_at,
  });

  await intelligenceDal.caraAuditTrail.create({
    home_id:      record.home_id,
    user_id:      identity.userId,
    child_id:     body.child_id,
    action_type:  "cara_oversight_generated",
    source_table: "cara_oversight",
    source_id:    record.id,
  });

  // Fire-and-forget Cara intelligence hook (golden thread)
  runPostSaveIntelligence({
    homeId: record.home_id ?? tenantHomeId(),
    childId: record.child_id ?? null,
    sourceTable: "cs_management_oversight",
    sourceId: record.id,
    title: `Management Oversight: ${record.record_type}`,
    summary: record.ai_draft?.slice(0, 500) ?? "",
    eventType: "management_oversight",
    createdBy: identity.userId,
  }).catch(() => {});

  return NextResponse.json({ data: record }, { status: 201 });
});
