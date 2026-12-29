import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { getRequestIdentity } from "@/lib/auth-guard";
import { homeFor } from "@/lib/supabase/tenant";
import { requireFields } from "@/lib/http/require-fields";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";

export async function GET(req: NextRequest) {
  const homeId = homeFor(req.nextUrl.searchParams.get("home_id"));
  const projects = await intelligenceDal.learningProjects.findAll(homeId);
  return NextResponse.json({
    data: projects,
    meta: { total: projects.length, active: projects.filter((p) => p.status === "active").length },
  });
}

export const POST = saving("This learning project", async (req: NextRequest) => {
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  // Practice record: the author is the authenticated caller. An unresolved
  // live session records unattributed ('') rather than blocking or guessing.
  const __identity = await getRequestIdentity(req);
  const recordedBy = __identity instanceof NextResponse ? "" : __identity.userId;
  const __missing = requireFields(body, ["project_name"]);
  if (__missing) return __missing;
  const record = await intelligenceDal.learningProjects.create({
    home_id: homeFor(body.home_id),
    project_name: body.project_name ?? "New Project",
    pathway: body.pathway ?? "staff",
    topic: body.topic ?? "",
    risk_level: body.risk_level ?? "low",
    reading_level: body.reading_level ?? "standard",
    tone: body.tone ?? "professional",
    status: "active",
    ...body,
    created_by: recordedBy,
  });
  return NextResponse.json({ data: record }, { status: 201 });
});
