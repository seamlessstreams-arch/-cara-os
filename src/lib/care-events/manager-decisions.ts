// ══════════════════════════════════════════════════════════════════════════════
// CARA — A MANAGER'S DECISIONS ON A CARE EVENT (server only)
//
// Signing an entry off or returning it, deciding whether Ofsted has to be told
// (Regulation 40), and accepting the evidence Cara suggests from it. Each can be
// done from more than one screen. They all end here, so an entry never gets fewer
// checks because of where the manager pressed the button.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse } from "next/server";

import { appendCaraAudit } from "@/lib/cara/cara-audit-trail";
import { proposeRecordsFromCareEvent } from "@/lib/cara/cara-care-event-bridge";
import { careEventsDb, dal } from "@/lib/db";
import { logRecordingFailure, recordingFailureReason } from "@/lib/supabase/recording";
import {
  REG40_DECISION_LABELS,
  type CareEvent, type CareEventStatus, type EvidencePrompt, type ManagerDecision, type Reg40Decision,
} from "@/types/care-events";
import { buildReg40NotifiableDraft } from "./compliance-queues";
import { auditCareEvent, notifyAboutCareEvent } from "./submit-care-event";

const VERIFIABLE: CareEventStatus[] = ["routed", "manager_review_required", "routing_failed"];
const RETURNABLE: CareEventStatus[] = ["submitted", "routing", "routed", "manager_review_required"];

export type DecisionOutcome =
  /** `not_updated`: what goes with the decision and could not be done, in words for the manager. */
  | { ok: true; event: CareEvent; not_updated: string[]; notifiable_event_id?: string | null }
  | { ok: false; status: 409 | 422; error: string; unanswered_prompts?: string[] };

/** A decision, or why it was refused, as the screens expect it. */
export function decisionReply(outcome: DecisionOutcome): NextResponse {
  if (!outcome.ok) {
    return NextResponse.json({ error: outcome.error, unanswered_prompts: outcome.unanswered_prompts }, { status: outcome.status });
  }
  const { event, not_updated, notifiable_event_id } = outcome;
  return NextResponse.json({ data: event, not_updated, notifiable_event_id });
}

/** The entry moved on between being opened and this click. */
export const ALREADY_MOVED = {
  ok: false, status: 409, error: "Someone has already updated this entry. Refresh to see where it is now.",
} as const satisfies DecisionOutcome;

/** The required questions nobody has answered. */
export const unansweredQuestions = (prompts: EvidencePrompt[]) =>
  prompts.filter((p) => p.required && !p.answer?.trim()).map((p) => p.question);

export async function verifyCareEvent(
  event: CareEvent, managerId: string, given: { signed: boolean; notes: string | null; bulk?: boolean },
): Promise<DecisionOutcome> {
  if (!VERIFIABLE.includes(event.status)) {
    return { ok: false, status: 422, error: `Cannot verify an event with status '${event.status}'` };
  }

  // Verifying makes this the home's final record of what happened.
  const missing = unansweredQuestions(event.evidence_prompts ?? []);
  if (missing.length > 0) {
    return {
      ok: false,
      status: 422,
      error: "This entry still has required evidence questions with no answer. Answer them on the entry's own page, or return it to the person who recorded it.",
      unanswered_prompts: missing,
    };
  }
  if (!given.signed) return { ok: false, status: 422, error: "Manager signature is required to verify" };

  const now = new Date().toISOString();
  const verified = await careEventsDb.careEvents.transition(event.id, VERIFIABLE, {
    status: "verified",
    manager_review_completed: true,
    manager_review_at: now,
    manager_id: managerId,
    manager_signature: true,
    verified_at: now,
    verified_by: managerId,
    manager_notes: given.notes ?? event.manager_notes,
  });
  if (!verified) return ALREADY_MOVED;

  let approved = 0;
  const notUpdated = await alongside(event.id, {
    "Regulation 45 and Annex A evidence": async () => {
      approved = await decidePendingEvidence(event.id, (suggested) => ({
        manager_decision: "approved", reviewed_by: managerId, reviewed_at: now, manager_approved_text: suggested,
      }));
    },
    "Filing cabinet": () => dal.filingCabinet.markVerified(event.id, managerId),
  });
  notUpdated.push(...await alongside(event.id, {
    "Audit trail": () => auditCareEvent(event.id, "care_event_verified", managerId, {
      manager_notes: given.notes, evidence_approved: approved, ...(given.bulk ? { bulk: true } : {}),
    }, "manager"),
  }));

  if (event.staff_id && event.staff_id !== managerId) {
    await notifyAboutCareEvent(
      event.staff_id,
      "Care entry verified",
      `Your entry "${event.title}" has been verified by the manager.${approved > 0 ? ` ${approved} evidence item(s) approved.` : ""}`,
      event.id,
    );
  }
  await suggestRecords(verified, managerId);
  return { ok: true, event: verified, not_updated: notUpdated };
}

export async function returnCareEvent(
  event: CareEvent, managerId: string, given: { reason: string; notes: string | null; bulk?: boolean },
): Promise<DecisionOutcome> {
  if (!RETURNABLE.includes(event.status)) {
    return { ok: false, status: 422, error: `Cannot return an event with status '${event.status}'` };
  }

  const returned = await careEventsDb.careEvents.transition(event.id, RETURNABLE, {
    status: "returned",
    return_reason: given.reason,
    returned_by: managerId,
    returned_at: new Date().toISOString(),
    ...(given.notes ? { manager_notes: given.notes } : {}),
  });
  if (!returned) return ALREADY_MOVED;

  const notUpdated = await alongside(event.id, {
    // Nothing suggested from this entry is used until it has been corrected.
    "Regulation 45 and Annex A evidence": () => decidePendingEvidence(event.id, () => ({ manager_decision: "deferred" })),
    "Audit trail": () => auditCareEvent(event.id, "care_event_returned", managerId, {
      return_reason: given.reason, ...(given.bulk ? { bulk: true } : {}),
    }, "manager"),
  });

  if (event.staff_id && event.staff_id !== managerId) {
    await notifyAboutCareEvent(
      event.staff_id,
      "Care entry returned",
      `Your entry "${event.title}" has been returned. Reason: ${given.reason}`,
      event.id,
    );
  }
  return { ok: true, event: returned, not_updated: notUpdated };
}

// ── Regulation 40: does Ofsted have to be told? ───────────────────────────────

/** Records the decision. "Ofsted to be told" also queues a notification for a
 *  person to send: Cara never sends one. */
export async function decideReg40(
  event: CareEvent, managerId: string, given: { decision: Reg40Decision; note: string | null },
): Promise<DecisionOutcome> {
  if (event.status === "draft") {
    return {
      ok: false, status: 422,
      error: "This entry is still a draft, so what it says can change. It needs to be submitted before you decide whether Ofsted has to be told.",
    };
  }
  if (event.reg40_decision) {
    return {
      ok: false, status: 409,
      error: `This has already been decided: ${REG40_DECISION_LABELS[event.reg40_decision]}. If Ofsted does need to be told after all, record it on the Notifiable Events page.`,
    };
  }

  // Queued before the decision is stored. If it can't be, nothing has been
  // decided, and trying again finds the same one instead of making a second.
  let notifiableEventId: string | null = null;
  if (given.decision === "notify_ofsted") {
    notifiableEventId = `ne_${event.id}`;
    if (!(await dal.notifiableEvents.findById(notifiableEventId))) {
      await dal.notifiableEvents.create({
        ...buildReg40NotifiableDraft(event, { reportedBy: managerId, note: given.note }),
        id: notifiableEventId,
        created_by: managerId,
      });
    }
  }

  const decided = await careEventsDb.careEvents.patch(event.id, {
    reg40_decision: given.decision,
    reg40_decision_note: given.note,
    reg40_decided_by: managerId,
    reg40_decided_at: new Date().toISOString(),
  });
  if (!decided) return ALREADY_MOVED;

  const notUpdated = await alongside(event.id, {
    "Audit trail": () => auditCareEvent(event.id, "reg40_triage_decided", managerId, { ...given, notifiable_event_id: notifiableEventId }, "manager"),
  });
  return { ok: true, event: decided, not_updated: notUpdated, notifiable_event_id: notifiableEventId };
}

// ── Evidence Cara suggested, for the Regulation 45 report or Annex A ──────────

export const EVIDENCE_DECISIONS = ["approved", "rejected", "deferred"] as const satisfies readonly ManagerDecision[];

/** Null when there is no such item. */
export async function decideEvidence(
  bank: "reg45" | "annex_a",
  itemId: string,
  managerId: string,
  given: { decision: (typeof EVIDENCE_DECISIONS)[number]; approvedText: string | null; notes: string | null },
) {
  const change = {
    manager_decision: given.decision,
    manager_approved_text: given.approvedText,
    reviewed_by: managerId,
    reviewed_at: new Date().toISOString(),
  };
  const item = bank === "reg45"
    ? await careEventsDb.reg45EvidenceQueue.patch(itemId, { ...change, review_notes: given.notes })
    : await careEventsDb.annexAEvidenceQueue.patch(itemId, change);
  if (!item) return null;

  const outcome = given.decision === "approved" ? "accepted" : given.decision;
  const notUpdated = await alongside(item.care_event_id, {
    "Audit trail": () => auditCareEvent(item.care_event_id, `${bank}_evidence_${outcome}`, managerId, {
      evidence_id: itemId, approved_text: given.approvedText, notes: given.notes,
    }, "manager"),
  });
  return { data: item, not_updated: notUpdated };
}

// ── What goes with a decision ─────────────────────────────────────────────────

/** Does each step and names the ones that failed. The decision is already stored,
 *  so a manager must not be told that it was lost. */
async function alongside(careEventId: string, steps: Record<string, () => Promise<unknown>>): Promise<string[]> {
  const names = Object.keys(steps);
  const results = await Promise.allSettled(names.map((name) => steps[name]()));
  return results.flatMap((result, i) => {
    if (result.status === "fulfilled") return [];
    logRecordingFailure(`care event ${careEventId} decided, ${names[i]}`, result.reason);
    return [`${names[i]}: ${recordingFailureReason(result.reason)}`];
  });
}

/** Settles the evidence still waiting on this entry, and says how much there was. */
async function decidePendingEvidence(
  careEventId: string,
  decision: (suggested: string) => { manager_decision: "approved" | "deferred"; reviewed_by?: string; reviewed_at?: string; manager_approved_text?: string },
): Promise<number> {
  const [reg45, annexA] = await Promise.all([
    careEventsDb.reg45EvidenceQueue.findPending(),
    careEventsDb.annexAEvidenceQueue.findPending(),
  ]);
  const saves = [
    ...reg45.filter((i) => i.care_event_id === careEventId)
      .map((i) => careEventsDb.reg45EvidenceQueue.patch(i.id, decision(i.suggested_text))),
    ...annexA.filter((i) => i.care_event_id === careEventId)
      .map((i) => careEventsDb.annexAEvidenceQueue.patch(i.id, decision(i.suggested_text))),
  ];
  await Promise.all(saves);
  return saves.length;
}

/** Records Cara suggests from the verified entry, for a person to accept or not.
 *  Never allowed to get in the way of the sign-off. */
async function suggestRecords(event: CareEvent, managerId: string): Promise<void> {
  try {
    const { proposed } = await proposeRecordsFromCareEvent(event, managerId);
    for (const record of proposed) {
      appendCaraAudit({
        homeId: event.home_id,
        actorId: managerId,
        actionType: "artifact_generated",
        artifactId: record.id,
        sourceIds: [event.id],
        summary: `Cara drafted ${record.record_type} from verified care event "${event.title}"`,
        after: { record_type: record.record_type, status: record.status },
      });
    }
  } catch (err) {
    logRecordingFailure(`suggested records for care event ${event.id}`, err);
  }
}
