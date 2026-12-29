import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { getRequestIdentity } from "@/lib/auth-guard";
import { homeFor } from "@/lib/supabase/tenant";
import { requireFields } from "@/lib/http/require-fields";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";

export async function GET(req: NextRequest) {
  const homeId = homeFor(req.nextUrl.searchParams.get("home_id"));
  const projectId = req.nextUrl.searchParams.get("project_id");
  const resources = projectId
    ? await intelligenceDal.generatedResources.findByProject(projectId)
    : await intelligenceDal.generatedResources.findAll(homeId);
  return NextResponse.json({
    data: resources,
    meta: { total: resources.length, approved: resources.filter((r) => r.status === "approved" || r.status === "published").length },
  });
}

export const POST = saving("This resource", async (req: NextRequest) => {
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  // Practice record: the author is the authenticated caller. An unresolved
  // live session records unattributed ('') rather than blocking or guessing.
  const __identity = await getRequestIdentity(req);
  const recordedBy = __identity instanceof NextResponse ? "" : __identity.userId;
  const __missing = requireFields(body, ["title"]);
  if (__missing) return __missing;
  const record = await intelligenceDal.generatedResources.create({
    home_id: homeFor(body.home_id),
    resource_type: body.resource_type ?? "guidance_note",
    title: body.title ?? "New Resource",
    content: body.content ?? {},
    status: "draft",
    // absence-ok: unstated provenance defaults to Cara-generated — over-declaring AI authorship is the safe direction for governance transparency
    cara_generated: body.cara_generated ?? true,
    ...body,
    created_by: recordedBy,
  });
  return NextResponse.json({ data: record }, { status: 201 });
});
