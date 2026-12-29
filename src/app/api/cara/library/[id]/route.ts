// ══════════════════════════════════════════════════════════════════════════════
// CARA STUDIO — PATCH /api/cara/library/[id]
// Manager approval of a library resource. Approvers only, never the resource's
// own author (mirrors the output-review rules).
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { dal } from "@/lib/db/dal";
import { saving } from "@/lib/http/storage-error";
import { canApprove, studioActor } from "@/lib/cara-studio/cara-studio-service";

export const dynamic = "force-dynamic";

export const PATCH = saving("This approval", async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const actor = await studioActor(req);
  if (actor instanceof NextResponse) return actor;
  const body = (await req.json().catch(() => ({}))) as { approved?: boolean };

  const resource = await dal.caraLibraryResources.findById(id);
  if (!resource) return NextResponse.json({ error: "Resource not found" }, { status: 404 });
  if (!canApprove(actor)) {
    return NextResponse.json({ error: `Role ${actor.role} cannot approve library resources — manager or deputy required` }, { status: 403 });
  }
  if (resource.created_by === actor.userId) {
    return NextResponse.json({ error: "You cannot approve your own resource — ask another approver" }, { status: 403 });
  }
  if (typeof body.approved !== "boolean") {
    return NextResponse.json({ error: "Body must include approved: true | false" }, { status: 422 });
  }

  const before = { approved: resource.approved, approved_by: resource.approved_by };
  const updated = await dal.caraLibraryResources.update(id, {
    approved: body.approved,
    approved_by: body.approved ? actor.userId : null,
  });
  auditFromRequest(req, {
    entityType: "cara_library_resource", entityId: id, action: "update", performedBy: actor.userId,
    before, after: { approved: body.approved, approved_by: body.approved ? actor.userId : null },
  });
  return NextResponse.json({ data: updated });
});
