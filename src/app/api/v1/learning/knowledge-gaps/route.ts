import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { getRequestIdentity } from "@/lib/auth-guard";
import { homeFor } from "@/lib/supabase/tenant";
import { requireFields } from "@/lib/http/require-fields";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";

export async function GET(req: NextRequest) {
  const homeId = homeFor(req.nextUrl.searchParams.get("home_id"));
  const gaps = await intelligenceDal.knowledgeGaps.findAll(homeId);
  return NextResponse.json({
    data: gaps,
    meta: { total: gaps.length, critical: gaps.filter((g) => g.severity === "critical").length },
  });
}

export const POST = saving("This knowledge gap", async (req: NextRequest) => {
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  // Practice record: the author is the authenticated caller. An unresolved
  // live session records unattributed ('') rather than blocking or guessing.
  const __identity = await getRequestIdentity(req);
  const recordedBy = __identity instanceof NextResponse ? "" : __identity.userId;
  const __missing = requireFields(body, ["gap_area"]);
  if (__missing) return __missing;
  const record = await intelligenceDal.knowledgeGaps.create({
    home_id: homeFor(body.home_id),
    gap_area: body.gap_area ?? "",
    severity: body.severity ?? "moderate",
    identified_from: body.identified_from ?? "supervision",
    status: "open",
    ...body,
    created_by: recordedBy,
  });
  return NextResponse.json({ data: record }, { status: 201 });
});
