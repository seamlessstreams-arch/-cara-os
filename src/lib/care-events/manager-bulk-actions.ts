// ══════════════════════════════════════════════════════════════════════════════
// CARA — Manager Bulk Actions  (Milestone 29 helper)
//
// Verifies or returns several care events from the Manager Verify Queue. Each one
// goes through the same step as its own page (manager-decisions.ts), so nothing is
// checked less because it was done in bulk.
//
// Returns per-entry success/failure so the caller can show a partial result. One
// failure does not block the others.
// ══════════════════════════════════════════════════════════════════════════════

import { careEventsDb, db } from "@/lib/db";
import { appendCaraAudit } from "@/lib/cara/cara-audit-trail";
import { upsertReg45EvidenceForCareEvent } from "@/lib/cara/cara-reg45-evidence";
import { logRecordingFailure, recordingFailureReason } from "@/lib/supabase/recording";
import type { CareEvent } from "@/types/care-events";
import { returnCareEvent, verifyCareEvent, type DecisionOutcome } from "./manager-decisions";

export interface BulkActionResultItem {
  care_event_id: string;
  /** Null when the entry could not be found. */
  title: string | null;
  ok: boolean;
  /** Why it was not done, in words for the manager. */
  error?: string;
  /** Done, but these could not be updated with it. */
  not_updated?: string[];
}

export interface BulkActionResult {
  total: number;
  success: number;
  failed: number;
  items: BulkActionResultItem[];
}

async function decideEach(
  homeId: string, ids: string[], decide: (event: CareEvent) => Promise<DecisionOutcome>,
): Promise<BulkActionResult> {
  const items: BulkActionResultItem[] = [];
  for (const id of ids) {
    let title: string | null = null;
    const refused = (error: string) => items.push({ care_event_id: id, title, ok: false, error });
    try {
      const event = await careEventsDb.careEvents.findById(id);
      if (!event) { refused("This entry could not be found."); continue; }
      title = event.title;
      if (event.home_id !== homeId) { refused("This entry belongs to another home."); continue; }
      const outcome = await decide(event);
      if (!outcome.ok) { refused(outcome.error); continue; }
      items.push({ care_event_id: id, title, ok: true, not_updated: outcome.not_updated });
    } catch (err) {
      logRecordingFailure(`bulk decision on care event ${id}`, err);
      refused(recordingFailureReason(err));
    }
  }
  const success = items.filter((i) => i.ok).length;
  return { total: items.length, success, failed: items.length - success, items };
}

export async function verifyCareEventsBulk(
  homeId: string, ids: string[], managerId: string, given: { signed: boolean; notes: string | null },
): Promise<BulkActionResult> {
  return decideEach(homeId, ids, async (event) => {
    const outcome = await verifyCareEvent(event, managerId, { ...given, bulk: true });
    if (outcome.ok) {
      acceptStudioEvidence(homeId, event, managerId);
      appendCaraAudit({
        homeId, actorId: managerId, actionType: "artifact_committed", artifactId: event.id, sourceIds: [event.id],
        summary: `Bulk verify: care event "${event.title}"`, after: { status: "verified" },
      });
    }
    return outcome;
  });
}

export async function returnCareEventsBulk(
  homeId: string, ids: string[], managerId: string, given: { reason: string; notes: string | null },
): Promise<BulkActionResult> {
  return decideEach(homeId, ids, async (event) => {
    const outcome = await returnCareEvent(event, managerId, { ...given, bulk: true });
    if (outcome.ok) {
      appendCaraAudit({
        homeId, actorId: managerId, actionType: "artifact_rejected", artifactId: event.id, sourceIds: [event.id],
        summary: `Bulk return: care event "${event.title}"`, after: { status: "returned", reason: given.reason },
      });
    }
    return outcome;
  });
}

/** M32: Cara Studio's own list of Reg 45 evidence, which is built from the demo's
 *  entries. A live home's evidence is settled by verifyCareEvent. */
function acceptStudioEvidence(homeId: string, event: CareEvent, managerId: string): void {
  if (event.contributes_to_reg45) upsertReg45EvidenceForCareEvent(homeId, event.id);
  for (const item of db.caraReg45EvidenceItems.findAll(homeId)) {
    if (item.source_id !== event.id || item.status !== "ai_draft") continue;
    db.caraReg45EvidenceItems.patch(item.id, { status: "accepted", decided_by: managerId, decided_at: new Date().toISOString() });
  }
}
