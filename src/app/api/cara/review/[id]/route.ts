// CARA STUDIO — PATCH /api/cara/review/[id]
// Manager decision: approve / request changes / archive. Approvers only,
// and never the author of the output (no self-approval).
import { NextResponse, type NextRequest } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { dal } from "@/lib/db/dal";
import { canApprove, studioActor } from "@/lib/cara-studio/cara-studio-service";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";

export const dynamic = "force-dynamic";

export const PATCH = saving("This decision", async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const actor = await studioActor(req);
  if (actor instanceof NextResponse) return actor;
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data as { decision?: string; note?: string };

  const output = await dal.caraStudioOutputs.findById(id);
  if (!output) return NextResponse.json({ error: "Output not found" }, { status: 404 });
  if (!canApprove(actor)) {
    return NextResponse.json({ error: `Role ${actor.role} cannot review Cara outputs — manager or deputy required` }, { status: 403 });
  }
  if (output.created_by === actor.userId) {
    return NextResponse.json({ error: "You cannot review your own output — ask another approver" }, { status: 403 });
  }
  if (!["approve", "request_changes", "archive"].includes(body.decision ?? "")) {
    return NextResponse.json({ error: "decision must be approve | request_changes | archive" }, { status: 422 });
  }

  const before = { status: output.status, manager_review_status: output.manager_review_status };
  const decision = {
    status: body.decision === "approve" ? "approved" : body.decision === "archive" ? "archived" : "changes_requested",
    manager_review_status: body.decision === "approve" ? "approved" : body.decision === "archive" ? "approved" : "changes_requested",
    reviewed_by: actor.userId,
    reviewed_at: new Date().toISOString(),
    review_note: body.note ?? null,
  } as const;
  const updated = await dal.caraStudioOutputs.update(id, decision);
  auditFromRequest(req, { entityType: "cara_studio_output", entityId: id, action: "sign_off", performedBy: actor.userId, before, after: { ...decision } });
  return NextResponse.json({ data: updated });
});
