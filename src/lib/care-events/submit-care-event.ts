// ══════════════════════════════════════════════════════════════════════════════
// CARA — ONCE A CARE EVENT IS SUBMITTED (server only)
//
// The Care Events page and Record anything both end here, so an entry is
// audited, added to the rest of the home's records and reported back to staff
// in the same way whichever screen it came from.
// ══════════════════════════════════════════════════════════════════════════════

import { careEventsDb } from "@/lib/db";
import { managerToAlertId } from "@/lib/db/home-roles";
import { logRecordingFailure, recordingFailureReason } from "@/lib/supabase/recording";
import { tenantHomeId } from "@/lib/supabase/tenant";
import type { AuditAction, CareEvent, CareEventRoute } from "@/types/care-events";
import type { ProcessResult } from "./processor";
import { routeCareEvent } from "./route-care-event";

export async function auditCareEvent(
  careEventId: string, action: AuditAction, actorId: string, detail: Record<string, unknown>, role: string | null = null,
): Promise<void> {
  await careEventsDb.careEventAuditLog.append({
    care_event_id: careEventId, home_id: tenantHomeId(), action, actor_staff_id: actorId, actor_role: role, detail, ip_address: null,
  });
}

/** Best effort: the record is already stored, so a message that cannot be sent
 *  is logged rather than reported as though the record had failed. */
export async function notifyAboutCareEvent(recipientId: string, title: string, body: string, careEventId: string): Promise<void> {
  if (!recipientId) return;
  try {
    await careEventsDb.notifications.create({
      home_id: tenantHomeId(),
      recipient_id: recipientId,
      title,
      body,
      action_url: `/care-events/${careEventId}`,
      type: "system" as never,
      priority: "normal",
      read: false,
      read_at: null,
      entity_type: "care_event",
      entity_id: null,
    });
  } catch (err) {
    logRecordingFailure("care event notification", err);
  }
}

export interface SubmissionResult extends ProcessResult {
  /** What happened, in a sentence for the person who submitted it. */
  routing_summary_text: string;
  /** Empty only when Cara could not get as far as trying. */
  routes: CareEventRoute[];
}

/** Adds a submitted entry to the rest of the home's records. The entry itself
 *  is already stored, so this never throws: whatever happens to the records made
 *  from it, staff must not be told that their entry was lost. */
export async function fileSubmittedEvent(
  event: CareEvent, actorId: string, options: { justCreated?: boolean } = {},
): Promise<SubmissionResult> {
  try {
    if (options.justCreated) await auditCareEvent(event.id, "care_event_created", actorId, { category: event.category });
    await auditCareEvent(event.id, "care_event_submitted", actorId, { category: event.category, version: event.version });
    const result = await routeCareEvent(event, actorId);

    if (result.routes_failed > 0) {
      const manager = await managerToAlertId();
      if (manager) {
        await notifyAboutCareEvent(
          manager,
          "Care event routing failed",
          `"${event.title}" failed to route ${result.routes_failed} area(s). Please retry.`,
          event.id,
        );
      }
    }
    return {
      ...result,
      routing_summary_text: routingResultText(result),
      routes: await careEventsDb.careEventRoutes.findByCareEvent(event.id),
    };
  } catch (err) {
    logRecordingFailure(`care event ${event.id} saved, routing not finished`, err);
    return {
      success: false, routes_completed: 0, routes_failed: 0, routes_skipped: 0, errors: [],
      routing_summary: { records_updated: 0, tasks_created: 0, reg45_count: 0, annex_a_count: 0, areas_updated: [] },
      routing_summary_text:
        `Your entry is saved, but Cara could not finish adding it to the rest of the home's records. ${recordingFailureReason(err)} ` +
        "Open the entry in a few minutes and press Retry, and tell your manager.",
      routes: [],
    };
  }
}

// ── What staff are told ───────────────────────────────────────────────────────

export function routingResultText({ routing_summary: s, routes_failed, errors }: ProcessResult): string {
  const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  const parts = [
    s.records_updated > 0 && `updated ${plural(s.records_updated, "record")}`,
    s.tasks_created > 0 && `created ${plural(s.tasks_created, "task")}`,
    s.reg45_count > 0 && `added ${plural(s.reg45_count, "Regulation 45 evidence suggestion")}`,
    s.annex_a_count > 0 && "updated Annex A evidence",
  ].filter((part): part is string => Boolean(part));

  const outcome = parts.length > 0 ? `This entry ${joinList(parts)}.` : "Entry saved.";
  if (routes_failed === 0) return outcome;
  const why = errors[0]?.error ? ` ${errors[0].error}` : "";
  return `${outcome} ${plural(routes_failed, "area")} could not be updated.${why} Your entry is safe: open it and press Retry.`;
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}
