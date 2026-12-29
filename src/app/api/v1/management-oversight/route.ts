import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { buildOversightQueue, isReviewed } from "@/lib/care-events/compliance-queues";
import { decisionReply, verifyCareEvent } from "@/lib/care-events/manager-decisions";
import { careEventsDb } from "@/lib/db";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { requireText, textOf } from "@/lib/recording/read-input";
import { todayStr } from "@/lib/utils";

export const dynamic = "force-dynamic";

// GET /api/v1/management-oversight?status=&priority=&child_id=
// → care events a manager has to review or has reviewed, presented as oversight
//   tasks + meta. status=active is everything still waiting.
export const GET = loading("The oversight queue", async (req: NextRequest) => {
  const sp = req.nextUrl.searchParams;
  const [waiting, current] = await Promise.all([
    careEventsDb.careEvents.findNeedingManagerReview(),
    careEventsDb.careEvents.findCurrent(),
  ]);
  const reviewed = current.filter((e) => e.requires_manager_review && isReviewed(e));
  const result = buildOversightQueue([...waiting, ...reviewed], todayStr(), {
    status: sp.get("status"),
    priority: sp.get("priority"),
    child_id: sp.get("child_id"),
  });
  return NextResponse.json(result);
});

// PATCH /api/v1/management-oversight { task_id, manager_signature, evidence_note? }
// → signs the entry off, exactly as "Verify" on the entry's own page does.
export const PATCH = saving("This sign-off", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.APPROVE_FORMS);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const event = await careEventsDb.careEvents.findById(requireText(body.task_id, "The entry"));
  if (!event) return NextResponse.json({ error: "Care event not found" }, { status: 404 });

  return decisionReply(await verifyCareEvent(event, auth.userId, {
    signed: body.manager_signature === true,
    notes: textOf(body.evidence_note) || null,
  }));
});
