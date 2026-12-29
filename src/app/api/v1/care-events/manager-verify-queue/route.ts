// ══════════════════════════════════════════════════════════════════════════════
// API — Manager Verify Queue  (Milestone 29)
//
// GET  ?home_id= → ManagerVerifyQueue
// POST { action: "verify"|"return", home_id, care_event_ids[],
//        manager_signature, manager_notes?, return_reason? } → BulkActionResult
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { homeFor } from "@/lib/supabase/tenant";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import { loadManagerVerifyQueue } from "@/lib/care-events/manager-verify-queue";
import {
  verifyCareEventsBulk,
  returnCareEventsBulk,
} from "@/lib/care-events/manager-bulk-actions";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { readChoice, readTexts, textOf } from "@/lib/recording/read-input";

export const dynamic = "force-dynamic";

export const GET = loading("The verify queue", async (req: NextRequest) => {
  const homeId = homeFor(req.nextUrl.searchParams.get("home_id"));

  const guard = await requireCaraStudioPermission(req, {}, {
    permission: "cara.view_audit_logs",
    homeId,
    intent: "view manager verify queue",
  });
  if (!guard.ok) return guard.response;

  return NextResponse.json({ data: await loadManagerVerifyQueue(homeId) });
});

export const POST = saving("This decision", async (req: NextRequest) => {
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const homeId = homeFor(body.home_id);
  const action = readChoice(body.action, ["verify", "return"] as const, "decision");
  const ids = [...new Set(readTexts(body.care_event_ids))];
  if (ids.length === 0) {
    return NextResponse.json({ error: "Please tick at least one entry." }, { status: 400 });
  }

  const guard = await requireCaraStudioPermission(req, body, {
    permission: action === "verify" ? "cara.approve_outputs" : "cara.reject_outputs",
    homeId,
    intent: `bulk ${action} care events`,
    isSafeguardingSensitive: true,
  });
  if (!guard.ok) return guard.response;

  const managerId = guard.actor.userId;
  const notes = textOf(body.manager_notes) || null;
  if (action === "verify") {
    if (body.manager_signature !== true) {
      return NextResponse.json({ error: "Please sign to confirm that you have read these entries." }, { status: 422 });
    }
    return NextResponse.json({ data: await verifyCareEventsBulk(homeId, ids, managerId, { signed: true, notes }) });
  }

  const reason = textOf(body.return_reason);
  if (!reason) {
    return NextResponse.json({ error: "Please say why you are returning them." }, { status: 422 });
  }
  return NextResponse.json({ data: await returnCareEventsBulk(homeId, ids, managerId, { reason, notes }) });
});
