import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { homeFor } from "@/lib/supabase/tenant";
import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity, assertChildHomeAccess } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";
import type { VoiceRecord } from "@/types/extended";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId = searchParams.get("child_id");

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const denied = assertChildHomeAccess(identity, childId);
  if (denied) return denied;
  const theme = searchParams.get("theme");

  if (!childId) {
    return NextResponse.json({ error: "child_id is required" }, { status: 400 });
  }

  let results = await intelligenceDal.voice.findByChild(childId);
  if (theme) {
    results = results.filter((v) => v.theme === theme);
  }

  return NextResponse.json({
    data: results,
    meta: {
      total: results.length,
      heeded: results.filter((v) => v.voice_heeded === true).length,
      not_heeded: results.filter((v) => v.voice_heeded === false).length,
    },
  });
}

export const POST = saving("This record of the child's voice", async (req: NextRequest) => {

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data as Partial<VoiceRecord>;
  const denied = assertChildHomeAccess(identity, (body as { child_id?: string }).child_id);
  if (denied) return denied;

  const required = ["child_id", "recorded_at", "theme", "capture_method"] as const;
  for (const field of required) {
    if (!body[field]) {
      return NextResponse.json({ error: `Missing required field: ${field}` }, { status: 400 });
    }
  }

  if (!body.direct_quote && !body.paraphrase) {
    return NextResponse.json({ error: "At least one of direct_quote or paraphrase is required" }, { status: 400 });
  }

  const validThemes = [
    "wishes", "feelings", "concerns", "complaints", "compliments",
    "needs", "relationships", "plans", "activities", "education",
    "health", "identity", "culture", "future",
  ];
  if (!validThemes.includes(body.theme!)) {
    return NextResponse.json({ error: `theme must be one of: ${validThemes.join(", ")}` }, { status: 400 });
  }

  const validMethods = ["direct", "observed", "interpreted", "written", "advocate"];
  if (!validMethods.includes(body.capture_method!)) {
    return NextResponse.json({ error: `capture_method must be one of: ${validMethods.join(", ")}` }, { status: 400 });
  }

  const record = await intelligenceDal.voice.create({
    home_id: homeFor(body.home_id),
    child_id: body.child_id!,
    recorded_at: body.recorded_at!,
    theme: body.theme!,
    direct_quote: body.direct_quote ?? null,
    paraphrase: body.paraphrase ?? null,
    capture_method: body.capture_method!,
    action_taken: body.action_taken ?? null,
    action_owner: body.action_owner ?? null,
    action_outcome: body.action_outcome ?? null,
    voice_heeded: body.voice_heeded ?? null,
    source_ref_type: body.source_ref_type ?? null,
    source_ref_id: body.source_ref_id ?? null,
    recorded_by: identity.userId,
  });

  return NextResponse.json({ data: record }, { status: 201 });
});
