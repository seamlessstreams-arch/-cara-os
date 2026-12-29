// ══════════════════════════════════════════════════════════════════════════════
// CARA — WHAT "RECORD ANYTHING" CAN BE
//
// Shared by the forms and the server, so what a form says it will do is worked
// out from the same rules that do it.
// ══════════════════════════════════════════════════════════════════════════════

import { classifyCareEvent } from "@/lib/care-events/routing-engine";
import { ROUTE_TYPE_LABEL, type CareEventCategory } from "@/types/care-events";

/** Records about a child that are kept as a signed Care Event. The one other
 *  type, "incident", goes to Incidents. */
export const CARE_EVENT_CATEGORY_FOR: Record<string, CareEventCategory | undefined> = {
  daily_log: "general",
  health_update: "health",
  education_update: "education",
  family_contact: "family_contact",
  safeguarding_concern: "safeguarding",
  missing_from_care: "missing_episode",
  restraint: "physical_intervention",
  key_work_session: "general",
  welfare_check: "general",
  medication_note: "medication", // from a message in the Comms Centre, not offered on the form
};

export const STAFF_NOTE_KINDS = ["supervision", "training_record", "observation", "wellbeing_check", "performance_support"] as const;

/** "maintenance_request" is not here: it goes on the maintenance list. */
export const HOME_NOTE_KINDS = ["fire_drill", "health_safety_check", "vehicle_check", "home_audit", "observation"] as const;

/** Some of these have a formal record of their own, which a note does not
 *  replace. Staff are told where that is. */
export const FORMAL_RECORD: { [kind: string]: { name: string; href: string } | undefined } = {
  supervision: { name: "supervision record", href: "/supervision" },
  training_record: { name: "training record", href: "/training" },
  fire_drill: { name: "fire drill record", href: "/fire-drills" },
  vehicle_check: { name: "vehicle check", href: "/vehicles" },
  home_audit: { name: "audit", href: "/audits" },
};

/** What the server says happened. The panel shown after saving is this and
 *  nothing else, so it can't claim more than was stored. */
export interface RecordedAnything {
  data: {
    id: string;
    entity_type: "care_event" | "incident" | "staff_note" | "home_note" | "maintenance_item";
    title: string;
    reference: string | null;
    severity: string | null;
    /** Where staff can open it. */
    href: string;
    /** On a staff note, who it is about. */
    about_staff_id: string | null;
  };
  /** What was stored besides the record itself. */
  linked_updates: string[];
  /** What could not be, and why. The record itself IS stored. */
  not_updated: string[];
  /** What somebody still has to add or check. */
  still_to_do: { heading: string; items: string[] } | null;
}

/** Serious enough for a manager to look at, going by the wording. */
export function isSerious(read: { severity: string | null; requires_immediate_action: boolean }): boolean {
  return read.severity === "high" || read.severity === "critical" || read.requires_immediate_action;
}

/** What saving will add to, for the panel shown before staff press Save. */
export function destinationsFor(recordType: string, text: string, serious: boolean): string[] {
  const category = CARE_EVENT_CATEGORY_FOR[recordType];
  if (!category) {
    return ["Incident record", "Child's chronology", "Child's daily log", "Alert to the manager", ...(serious ? ["Tasks for the manager"] : [])];
  }
  const { routes } = classifyCareEvent({ category, title: "", content: text, event_date: "", is_significant: serious });
  return routes.filter((route) => route !== "saved_time").map((route) => ROUTE_TYPE_LABEL[route]);
}
