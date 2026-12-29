import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { buildReg40Queue } from "@/lib/care-events/compliance-queues";
import { decideReg40, decisionReply } from "@/lib/care-events/manager-decisions";
import { careEventsDb } from "@/lib/db";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, requireText, textOf } from "@/lib/recording/read-input";
import { todayStr } from "@/lib/utils";
import type { Reg40Decision } from "@/types/care-events";

export const dynamic = "force-dynamic";

const DECISIONS = ["notify_ofsted", "no_notification_required"] as const satisfies readonly Reg40Decision[];

// GET /api/v1/reg40-triage?status=&child_id=
// → care events flagged for Reg 40, presented as triage tasks + meta.
//   status=active is everything nobody has decided yet.
export const GET = loading("The Regulation 40 queue", async (req: NextRequest) => {
  const sp = req.nextUrl.searchParams;
  const events = await careEventsDb.careEvents.findForReg40();
  return NextResponse.json(buildReg40Queue(events, todayStr(), { status: sp.get("status"), child_id: sp.get("child_id") }));
});

// PATCH /api/v1/reg40-triage { task_id, action, evidence_note }
// → records the manager's decision about telling Ofsted.
// IMPORTANT: "notify_ofsted" creates a *pending* notifiable event for a human to
// review and submit — it NEVER sends anything to Ofsted.
export const PATCH = saving("This decision", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_INCIDENTS);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const decision = readChoice(body.action, DECISIONS, "decision");
  // An inspector will ask why Ofsted was not told.
  const note = decision === "no_notification_required"
    ? requireText(body.evidence_note, "Your reason for not telling Ofsted")
    : textOf(body.evidence_note) || null;

  const event = await careEventsDb.careEvents.findById(requireText(body.task_id, "The entry"));
  if (!event) return NextResponse.json({ error: "Care event not found" }, { status: 404 });

  return decisionReply(await decideReg40(event, auth.userId, { decision, note }));
});
