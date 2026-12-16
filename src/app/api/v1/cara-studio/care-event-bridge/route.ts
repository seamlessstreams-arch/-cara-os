// ══════════════════════════════════════════════════════════════════════════════
// API — Cara Care Event Bridge (Milestone 12)
//
// POST → manually trigger Cara to draft suggested records from verified
//        care events that haven't yet been bridged. Idempotent.
//
// Body:
//   { home_id?, care_event_id?, limit? }
//   - care_event_id present → bridge that specific event
//   - else                  → backfill latest verified events (up to limit)
//
// Permission: cara.generate_drafts. Each successful proposal is audited.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { careEventsDb } from "@/lib/db";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import { appendCaraAudit } from "@/lib/cara/cara-audit-trail";
import {
  proposeRecordsFromCareEvent,
  backfillSuggestedRecordsFromCareEvents,
  type BridgeResult,
} from "@/lib/cara/cara-care-event-bridge";
import { readJsonBody } from "@/lib/http/read-json";

const DEFAULT_HOME_ID = tenantHomeId();

export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    const __parsed = await readJsonBody(req);
    if (!__parsed.ok) return __parsed.response;
    body = __parsed.data as Record<string, unknown>;
  } catch {
    body = {};
  }

  const homeId = typeof body.home_id === "string" ? body.home_id : DEFAULT_HOME_ID;
  const careEventId = typeof body.care_event_id === "string" ? body.care_event_id : null;
  const limitRaw = Number(body.limit);
  const limit =
    Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 100) : 25;

  const guard = await requireCaraStudioPermission(req, body, {
    permission: "cara.generate_drafts",
    homeId,
    intent: careEventId
      ? `bridge care_event:${careEventId}`
      : `backfill care_event suggestions (limit ${limit})`,
  });
  if (!guard.ok) return guard.response;

  let results: BridgeResult[];

  try {
    if (careEventId) {
      // Read the event from the DB-backed accessor (same source the verify path
      // uses) so a manually-triggered bridge works on a live tenant.
      const event = await careEventsDb.careEvents.findById(careEventId);
      if (!event) {
        return NextResponse.json({ error: "Care event not found" }, { status: 404 });
      }
      if (event.home_id !== homeId) {
        return NextResponse.json(
          { error: "Care event does not belong to this home" },
          { status: 403 },
        );
      }
      if (event.status !== "verified" && event.status !== "locked") {
        return NextResponse.json(
          { error: `Care event must be verified or locked (got '${event.status}')` },
          { status: 422 },
        );
      }
      results = [await proposeRecordsFromCareEvent(event, guard.actor.userId)];
    } else {
      results = await backfillSuggestedRecordsFromCareEvents(
        homeId,
        guard.actor.userId,
        limit,
      );
    }
  } catch (err) {
    console.error("[cara-studio/care-event-bridge] POST live error:", err);
    return NextResponse.json(
      { error: "Suggested-records storage is unavailable", storage_unavailable: true },
      { status: 503 },
    );
  }

  // Audit only the freshly proposed suggestions (not reused).
  for (const r of results) {
    for (const rec of r.proposed) {
      appendCaraAudit({
        homeId,
        actorId: guard.actor.userId,
        actionType: "artifact_generated",
        artifactId: rec.id,
        sourceIds: [r.careEventId],
        summary: `Cara drafted ${rec.record_type} from care event ${r.careEventId}`,
        after: { record_type: rec.record_type },
      });
    }
  }

  const totals = results.reduce(
    (acc, r) => ({
      proposed: acc.proposed + r.proposed.length,
      reused: acc.reused + r.reused.length,
      skipped: acc.skipped + (r.skipped ? 1 : 0),
    }),
    { proposed: 0, reused: 0, skipped: 0 },
  );

  return NextResponse.json({ data: { totals, results } });
}
