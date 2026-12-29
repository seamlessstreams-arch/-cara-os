// ══════════════════════════════════════════════════════════════════════════════
// CARA — WHAT STAFF TYPED INTO A CARE EVENT (server only)
//
// Checked the same way whether it is a new entry or a draft being changed.
// ══════════════════════════════════════════════════════════════════════════════

import { readChild, readChoice, readMood, readPastDate, readTime, requireText } from "@/lib/recording/read-input";
import { CARE_EVENT_CATEGORY_LABEL, type CareEvent, type CareEventCategory } from "@/types/care-events";

const CATEGORIES = Object.keys(CARE_EVENT_CATEGORY_LABEL) as CareEventCategory[];

export type CareEventInput = Pick<
  CareEvent,
  "title" | "content" | "category" | "child_id" | "event_date" | "event_time" | "mood_score" | "is_significant"
>;

/** Throws InputError, in words for the person recording. */
export async function readCareEventInput(body: Record<string, unknown>): Promise<CareEventInput> {
  return {
    title: requireText(body.title, "A title"),
    content: requireText(body.content, "A full account"),
    category: readChoice(body.category, CATEGORIES, "category", "general"),
    event_date: readPastDate(body.event_date),
    event_time: readTime(body.event_time),
    mood_score: readMood(body.mood_score),
    is_significant: body.is_significant === true,
    child_id: await readChild(body.child_id),
  };
}
