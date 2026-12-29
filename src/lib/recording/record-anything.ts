// ══════════════════════════════════════════════════════════════════════════════
// CARA — RECORD ANYTHING (server only)
//
// Staff write what happened in their own words, and this files it:
//
//   about a child      → a signed Care Event, which then updates the rest of the
//                        home's records; an incident goes to Incidents
//   about a colleague  → a staff note
//   about the home     → a home note, or the maintenance list for a repair
//
// The form suggests a type from the wording and staff can change it. Whatever
// depends on the wording (how serious it is, the title) is worked out again here
// for the type they chose, and the reply lists only what was stored.
// ══════════════════════════════════════════════════════════════════════════════

import { fileSubmittedEvent } from "@/lib/care-events/submit-care-event";
import { classificationFlags, classifyCareEvent } from "@/lib/care-events/routing-engine";
import { INCIDENT_TYPE_LABELS, type IncidentType } from "@/lib/constants";
import { careEventsDb, dal } from "@/lib/db";
import { processUrgentHomeNote, processUrgentStaffNote, type LinkedUpdates } from "@/lib/db/linked-updates";
import { InputError } from "@/lib/http/input-error";
import { classifyHomeRecord } from "@/lib/record-classifier/home-record-classifier";
import { classifyRecord, suggestTitle } from "@/lib/record-classifier/record-classifier";
import { classifyStaffRecord } from "@/lib/record-classifier/staff-record-classifier";
import {
  CARE_EVENT_CATEGORY_FOR, FORMAL_RECORD, HOME_NOTE_KINDS, isSerious, STAFF_NOTE_KINDS, type RecordedAnything,
} from "@/lib/recording/anything-types";
import { recordIncident } from "@/lib/recording/core-records";
import { readStaff, requireChild, textOf } from "@/lib/recording/read-input";
import { writeMaintenanceItem } from "@/lib/recording/write";
import { formatDate, todayStr } from "@/lib/utils";
import { ROUTE_TYPE_LABEL } from "@/types/care-events";

type Body = Record<string, unknown>;

/** `date` is when it happened, for something written down on an earlier day. */
export async function recordAnything(body: Body, author: string, date = todayStr()): Promise<RecordedAnything> {
  const type = textOf(body.record_type);
  const text = textOf(body.description);
  if (text.length < 10) throw new InputError("Please write a little more about what happened (at least 10 characters).");

  if (textOf(body.child_id)) return aboutChild(await requireChild(body.child_id), type, text, author, date);
  const colleague = await readStaff(body.subject_staff_id);
  if (colleague) return aboutColleague(colleague, type, text, author);
  return aboutHome(type, text, author);
}

const wrongType = () => new InputError("That type of record can't be saved from here. Please choose the type again.");

// ── About a child ─────────────────────────────────────────────────────────────

async function aboutChild(childId: string, type: string, text: string, author: string, date: string): Promise<RecordedAnything> {
  const child = await dal.youngPeople.findById(childId);
  const name = child ? `${child.first_name} ${child.last_name}` : "Young person";
  const read = classifyRecord(text, name, type);
  if (type === "incident") return childIncident(childId, text, read, author, date);

  const category = CARE_EVENT_CATEGORY_FOR[type];
  if (!category) throw wrongType();

  const entry = {
    child_id: childId,
    category,
    title: suggestTitle(type, name),
    content: text,
    mood_score: null,
    is_significant: isSerious(read),
    event_date: date,
    event_time: null,
  };
  const classification = classifyCareEvent(entry);
  const questions = classification.evidence_prompts.filter((p) => p.required).map((p) => p.question);

  // Stored as already submitted, in one step. A concern reaches the manager now;
  // the evidence questions are asked afterwards and must be answered before a
  // manager can verify it.
  const now = new Date().toISOString();
  const event = await careEventsDb.careEvents.create({
    ...entry,
    ...classificationFlags(classification),
    staff_id: author,
    status: "routing",
    evidence_prompts: classification.evidence_prompts,
    evidence_prompts_completed: questions.length === 0,
    staff_signature: true,
    staff_signed_at: now,
    submitted_at: now,
    submitted_by: author,
  });
  const filed = await fileSubmittedEvent(event, author, { justCreated: true });

  const done = filed.routes.filter((r) => r.status === "completed" && r.route_type !== "saved_time");
  const failed = filed.routes.filter((r) => r.status === "failed");
  return {
    data: {
      id: event.id, entity_type: "care_event", title: event.title, reference: null,
      severity: read.severity, href: `/care-events/${event.id}`, about_staff_id: null,
    },
    linked_updates: [...new Set(done.map((r) => r.processing_notes ?? `${ROUTE_TYPE_LABEL[r.route_type]} updated.`))],
    not_updated: filed.routes.length === 0
      ? [filed.routing_summary_text]
      : failed.map((r) => `${ROUTE_TYPE_LABEL[r.route_type]}: ${r.error_message ?? "this could not be updated."}`),
    still_to_do: questions.length > 0
      ? { heading: "Please open the entry and answer these. A manager can't verify it until you have.", items: questions }
      : null,
  };
}

async function childIncident(
  childId: string, text: string, read: ReturnType<typeof classifyRecord>, author: string, date: string,
): Promise<RecordedAnything> {
  const type = incidentType(text, read.tags);
  const severity = read.severity ?? "low";
  const { data: incident, linked_updates, not_updated } = await recordIncident({
    child_id: childId,
    type,
    severity,
    date,
    description: text,
    immediate_action: "See the description. This was not written on the incident form, which asks for this separately.",
    body_map_required: read.tags.includes("self-harm") || read.tags.includes("restraint"),
  }, author);
  return {
    data: {
      id: incident.id, entity_type: "incident", title: read.suggested_title, reference: incident.reference,
      severity, href: `/incidents/${incident.id}`, about_staff_id: null,
    },
    linked_updates,
    not_updated,
    still_to_do: {
      heading: "Cara worked these out from your wording. Please tell your manager if either is wrong.",
      items: [`Type: ${INCIDENT_TYPE_LABELS[type]}`, `Severity: ${severity}`],
    },
  };
}

function incidentType(text: string, tags: string[]): IncidentType {
  if (tags.includes("self-harm")) return "self_harm";
  if (tags.includes("missing")) return "missing_from_care";
  if (tags.includes("restraint")) return "physical_intervention";
  if (tags.includes("exploitation")) return "exploitation_concern";
  if (/\bhospital\b|\bA\s?&\s?E\b/i.test(text)) return "hospital_attendance";
  if (tags.includes("police-involvement")) return "police_involvement";
  if (tags.includes("bullying")) return "bullying";
  return "behaviour_incident";
}

// ── About a colleague ─────────────────────────────────────────────────────────

const NOTHING_ELSE: LinkedUpdates = { updated: [], failed: [] };

async function aboutColleague(colleague: string, type: string, text: string, author: string): Promise<RecordedAnything> {
  const kind = STAFF_NOTE_KINDS.find((k) => k === type);
  if (!kind) throw wrongType();
  const person = (await dal.staff.findAll()).find((s) => s.id === colleague);
  const read = classifyStaffRecord(text, person ? `${person.first_name} ${person.last_name}` : "Staff member", kind);

  const note = await dal.staffNotes.create({
    kind, title: read.suggested_title, text, tags: read.tags, staff_id: colleague, created_by: author,
  });
  const { updated, failed } = read.requires_immediate_action ? await processUrgentStaffNote(note, author) : NOTHING_ELSE;
  return {
    data: {
      id: note.id, entity_type: "staff_note", title: note.title, reference: null,
      severity: null, href: `/record-staff/${colleague}`, about_staff_id: colleague,
    },
    linked_updates: ["Saved as a staff note. Only you and the people who manage staff can read it, not the person it is about.", ...updated],
    not_updated: failed,
    still_to_do: formalRecord(kind),
  };
}

// ── About the home ────────────────────────────────────────────────────────────

async function aboutHome(type: string, text: string, author: string): Promise<RecordedAnything> {
  const home = await dal.home.get();
  const read = classifyHomeRecord(text, home?.name?.trim() || "The home", type);
  const urgent = read.requires_immediate_action;
  if (type === "maintenance_request") return repair(text, urgent, author);

  const kind = HOME_NOTE_KINDS.find((k) => k === type);
  if (!kind) throw wrongType();
  const note = await dal.homeNotes.create({
    kind, title: read.suggested_title, text, tags: read.tags, staff_id: null, created_by: author,
  });
  const { updated, failed } = urgent
    ? await processUrgentHomeNote({ ...note, entityType: "home_note", actionUrl: "/record-home" }, author)
    : NOTHING_ELSE;
  return {
    data: {
      id: note.id, entity_type: "home_note", title: note.title, reference: null,
      severity: null, href: "/record-home", about_staff_id: null,
    },
    linked_updates: ["Saved as a home note.", ...updated],
    not_updated: failed,
    still_to_do: formalRecord(kind),
  };
}

async function repair(text: string, urgent: boolean, author: string): Promise<RecordedAnything> {
  const dueDate = urgent ? todayStr() : inOneWeek();
  const item = await writeMaintenanceItem({
    title: firstWords(text), notes: text, priority: urgent ? "urgent" : "medium", dueDate, reportedBy: author,
  });
  const { updated, failed } = urgent
    ? await processUrgentHomeNote({ id: item.id, title: item.title, text, entityType: "maintenance_item", actionUrl: "/maintenance" }, author)
    : NOTHING_ELSE;
  return {
    data: {
      id: item.id, entity_type: "maintenance_item", title: item.title, reference: null,
      severity: null, href: "/maintenance", about_staff_id: null,
    },
    linked_updates: [`Added to the maintenance list, to be looked at by ${formatDate(dueDate)}.`, ...updated],
    not_updated: failed,
    still_to_do: null,
  };
}

// ── Wording ───────────────────────────────────────────────────────────────────

function formalRecord(kind: string): RecordedAnything["still_to_do"] {
  const formal = FORMAL_RECORD[kind];
  if (!formal) return null;
  return { heading: "This is a note, not the formal record", items: [`The ${formal.name} still needs completing on its own page.`] };
}

/** A repair is listed by what is wrong, so its title is how the note starts. */
function firstWords(text: string): string {
  const line = text.split("\n")[0].trim();
  return line.length <= 80 ? line : `${line.slice(0, 80).replace(/\s+\S*$/, "")}…`;
}

/** The maintenance page's own target when no date is given. */
function inOneWeek(): string {
  const d = new Date(`${todayStr()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
}
