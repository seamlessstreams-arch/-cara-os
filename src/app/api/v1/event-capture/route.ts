// ══════════════════════════════════════════════════════════════════════════════
// CARA — EVENT CAPTURE (write-path) API ROUTE
//
// GET  /api/v1/event-capture — pre-submission PREVIEW on a representative draft
//      (validation, duplicate check, routing, evidence) so a form can show the
//      consequences of submitting before anything is saved.
//
// POST /api/v1/event-capture — the REAL capture-once write path. Accepts a draft,
//      validates once, de-duplicates once, routes once, and PERSISTS a single
//      canonical CornerstoneEvent to the spine (store.cornerstoneEvents) on a
//      pass. Returns the capture result + the persisted event (or the hold
//      reason). External notifications stay gated; nothing is auto-sent.
//
// CHR 2015 Reg 13/36 — "enter once, surface everywhere".
// ══════════════════════════════════════════════════════════════════════════════

export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { loadEventStoreShape } from "@/lib/event-stream/dal-store-shape";
import { buildLiveEventStream } from "@/lib/event-stream/live-event-stream";
import { computeEventCapture } from "@/lib/event-capture/event-capture-engine";
import { buildCapturePlan, draftToEvent, type CaptureDraft, type CaptureOutcome } from "@/lib/event-capture/capture-event-service";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { getRequestIdentity } from "@/lib/auth-guard";
import { recordAnything } from "@/lib/recording/record-anything";
import { todayStr } from "@/lib/utils";
import type { CornerstoneEventType } from "@/types/cornerstone-event";

export async function GET() {
  const events = buildLiveEventStream(await loadEventStoreShape()).events;

  // Representative draft: a re-entry of the most recent incident (or first event),
  // which the capture preview should flag as a likely duplicate.
  const template = events.find((e) => e.eventType === "incident") ?? events[0];
  const draft = template
    ? { ...template, id: "draft-preview" }
    : {
        id: "draft-preview", eventType: "daily_log" as const, homeId: tenantHomeId(), childId: "yp_alex",  // seed-actor-ok: draft preview object, never persisted
        occurredAt: new Date().toISOString(), createdBy: "system", summary: "Draft entry",
        structuredTags: [], riskLevel: "low" as const, requiresApproval: false,
        linkedDocuments: [], linkedTasks: [], linkedRisks: [], linkedNotifications: [],
        audit: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), version: 1, changeHistory: [] },
      };

  const result = computeEventCapture({ draft, existingEvents: events });
  return NextResponse.json({ data: result });
}

/** What each kind of event is in Record anything. */
const RECORD_TYPE: Partial<Record<CornerstoneEventType, string>> = {
  daily_log: "daily_log", keywork: "key_work_session", incident: "incident", safeguarding: "safeguarding_concern",
  medication: "medication_note", education: "education_update", health: "health_update", physical_intervention: "restraint",
};

export const POST = saving("This event", async (req: NextRequest) => {
  const auth = await getRequestIdentity(req);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const draft = (body?.draft ?? body) as CaptureDraft;
  const recordType = draft && RECORD_TYPE[draft.eventType];
  if (!recordType) {
    return NextResponse.json({ error: "Please choose what kind of event this is." }, { status: 400 });
  }

  const { events } = buildLiveEventStream(await loadEventStoreShape());
  const candidate = draftToEvent({ ...draft, createdBy: auth.userId }, { id: "draft", now: new Date().toISOString() });
  const { persist, capture, hold_reason } = buildCapturePlan(candidate, events, todayStr(), { force: !!body?.force });
  // 200 when held (something missing, or it looks like a duplicate). Nothing is stored.
  if (!persist) return NextResponse.json({ data: { persisted: false, capture, hold_reason, recorded: null } satisfies CaptureOutcome });

  const recorded = await recordAnything({ record_type: recordType, child_id: draft.childId, description: draft.summary }, auth.userId);
  return NextResponse.json({ data: { persisted: true, capture, hold_reason: null, recorded } satisfies CaptureOutcome }, { status: 201 });
});
