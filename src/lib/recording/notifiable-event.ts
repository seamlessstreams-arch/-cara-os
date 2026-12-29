// ══════════════════════════════════════════════════════════════════════════════
// CARA — REGULATION 40 NOTIFICATIONS, AS THE FORMS SEND THEM (server only)
//
// Whether Ofsted was told in time is worked out here from the dates. The form used
// to send "notified within 24 hours" whatever date had been entered.
// ══════════════════════════════════════════════════════════════════════════════

import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { readChild, readChoice, readPastDate, readStaff, requireText, textOf } from "@/lib/recording/read-input";
import { ofstedOutcome } from "@/lib/supabase/notifiable-events-persist";
import {
  NOTIFIABLE_EVENT_TYPES, NOTIFIED_PARTY_LABELS, type NotifiableEvent, type NotifiableNotification, type NotifiedParty,
} from "@/types/extended";

type Body = Record<string, unknown>;

/** Who was told, when and how. Blank when they haven't been. */
export function readNotified(value: unknown, party: NotifiedParty, eventDate: string): NotifiableNotification {
  const sent = (value ?? {}) as Body;
  if (!textOf(sent.notified_date)) return { body: "", notified_date: null, method: "", reference: null };
  const notifiedDate = readPastDate(sent.notified_date);
  if (notifiedDate < eventDate) {
    throw new InputError(`${NOTIFIED_PARTY_LABELS[party]} can't have been told before the event happened. Please check the dates.`);
  }
  return {
    body: textOf(sent.body),
    notified_date: notifiedDate,
    method: requireText(sent.method, `How ${NOTIFIED_PARTY_LABELS[party]} was told`),
    reference: textOf(sent.reference) || null,
  };
}

export async function recordNotifiableEvent(body: Body, author: string) {
  // An accident can be sent here from the accident book, once.
  const source = textOf(body.source_record_id);
  const id = source ? `ne_${source}` : undefined;
  if (id && (await dal.notifiableEvents.findById(id))) {
    throw new InputError("A notification for this is already on the Notifiable Events page.");
  }

  const date = readPastDate(requireText(body.date, "The date it happened"));
  const ofsted = readNotified(body.ofsted, "ofsted", date);
  const event: NotifiableEvent = await dal.notifiableEvents.create({
    id,
    date,
    event_type: readChoice(body.event_type, NOTIFIABLE_EVENT_TYPES, "type of event"),
    child_id: await readChild(body.child_id),
    summary: requireText(body.summary, "A summary"),
    detail: requireText(body.detail, "The full detail of what happened"),
    immediate_action: textOf(body.immediate_action),
    reported_by: (await readStaff(body.reported_by)) ?? author,
    ofsted_status: ofstedOutcome(date, ofsted.notified_date),
    ofsted,
    local_authority: readNotified(body.local_authority, "local_authority", date),
    placing: readNotified(body.placing, "placing", date),
    follow_up: textOf(body.follow_up),
    lesson_learned: textOf(body.lesson_learned),
    created_by: author,
  });
  return { data: event, linked_updates: [], not_updated: [] };
}
