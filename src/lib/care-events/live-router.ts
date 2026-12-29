// ══════════════════════════════════════════════════════════════════════════════
// CARA — CARE EVENT ROUTING ON A LIVE HOME (server only)
//
// What really happens when a Care Event is submitted. The processor next door
// serves the demo: it is synchronous, so it finishes before any database has
// answered, and on a live home it reported records that were never stored.
//
// Here a route is "completed" only once the database has confirmed the record:
//   • each route is one awaited write, keyed to the care event, so running it
//     again returns the record already made instead of making another;
//   • a route that fails is stored as failed, with a reason staff can read, and
//     never stops the others — the care event itself is already safe;
//   • the summary shown to staff is built from what was stored, not from what
//     was planned.
//
// Nothing here fills a gap with a guess. Where a care event does not say
// something (a time, a risk level, what was done), the record says it was not
// recorded, and the manager's task asks for it.
// ══════════════════════════════════════════════════════════════════════════════

import { dal } from "@/lib/db/dal";
import { managerToAlertId } from "@/lib/db/home-roles";
import { tenantHomeId } from "@/lib/supabase/tenant";
import {
  sbAnnexAEvidenceQueue, sbCareEventAuditLog, sbCareEventJobs, sbCareEventRoutes,
  sbCareEvents, sbChildDailySummaries, sbReg45EvidenceQueue,
} from "@/lib/supabase/care-events";
import {
  alertOnce, findIncidentForCareEvents, findMissingEpisodeForCareEvents, findTaskForCareEvents,
  logRecordingFailure, recordingFailureReason, saveChronologyEntry, saveDailyLogEntry,
  saveEducationEvent, saveGenericRecord, saveIncident, saveMissingEpisode, saveTask, type JsonRecord,
} from "@/lib/supabase/recording";
import { formatDateAndTime, todayStr } from "@/lib/utils";
import { INCIDENT_SEVERITIES, type IncidentType, type TaskCategory } from "@/lib/constants";
import type { DailyLogEntry } from "@/types";
import type { ChronologyCategory, Reg44ActionTheme } from "@/types/extended";
import {
  CARE_EVENT_CATEGORY_LABEL,
  type AuditAction, type CareEvent, type CareEventCategory, type CareEventRoute, type CareEventStatus,
  type FilingCategory, type RouteType, type RoutingSummary,
} from "@/types/care-events";
import { classificationFlags, classifyCareEvent, type ClassificationResult } from "./routing-engine";
import { TIME_SAVED_BY_ROUTE, type ProcessResult } from "./processor";

// ── What each category becomes ────────────────────────────────────────────────
// Every value on the right is one the database (or the screen) accepts.

const DAILY_LOG_TYPE: Record<CareEventCategory, DailyLogEntry["entry_type"]> = {
  general: "general", behaviour: "behaviour", health: "health", medication: "health",
  education: "education", family_contact: "contact", professional_contact: "contact",
  safeguarding: "general", missing_episode: "general", physical_intervention: "behaviour",
  restraint: "behaviour", complaint: "general", activity: "activity", wellbeing: "mood",
  sleep: "sleep", food: "food", finance: "general", other: "general",
};

const CHRONOLOGY_CATEGORY: Record<CareEventCategory, ChronologyCategory> = {
  general: "other", behaviour: "behaviour", health: "health", medication: "health",
  education: "education", family_contact: "contact", professional_contact: "contact",
  safeguarding: "safeguarding", missing_episode: "missing", physical_intervention: "incident",
  restraint: "incident", complaint: "other", activity: "other", wellbeing: "other",
  sleep: "other", food: "other", finance: "other", other: "other",
};

const FILING_CATEGORY: Record<CareEventCategory, FilingCategory> = {
  general: "daily_care", behaviour: "daily_care", health: "health", medication: "medication",
  education: "education", family_contact: "family_contact", professional_contact: "professional_contact",
  safeguarding: "safeguarding", missing_episode: "missing_episode",
  physical_intervention: "physical_intervention", restraint: "physical_intervention",
  complaint: "complaint", activity: "daily_care", wellbeing: "daily_care", sleep: "daily_care",
  food: "daily_care", finance: "other", other: "other",
};

type Severity = (typeof INCIDENT_SEVERITIES)[number];

/** The incident a category makes. Severity is a starting point set by category,
 *  not a judgement about this child — the manager's task says so. */
const INCIDENT_BY_CATEGORY: Partial<Record<CareEventCategory, { type: IncidentType; severity: Severity; prefix: "INC" | "SG" | "CMP" }>> = {
  safeguarding: { type: "safeguarding_concern", severity: "high", prefix: "SG" },
  missing_episode: { type: "missing_from_care", severity: "high", prefix: "INC" },
  physical_intervention: { type: "physical_intervention", severity: "medium", prefix: "INC" },
  restraint: { type: "physical_intervention", severity: "high", prefix: "INC" },
  complaint: { type: "complaint", severity: "medium", prefix: "CMP" },
};

/** Which evidence answers say what was done at the time (index into the questions). */
const ACTION_ANSWERS: Partial<Record<CareEventCategory, number[]>> = {
  safeguarding: [2], missing_episode: [1], physical_intervention: [1, 2], restraint: [1, 2], complaint: [1],
};

const REG44_THEME: Partial<Record<CareEventCategory, Reg44ActionTheme>> = {
  safeguarding: "safeguarding", missing_episode: "safeguarding",
  physical_intervention: "safeguarding", restraint: "safeguarding", complaint: "complaints",
};

const OVERSIGHT_TASK_CATEGORY: Partial<Record<CareEventCategory, TaskCategory>> = {
  safeguarding: "safeguarding", missing_episode: "safeguarding", medication: "medication",
};

// ── Working state for one event ───────────────────────────────────────────────

interface StoredRecord { table: string; id: string }

interface Outcome {
  status: "completed" | "skipped";
  /** Everything the route stored; the screen links to the first. */
  records: StoredRecord[];
  note: string;
}

interface Context {
  event: CareEvent;
  /** Whoever pressed Submit or Retry. */
  actorId: string;
  classification: ClassificationResult;
  /** The versions this entry amends, if any. */
  earlierIds: string[];
  childName: string | null;
  authorName: string;
  managerId: string | null;
  /** Shared by every route that needs them; each runs at most once. */
  incident: () => Promise<IncidentLink>;
  chronology: () => Promise<{ id: string; created: boolean }>;
}

interface IncidentLink { id: string; reference: string; severity: string; created: boolean; fromEarlierVersion: boolean }

function once<T>(work: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  return () => (running ??= work());
}

const done = (records: StoredRecord[], note: string): Outcome => ({ status: "completed", records, note });
const skip = (note: string): Outcome => ({ status: "skipped", records: [], note });
const NO_CHILD = "No child was selected on this entry, so there is no child's record to add it to.";

// ── Wording ───────────────────────────────────────────────────────────────────

const categoryLabel = (event: CareEvent) => CARE_EVENT_CATEGORY_LABEL[event.category];

function amendmentNote(event: CareEvent): string {
  return event.previous_version_id
    ? `Amended entry (version ${event.version})${event.amendment_reason ? `. Reason: ${event.amendment_reason}` : ""}\n\n`
    : "";
}

/** Staff's own answers to the evidence questions, word for word. */
function evidenceText(event: CareEvent): string {
  const answered = event.evidence_prompts.filter((p) => p.answer?.trim());
  if (answered.length === 0) return "";
  return `\n\nEvidence recorded by staff:\n${answered.map((p) => `${p.question}\n${p.answer!.trim()}`).join("\n\n")}`;
}

function immediateAction(event: CareEvent): string {
  const answers = (ACTION_ANSWERS[event.category] ?? [])
    .map((i) => event.evidence_prompts.find((p) => p.id === `ep_${event.category}_${i}`)?.answer?.trim())
    .filter(Boolean);
  return answers.length > 0 ? answers.join("\n") : "Not recorded when the entry was submitted. Any answers added since are on the care event.";
}

/** Only a clear yes counts. Anything else is left as not reported, with staff's
 *  answer kept on the episode for the manager to read. */
export function saysPoliceWereTold(answer: string | undefined): boolean {
  const text = answer?.trim() ?? "";
  if (/^(yes|yeah|yep|y)\b/i.test(text)) return true;
  if (/\b(no|not|never|yet|if|will|would|should)\b|n['’]t\b/i.test(text)) return false;
  return /\b(notified|reported|informed|called|contacted|told|rang|phoned)\b/i.test(text);
}

function eventHeadline(ctx: Context): string {
  const { event } = ctx;
  const when = formatDateAndTime(event.event_date, event.event_time);
  return `${categoryLabel(event)} — ${ctx.childName ?? "no child selected"}, ${when}. Recorded by ${ctx.authorName}.`;
}

function daysFromToday(days: number): string {
  const d = new Date(`${todayStr()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function audit(ctx: Pick<Context, "event" | "actorId">, action: AuditAction, detail: JsonRecord): Promise<void> {
  await sbCareEventAuditLog.append({
    care_event_id: ctx.event.id, home_id: tenantHomeId(), action,
    actor_staff_id: ctx.actorId, actor_role: null, detail, ip_address: null,
  });
}

// ── Records shared between routes ─────────────────────────────────────────────

async function ensureIncident(ctx: Context): Promise<IncidentLink> {
  const { event } = ctx;
  const earlier = await findIncidentForCareEvents(ctx.earlierIds);
  if (earlier) return { ...earlier, created: false, fromEarlierVersion: true };

  const kind = INCIDENT_BY_CATEGORY[event.category] ?? { type: "other", severity: "medium", prefix: "INC" };
  const { row, created } = await saveIncident({
    childId: event.child_id,
    reportedBy: event.staff_id,
    type: kind.type,
    severity: kind.severity,
    referencePrefix: kind.prefix,
    date: event.event_date,
    time: event.event_time,
    location: null,
    description: `${event.title}\n\n${event.content}${evidenceText(event)}`,
    immediateAction: immediateAction(event),
    bodyMapRequired: false,
    requiresOversight: true,
    careEventId: event.id,
  });
  return { id: row.id, reference: row.reference, severity: row.severity, created, fromEarlierVersion: false };
}

async function ensureChronology(ctx: Context): Promise<{ id: string; created: boolean }> {
  const { event, classification } = ctx;
  const incident = hasIncident(classification) ? await ctx.incident().catch(() => null) : null;
  const serious = INCIDENT_BY_CATEGORY[event.category] !== undefined && event.category !== "complaint";
  const { row, created } = await saveChronologyEntry({
    childId: event.child_id,
    recordedBy: event.staff_id,
    date: event.event_date,
    time: event.event_time,
    category: CHRONOLOGY_CATEGORY[event.category],
    title: event.title,
    description: `${amendmentNote(event)}${event.content}`,
    significance: event.is_safeguarding ? "critical" : serious || event.is_significant ? "significant" : "routine",
    linkedIncidentId: incident?.id,
    careEventId: event.id,
  });
  return { id: row.id, created };
}

const INCIDENT_ROUTES: RouteType[] = ["incident", "safeguarding_record", "complaint_record"];
const hasIncident = (c: ClassificationResult) => c.routes.some((r) => INCIDENT_ROUTES.includes(r));

// ── Routes ────────────────────────────────────────────────────────────────────

type Route = (ctx: Context) => Promise<Outcome>;

const incidentRoute: Route = async (ctx) => {
  if (!ctx.event.child_id) return skip(NO_CHILD);
  const incident = await ctx.incident();
  return done(
    [{ table: "incidents", id: incident.id }],
    incident.fromEarlierVersion
      ? `This amends an earlier entry. Incident ${incident.reference} was made from the original and has not been changed — check whether it needs updating.`
      : `Incident record ${incident.reference} ${incident.created ? "created" : "already exists"}.`,
  );
};

/** Medication, family and professional contact live on the child's chronology:
 *  the full forms ask for facts a written entry does not contain. */
const chronologyRoute = (note: string): Route => async (ctx) => {
  if (!ctx.event.child_id) return skip(NO_CHILD);
  const entry = await ctx.chronology();
  return done([{ table: "chronology", id: entry.id }], note);
};

const dailyLog: Route = async (ctx) => {
  const { event, classification } = ctx;
  if (!event.child_id) return skip(NO_CHILD);
  // The log must be saved even if the incident could not be.
  const incident = hasIncident(classification) ? await ctx.incident().catch(() => null) : null;
  const { row, created } = await saveDailyLogEntry({
    childId: event.child_id,
    staffId: event.staff_id,
    date: event.event_date,
    time: event.event_time,
    entryType: DAILY_LOG_TYPE[event.category],
    content: `${amendmentNote(event)}${event.title}\n\n${event.content}`,
    moodScore: event.mood_score,
    isSignificant: event.is_significant,
    autoGenerated: false,
    linkedIncidentId: incident?.id,
    careEventId: event.id,
  });
  if (created) {
    // HQ usage metering — kind and actor only, never log content.
    void import("@/lib/hq/hq-service")
      .then((m) => m.logUsageEvent("daily_log", { userLabel: event.staff_id }))
      .catch(() => {});
  }
  return done([{ table: "daily_log", id: row.id }], created ? "Daily log entry created." : "Daily log entry already exists.");
};

const childDailySummary: Route = async (ctx) => {
  const { event } = ctx;
  if (!event.child_id) return skip(NO_CHILD);
  const day = await sbCareEvents.findSubmittedForChildOn(event.child_id, event.event_date);
  const significant = day.filter((e) => e.is_significant).length;
  const moods = day.map((e) => e.mood_score).filter((m): m is number => m !== null);
  const averageMood = moods.length > 0 ? Math.round((moods.reduce((a, b) => a + b, 0) / moods.length) * 10) / 10 : null;
  const categories = [...new Set(day.map((e) => e.category))];
  const summary = await sbChildDailySummaries.upsert({
    home_id: tenantHomeId(),
    child_id: event.child_id,
    summary_date: event.event_date,
    care_event_ids: day.map((e) => e.id),
    event_count: day.length,
    significant_count: significant,
    avg_mood_score: averageMood,
    categories,
    summary_text:
      `${day.length} care event${day.length === 1 ? "" : "s"} recorded. ` +
      (significant > 0 ? `${significant} significant. ` : "") +
      (averageMood !== null ? `Average mood: ${averageMood}/10. ` : "") +
      `Categories: ${categories.map((c) => CARE_EVENT_CATEGORY_LABEL[c]).join(", ")}.`,
    requires_followup: day.some((e) => e.requires_manager_review),
  });
  return done([{ table: "child_daily_summaries", id: summary.id }], "Child's daily summary updated.");
};

const missingEpisode: Route = async (ctx) => {
  const { event } = ctx;
  if (!event.child_id) return skip(NO_CHILD);
  const earlier = await findMissingEpisodeForCareEvents(ctx.earlierIds);
  if (earlier) {
    return done(
      [{ table: "missingEpisodes", id: earlier.id }],
      `This amends an earlier entry. Missing episode ${earlier.reference} was made from the original and has not been changed — check whether it needs updating.`,
    );
  }
  const incident = await ctx.incident().catch(() => null);
  const police = event.evidence_prompts.find((p) => p.id === "ep_missing_episode_2")?.answer;
  const { row, created } = await saveMissingEpisode({
    childId: event.child_id,
    createdBy: event.staff_id,
    date: event.event_date,
    time: event.event_time,
    riskLevel: "not_assessed",
    locationLastSeen: null,
    reportedToPolice: saysPoliceWereTold(police),
    notes: `${event.title}\n\n${event.content}${evidenceText(event)}`,
    linkedIncidentId: incident?.id,
    careEventId: event.id,
  });
  // Refresh repeat-missing patterns and early warnings now the episode is stored.
  // A failed scan must never fail the record that prompted it.
  void import("@/lib/cara/cara-safeguarding-patterns")
    .then((m) => m.runSafeguardingScan(tenantHomeId()))
    .catch((err) => logRecordingFailure(`safeguarding scan after ${event.id}`, err));
  return done(
    [{ table: "missingEpisodes", id: row.id }],
    created
      ? `Missing episode ${row.reference} created. Risk level and last known location still need to be completed.`
      : `Missing episode ${row.reference} already exists.`,
  );
};

/** No restraint record is made here, by decision (2026-09-11): a care event does
 *  not say whether injuries were checked or the child was debriefed, and a stub
 *  would answer "no" to both. The person who was there is asked to complete it. */
const physicalIntervention: Route = async (ctx) => {
  const { event } = ctx;
  const earlier = await findTaskForCareEvents(ctx.earlierIds, "physical_intervention");
  if (earlier) {
    return done([{ table: "tasks", id: earlier.id }], "This amends an earlier entry, which already has a task to complete the full physical intervention record.");
  }
  const incident = event.child_id ? await ctx.incident().catch(() => null) : null;
  const { row } = await saveTask({
    title: `Complete the physical intervention record: ${event.title}`,
    description:
      `${eventHeadline(ctx)}\n\nCara has recorded the incident but not the physical intervention itself. ` +
      `Please complete the full record: who was involved, the hold and how long it lasted, injuries and body map, ` +
      `medical check, witnesses, and debriefs for the child and staff.`,
    category: "safeguarding",
    priority: "urgent",
    dueDate: daysFromToday(1),
    assignedTo: event.staff_id,
    linkedChildId: event.child_id,
    linkedIncidentId: incident?.id,
    tags: ["physical_intervention_record"],
    createdBy: event.staff_id,
    autoGenerated: true,
    careEvent: { id: event.id, taskType: "physical_intervention" },
  });
  return done([{ table: "tasks", id: row.id }], "Task created to complete the full physical intervention record. No physical intervention record exists yet.");
};

const healthRecord: Route = async ({ event }) => {
  if (!event.child_id) return skip(NO_CHILD);
  const { row, created } = await saveGenericRecord({
    recordType: "healthRecordEntries",
    sourceKey: event.id,
    childId: event.child_id,
    staffId: event.staff_id,
    createdBy: event.staff_id,
    data: {
      date: event.event_date, record_type: "other", title: event.title,
      details: `${amendmentNote(event)}${event.content}`, professional: "", status: "current",
      follow_up_date: null, outcome: null, care_event_id: event.id,
    },
  });
  return done([{ table: "healthRecordEntries", id: row.id }], created ? "Health record entry created." : "Health record entry already exists.");
};

const educationRecord: Route = async ({ event }) => {
  if (!event.child_id) return skip(NO_CHILD);
  const { row, created } = await saveEducationEvent({
    childId: event.child_id,
    staffId: event.staff_id,
    // Not "concern": staff chose Education, not that something was wrong.
    recordType: "note",
    title: event.title,
    date: event.event_date,
    details: `${amendmentNote(event)}${event.content}`,
    status: "open",
    careEventId: event.id,
  });
  return done([{ table: "educationRecords", id: row.id }], created ? "Education record created." : "Education record already exists.");
};

const managementOversight: Route = async (ctx) => {
  const { event, classification, managerId } = ctx;
  const incident = event.child_id && hasIncident(classification) ? await ctx.incident().catch(() => null) : null;
  const urgent = classification.requires_reg40_triage;
  const { row } = await saveTask({
    title: `Management oversight: ${event.title}`,
    description: [
      eventHeadline(ctx),
      amendmentNote(event).trim(),
      incident && !incident.fromEarlierVersion
        ? `Incident ${incident.reference} was given a severity of ${incident.severity} from its category. Please check that is right.` : "",
      event.category === "missing_episode"
        ? "The missing episode still needs a risk level, where the child was last seen, and who has been told." : "",
      event.child_id ? "" : "No child was selected on this entry, so nothing was added to a child's record.",
      event.content.slice(0, 500),
    ].filter(Boolean).join("\n\n"),
    category: OVERSIGHT_TASK_CATEGORY[event.category] ?? "compliance",
    priority: urgent ? "urgent" : "high",
    dueDate: todayStr(),
    assignedTo: managerId,
    assignedRole: "registered_manager",
    linkedChildId: event.child_id,
    linkedIncidentId: incident?.id,
    requiresSignOff: true,
    tags: ["management_oversight"],
    createdBy: event.staff_id,
    autoGenerated: true,
    careEvent: { id: event.id, taskType: "management_oversight" },
  });
  const task: StoredRecord = { table: "tasks", id: row.id };
  if (!managerId) {
    return done([task], "Task created but not assigned: Cara has no active manager or senior to alert, so please tell them directly.");
  }
  await alertOnce({
    recipientId: managerId,
    title: event.is_safeguarding ? `URGENT — ${categoryLabel(event)} recorded` : "Management review required",
    body: `${eventHeadline(ctx)} "${event.title}"${incident ? ` (${incident.reference})` : ""}. Please review it in the management oversight queue.`,
    type: event.is_safeguarding ? "safeguarding" : "task",
    priority: urgent ? "urgent" : "high",
    actionUrl: `/care-events/${event.id}`,
    entityType: "care_event",
    entityId: event.id,
  });
  return done([task], "Oversight task created and the manager alerted in Cara.");
};

const reg40Triage: Route = async (ctx) => {
  const { event } = ctx;
  const incident = event.child_id && hasIncident(ctx.classification) ? await ctx.incident().catch(() => null) : null;
  const { row } = await saveTask({
    title: `Regulation 40 triage: ${event.title}`,
    description:
      `${eventHeadline(ctx)}\n\nThis may need a Regulation 40 notification to Ofsted. Nothing has been sent: ` +
      `please review it and decide whether to notify.\n\n${event.content.slice(0, 400)}`,
    category: "compliance",
    priority: "urgent",
    dueDate: todayStr(),
    assignedTo: ctx.managerId,
    assignedRole: "registered_manager",
    linkedChildId: event.child_id,
    linkedIncidentId: incident?.id,
    requiresSignOff: true,
    tags: ["reg40_triage"],
    createdBy: event.staff_id,
    autoGenerated: true,
    careEvent: { id: event.id, taskType: "reg40_triage" },
  });
  return done([{ table: "tasks", id: row.id }], "Regulation 40 triage task created. No notification has been sent.");
};

const reg44Evidence: Route = async (ctx) => {
  const { event } = ctx;
  const { row, created } = await saveGenericRecord({
    recordType: "reg44ActionRecords",
    sourceKey: event.id,
    childId: event.child_id,
    createdBy: event.staff_id,
    data: {
      // No visit has happened and no visitor has said anything: both stay blank.
      visit_date: "", visit_ref: "Suggested by Cara", visitor_name: "",
      theme: REG44_THEME[event.category] ?? "other",
      priority: ctx.classification.requires_reg40_triage ? "high" : "medium",
      status: "open",
      recommendation: `Consider this ${categoryLabel(event).toLowerCase()} entry as evidence for the next Regulation 44 visit.`,
      action_required: `Decide whether "${event.title}" (${event.event_date}) should be shown to the independent visitor.`,
      assigned_to: ctx.managerId ?? "",
      due_date: daysFromToday(28), // visits are at least monthly
      completed_date: null, evidence_of_completion: "", management_response: "",
      carried_forward_count: 0, notes: "", care_event_id: event.id,
    },
  });
  return done([{ table: "reg44_action_records", id: row.id }], created ? "Suggested as Regulation 44 evidence." : "Already suggested as Regulation 44 evidence.");
};

const reg45Evidence: Route = async (ctx) => {
  const { event, classification } = ctx;
  if (!classification.reg45_suggested_text) return skip("No Regulation 45 suggestion applies.");
  const { item, created } = await sbReg45EvidenceQueue.suggest({
    care_event_id: event.id,
    home_id: tenantHomeId(),
    suggested_section: event.category.replace(/_/g, " "),
    suggested_text: `${amendmentNote(event)}${classification.reg45_suggested_text}`,
  });
  if (created) await audit(ctx, "reg45_evidence_suggested", { evidence_id: item.id });
  return done(
    [{ table: "reg45_evidence_queue", id: item.id }],
    created ? "Suggested for Regulation 45, awaiting the manager's decision." : `Already in the Regulation 45 queue (${item.manager_decision}).`,
  );
};

const annexAEvidence: Route = async (ctx) => {
  const { event, classification } = ctx;
  if (!classification.annex_a_section || !classification.annex_a_suggested_text) return skip("No Annex A suggestion applies.");
  const { item, created } = await sbAnnexAEvidenceQueue.suggest({
    care_event_id: event.id,
    home_id: tenantHomeId(),
    annex_a_section: classification.annex_a_section,
    suggested_text: `${amendmentNote(event)}${classification.annex_a_suggested_text}`,
  });
  if (created) await audit(ctx, "annex_a_evidence_suggested", { evidence_id: item.id, section: classification.annex_a_section });
  return done(
    [{ table: "annex_a_evidence_queue", id: item.id }],
    created ? "Suggested for Annex A, awaiting the manager's decision." : `Already in the Annex A queue (${item.manager_decision}).`,
  );
};

const filingCabinet: Route = async (ctx) => {
  const { event } = ctx;
  const category = FILING_CATEGORY[event.category];
  const { row } = await saveGenericRecord({
    recordType: "filingCabinet",
    sourceKey: event.id,
    childId: event.child_id,
    staffId: event.staff_id,
    createdBy: event.staff_id,
    data: {
      care_event_id: event.id, home_id: tenantHomeId(), child_id: event.child_id,
      category, sub_category: event.category === category ? null : event.category,
      title: event.title, description: event.content.slice(0, 500),
      source_type: "care_event", linked_record_id: event.id, linked_record_table: "care_events",
      is_verified: false, verified_at: null, verified_by: null,
      tags: [
        event.category,
        ...(event.is_significant ? ["significant"] : []),
        ...(event.is_safeguarding ? ["safeguarding"] : []),
        ...(ctx.classification.requires_manager_review ? ["manager_review"] : []),
      ],
      filed_at: new Date().toISOString(),
    },
  });
  const filed: StoredRecord = { table: "filing_cabinet", id: row.id };
  if (!event.child_id) return done([filed], "Filed. No child was selected, so nothing was added to a chronology.");
  const entry = await ctx.chronology();
  return done([filed, { table: "chronology", id: entry.id }], "Filed, and added to the child's chronology.");
};

function reviewTask(route: RouteType, title: string, category: TaskCategory, days: number): Route {
  return async (ctx) => {
    const { row } = await saveTask({
      title: `${title}: ${ctx.event.title}`,
      description: `${eventHeadline(ctx)}\n\n${ctx.event.content.slice(0, 500)}`,
      category,
      priority: "high",
      dueDate: daysFromToday(days),
      assignedTo: ctx.managerId,
      assignedRole: "registered_manager",
      linkedChildId: ctx.event.child_id,
      createdBy: ctx.event.staff_id,
      autoGenerated: true,
      careEvent: { id: ctx.event.id, taskType: route },
    });
    return done([{ table: "tasks", id: row.id }], "Task created.");
  };
}

/** Everything except saved_time, which is worked out from what these stored. */
const ROUTES: Record<Exclude<RouteType, "saved_time">, Route> = {
  daily_log: dailyLog,
  child_daily_summary: childDailySummary,
  incident: incidentRoute,
  safeguarding_record: incidentRoute,
  complaint_record: incidentRoute,
  missing_episode: missingEpisode,
  physical_intervention: physicalIntervention,
  health_record: healthRecord,
  medication_record: chronologyRoute("Medication note added to the child's chronology. This does not update the MAR chart."),
  education_record: educationRecord,
  family_contact_record: chronologyRoute("Family contact added to the child's chronology."),
  professional_contact_record: chronologyRoute("Professional contact added to the child's chronology."),
  risk_assessment_task: reviewTask("risk_assessment_task", "Review risk assessment", "safeguarding", 3),
  behaviour_plan_task: reviewTask("behaviour_plan_task", "Review behaviour support plan", "young_person_plans", 7),
  followup_task: reviewTask("followup_task", "Follow up", "young_person_plans", 5),
  management_oversight: managementOversight,
  reg40_triage: reg40Triage,
  reg44_evidence: reg44Evidence,
  reg45_evidence: reg45Evidence,
  annex_a_evidence: annexAEvidence,
  filing_cabinet: filingCabinet,
};

// ── Running the routes ────────────────────────────────────────────────────────

type Result =
  | { route: RouteType; outcome: Outcome; minutes: number }
  | { route: RouteType; error: string };

const isStored = (r: Result): r is Extract<Result, { outcome: Outcome }> => "outcome" in r && r.outcome.status === "completed";

async function recordRoute(event: CareEvent, result: Result, previous: CareEventRoute | undefined): Promise<void> {
  const failed = "error" in result;
  const linked = failed ? undefined : result.outcome.records[0];
  await sbCareEventRoutes.upsert({
    care_event_id: event.id,
    home_id: tenantHomeId(),
    route_type: result.route,
    status: failed ? "failed" : result.outcome.status,
    linked_record_id: linked?.id ?? null,
    linked_record_table: linked?.table ?? null,
    processing_notes: failed ? null : result.outcome.note,
    error_message: failed ? result.error : null,
    retry_count: previous ? previous.retry_count + 1 : 0,
    last_retried_at: previous ? new Date().toISOString() : null,
    time_saved_minutes: failed ? 0 : result.minutes,
  });
}

/** Minutes are counted once per record: two routes that share an incident have
 *  not saved anybody from writing it twice. A task saves no form-filling. */
function countMinutes(route: RouteType, outcome: Outcome, counted: Set<string>): number {
  const first = outcome.records[0];
  if (outcome.status !== "completed" || !first || route === "physical_intervention") return 0;
  const key = `${first.table}:${first.id}`;
  if (counted.has(key)) return 0;
  counted.add(key);
  return TIME_SAVED_BY_ROUTE[route] ?? 0;
}

const AREA: Partial<Record<RouteType, string>> = {
  daily_log: "Daily log", child_daily_summary: "Child daily summary", incident: "Incident record",
  safeguarding_record: "Safeguarding record", complaint_record: "Complaint record",
  missing_episode: "Missing episode", health_record: "Health record", education_record: "Education record",
  medication_record: "Medication note", family_contact_record: "Family contact note",
  professional_contact_record: "Professional contact note", management_oversight: "Management oversight",
  reg40_triage: "Regulation 40 triage", reg44_evidence: "Regulation 44 evidence",
  reg45_evidence: "Regulation 45 evidence", annex_a_evidence: "Annex A evidence", filing_cabinet: "Filing cabinet",
};

/** Counts records, not routes: what staff are told must match what is stored. */
export function summariseStored(stored: { route: RouteType; records: StoredRecord[] }[]): RoutingSummary {
  const all = new Map(stored.flatMap((s) => s.records).map((r) => [`${r.table}:${r.id}`, r]));
  const evidence = new Set(["reg44_action_records", "reg45_evidence_queue", "annex_a_evidence_queue"]);
  const tables = [...all.values()].map((r) => r.table);
  return {
    records_updated: tables.filter((t) => t !== "tasks" && !evidence.has(t)).length,
    tasks_created: tables.filter((t) => t === "tasks").length,
    reg45_count: tables.filter((t) => t === "reg45_evidence_queue").length,
    annex_a_count: tables.filter((t) => t === "annex_a_evidence_queue").length,
    areas_updated: stored.flatMap((s) => AREA[s.route] ?? []),
  };
}

async function earlierVersionIds(event: CareEvent): Promise<string[]> {
  const ids: string[] = [];
  let previous = event.previous_version_id;
  while (previous && !ids.includes(previous)) {
    ids.push(previous);
    previous = (await sbCareEvents.findById(previous))?.previous_version_id ?? null;
  }
  return ids;
}

async function buildContext(event: CareEvent, actorId: string, classification: ClassificationResult): Promise<Context> {
  const [child, staff, managerId, earlierIds] = await Promise.all([
    event.child_id ? dal.youngPeople.findById(event.child_id) : null,
    dal.staff.findAll(),
    managerToAlertId(),
    earlierVersionIds(event),
  ]);
  const author = staff.find((s) => s.id === event.staff_id);
  const ctx: Context = {
    event, actorId, classification, earlierIds, managerId,
    childName: child ? `${child.first_name} ${child.last_name}` : null,
    authorName: author ? `${author.first_name} ${author.last_name}` : "a member of staff",
    incident: once(() => ensureIncident(ctx)),
    chronology: once(() => ensureChronology(ctx)),
  };
  return ctx;
}

async function run(event: CareEvent, actorId: string, previous: CareEventRoute[]): Promise<ProcessResult> {
  const classification = classifyCareEvent(event);

  const before = new Map(previous.map((r) => [r.route_type, r]));
  const settled = (route: RouteType) => ["completed", "skipped"].includes(before.get(route)?.status ?? "");
  const ctx = await buildContext(event, actorId, classification);

  const attempt = async (route: Exclude<RouteType, "saved_time">): Promise<Result> => {
    try {
      return { route, outcome: await ROUTES[route](ctx), minutes: 0 };
    } catch (err) {
      logRecordingFailure(`care event ${event.id}, ${route}`, err);
      return { route, error: recordingFailureReason(err) };
    }
  };

  const toRun = classification.routes.filter((r): r is Exclude<RouteType, "saved_time"> => r !== "saved_time" && !settled(r));
  const results = await Promise.all(toRun.map(attempt));

  // Time saved, from what is now stored.
  const counted = new Set(previous.filter((r) => settled(r.route_type)).map((r) => `${r.linked_record_table}:${r.linked_record_id}`));
  for (const r of results) if (isStored(r)) r.minutes = countMinutes(r.route, r.outcome, counted);
  const savers = results.filter(isStored).filter((r) => r.minutes > 0);
  try {
    await Promise.all(savers.map((r) => saveGenericRecord({
      recordType: "savedTimeMetrics",
      sourceKey: `${event.id}:${r.route}`,
      staffId: event.staff_id,
      createdBy: event.staff_id,
      data: {
        care_event_id: event.id, home_id: tenantHomeId(), route_type: r.route, minutes_saved: r.minutes,
        activity_description: `${AREA[r.route] ?? r.route} filled in from a care event`,
        staff_id: event.staff_id, recorded_at: new Date().toISOString(),
      },
    })));
    const total = [...previous.map((r) => r.time_saved_minutes), ...savers.map((r) => r.minutes)].reduce((a, b) => a + b, 0);
    results.push({ route: "saved_time", outcome: done([], `About ${total} minutes of repeat recording saved.`), minutes: 0 });
  } catch (err) {
    logRecordingFailure(`care event ${event.id}, saved_time`, err);
    results.push({ route: "saved_time", error: recordingFailureReason(err) });
  }

  await Promise.all(results.map((r) => recordRoute(event, r, before.get(r.route))));
  // Background jobs only refresh dashboard tallies, so a queue problem is logged
  // and never holds up a record that is already stored.
  await sbCareEventJobs
    .enqueue({ id: event.id, home_id: tenantHomeId(), category: event.category }, classification.background_jobs)
    .catch((err) => logRecordingFailure(`care event ${event.id}, background jobs`, err));

  // Everything stored for this event, including on an earlier attempt.
  const stored = [
    ...results.filter(isStored).map((r) => ({ route: r.route, records: r.outcome.records })),
    ...previous.filter((r) => r.status === "completed").map((r) => ({
      route: r.route_type,
      records: r.linked_record_id && r.linked_record_table ? [{ table: r.linked_record_table, id: r.linked_record_id }] : [],
    })),
  ];
  const errors = results.flatMap((r) => ("error" in r ? [{ route: r.route, error: r.error }] : []));
  const completed = results.filter(isStored).length;
  const skipped = results.length - completed - errors.length;
  const summary = summariseStored(stored);
  const nothingStored = stored.every((s) => s.records.length === 0);

  const status: CareEventStatus = errors.length > 0 && nothingStored ? "routing_failed" : classification.requires_manager_review ? "manager_review_required" : "routed";

  // Audit first: an event is not marked as routed until its audit entry is
  // stored. If that write fails the event stays "routing" and can be retried.
  await audit(ctx, previous.length > 0 ? "care_event_route_retried" : errors.length > 0 ? "care_event_route_failed" : "care_event_routed", {
    status, routes_completed: completed, routes_failed: errors.length, routes_skipped: skipped, errors,
    records: stored.flatMap((s) => s.records.map((r) => ({ route: s.route, ...r }))),
  });

  // Only move an event that is still being routed: a manager may have verified
  // or returned it in the meantime, and that decision stands.
  await sbCareEvents.transition(event.id, ["routing", "routing_failed", "routed", "manager_review_required"], {
    status,
    routing_summary: summary,
    ...classificationFlags(classification),
  });

  return {
    success: errors.length === 0 || !nothingStored,
    routes_completed: completed,
    routes_failed: errors.length,
    routes_skipped: skipped,
    routing_summary: summary,
    errors,
  };
}

/** Route a care event that has just been submitted. */
export function routeCareEventLive(event: CareEvent, actorId: string): Promise<ProcessResult> {
  return run(event, actorId, []);
}

/** Run whatever did not finish: failed routes, and any that never started
 *  because the server stopped part-way. Routes already done are left alone. */
export async function retryCareEventLive(event: CareEvent, actorId: string): Promise<ProcessResult> {
  return run(event, actorId, await sbCareEventRoutes.findByCareEvent(event.id));
}
