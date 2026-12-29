/**
 * ══════════════════════════════════════════════════════════════════════════════
 * CARA — Async Dual-Mode Data Access Layer (DAL)
 *
 * When Supabase is enabled and credentials are configured, all reads/writes
 * go to Supabase Cloud. Otherwise falls back to the in-memory store.
 *
 * Usage in API routes:
 *   import { dal } from "@/lib/db"
 *   const staff = await dal.staff.findAll()
 *   const task  = await dal.tasks.create({ ... })
 *
 * Every method returns a Promise, even when using the sync in-memory fallback.
 * ══════════════════════════════════════════════════════════════════════════════
 */

import { db, getStore, type EarlyAccessRequest } from "./store";
import { facilityStore } from "./facility-store";
import { createServerClient } from "@/lib/supabase/server";
import {
  RecordingError, changeLists, changeShift, everyRow, fromGenericRow, handOverShifts, idOrNull, publishShifts, readGenericRecords, readList, readShift, readShifts,
  readShiftsOf, saveGenericRecord, saveShifts,
  type NewShift, type RecordItem, type ShiftChange, type ShiftHandover,
} from "@/lib/supabase/recording";
import { isAbsent } from "@/lib/rota/shift-patterns";
import { readSavedSettings, savedList, saveSettings, withSavedLists } from "./saved-lists";
import { trainingStatus } from "@/lib/staffing/training-status";
import type { Database, Json } from "@/lib/supabase/types";
import { rowTo1to1, oneToOneToRow } from "./keywork-1to1-projection";
import * as sq from "@/lib/supabase/queries";
import * as sqCalendar from "@/lib/supabase/calendar-persist";
import * as sqNotifiable from "@/lib/supabase/notifiable-events-persist";
import { persistCommsChannel, persistCommsMessage, persistCommsMessageAction, persistTrustNoticeAck } from "@/lib/supabase/comms";
import { intelligenceDal } from "@/lib/intelligence/saved";
import type { CalendarEvent } from "@/lib/calendar/calendar-types";
import { daysFromNow, generateId, todayStr } from "@/lib/utils";
import type { OutcomeReview, BehaviourSupportPlan, Complaint, EducationRecord, InspectionRecord, ShiftSwapRequest, WelfareCheckRound, DevelopmentPlan, AppraisalRecord, StaffCompetencyProfile, InductionRecord, QualificationRecord, PracticeObservation, RecordedNote, Reg44ActionRecord, NotifiableEvent, NotifiableNotification, NotifiedParty } from "@/types/extended";
import type { ChildPACEProfile } from "@/lib/cara-intelligence/pace";
import type { EmployerValuesProfile } from "@/lib/engines/values-match-engine";
import type { SB } from "@/lib/supabase/loose-client";
import type { CommsChannel, CommsMessage, CommsMessageReceipt, CommsMessageAction, StaffTrustNoticeAck } from "@/types/comms";
import type { DocVersionRecord } from "@/lib/doc-versioning/doc-versioning-engine";
import type { WritingAuditEvent } from "@/lib/writing-assistant/types";
import type { FilingCabinetItem, SavedTimeMetric } from "@/types/care-events";
// Row types for the child-data collections below. The in-memory store already
// holds these exact types; only the Supabase path was untyped, and its `any`
// was collapsing the union — so every consumer had to annotate `(x: any)`.
import type {
  YoungPerson, Incident, DailyLogEntry, Home, StaffMember, Task, Shift,
  LeaveRequest, TrainingRecord, Medication, MedicationAdministration,
  Supervision, Document, Expense, CareForm, DocumentReadReceipt,
} from "@/types";
import type {
  BehaviourEntry,
  KeyWorkingSession,
  KeyworkerSessionRecord,
  MissingEpisode,
  RiskAssessment,
  LACReview,
  LACReviewAttendee,
  LACReviewAction,
  RestraintRecord,
  RestraintStaffEntry,
  RestraintInjury, Audit, ChronologyEntry, HandoverEntry, MaintenanceItem,
  Building, BuildingCheck, Vehicle, VehicleCheck, Notification as AppNotification, HandoverSignOff,
} from "@/types/extended";
import type { CandidateCheck, CandidateProfile, CandidateReference, Vacancy } from "@/types/recruitment";
import type { NewRecord } from "@/types/new-record";
import { sbReg45EvidenceQueue } from "@/lib/supabase/care-events";

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function homeId(): string {
  return process.env.SUPABASE_HOME_ID ?? "a0000000-0000-0000-0000-000000000001";
}

// child_pace_profiles rows are snake_case; the app type (ChildPACEProfile) is
// camelCase, so map explicitly rather than cast (a cast would read undefined).
function paceRowToApp(r: Record<string, unknown>): ChildPACEProfile {
  const sa = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x)) : []);
  return {
    childId: String(r.child_id ?? ""),
    homeId: r.home_id != null ? String(r.home_id) : "",
    knownTriggers: sa(r.known_triggers),
    calmingApproaches: sa(r.calming_approaches),
    trustedAdults: sa(r.trusted_adults),
    phrasesThatHelp: sa(r.phrases_that_help),
    phrasesThatEscalate: sa(r.phrases_that_escalate),
    sensoryNeeds: sa(r.sensory_needs),
    repairApproaches: sa(r.repair_approaches),
    preferredDebriefStyle: r.preferred_debrief_style != null ? String(r.preferred_debrief_style) : null,
    traumaInformedStrategies: sa(r.trauma_informed_strategies),
    riskLinkedEscalationRules: sa(r.risk_linked_escalation_rules),
    updatedBy: r.updated_by != null ? String(r.updated_by) : "",
    updatedAt: String(r.updated_at ?? ""),
  };
}

/** Get a connected Supabase client, or null when in-memory mode */
function sb() {
  return createServerClient();
}

// ─────────────────────────────────────────────────────────────────────────────
// CORE COLLECTIONS — Supabase-backed with in-memory fallback
// ─────────────────────────────────────────────────────────────────────────────

// Live Supabase rows and the in-memory app types share the same columns
// (field census 2026-09-06, fix/typed-queries-facade). Rows may carry `null`
// where app types say `undefined` — consumers handle both, and have since
// go-live. This is the ONE documented seam between the generated Row types
// and the app contract; field drift is caught by the census, not per-site.
function asApp<T>(rows: unknown): T {
  return rows as T;
}

// ── Records about staff that have a table each ───────────────────────────────
// supabase-js hands a refusal back instead of throwing it. These lists used to
// ignore it, so an appraisal the database would not take was answered "saved",
// and a list that could not be read looked empty.

interface StaffListInDemo<T> {
  findAll(): T[];
  create(data: Partial<T>): T;
  update(id: string, data: Partial<T>): T | null;
}

async function staffRows<T>(table: string, demo: StaffListInDemo<T>, filters: { [K in keyof T]?: string } = {}): Promise<T[]> {
  const wanted = Object.entries(filters) as [string, string][];
  const c = sb();
  if (!c) return demo.findAll().filter((row) => wanted.every(([field, value]) => row[field as keyof T] === value));
  return everyRow<T>(table, (from, to) =>
    wanted.reduce((query, [column, value]) => query.eq(column, value), (c as SB).from(table).select("*"))
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to));
}

function staffList<T extends { id: string; staff_id: string }>(table: string, demo: StaffListInDemo<T>) {
  const rows = (filters?: { [K in keyof T]?: string }) => staffRows(table, demo, filters);
  return {
    findAll: () => rows(),
    findByStaff: (staffId: string) => rows({ staff_id: staffId } as { [K in keyof T]?: string }),
    findById: async (id: string): Promise<T | null> => (await rows({ id } as { [K in keyof T]?: string }))[0] ?? null,
    async create(data: Partial<T>): Promise<T> {
      const c = sb();
      if (!c) return demo.create(data);
      const { data: saved, error } = await (c as SB).from(table).insert({ ...data, home_id: homeId() }).select().single();
      if (error) throw new RecordingError(table, error);
      return saved as T;
    },
    async update(id: string, data: Partial<T>): Promise<T | null> {
      const c = sb();
      if (!c) return demo.update(id, data);
      const { data: saved, error } = await (c as SB).from(table)
        .update({ ...data, updated_at: new Date().toISOString() }).eq("id", id).select().maybeSingle();
      if (error) throw new RecordingError(table, error);
      return (saved as T | null) ?? null;
    },
  };
}

const latest = <T extends { updated_at?: string | null }>(rows: T[]): T | null =>
  rows.reduce<T | null>((best, row) => (!best || (row.updated_at ?? "") > (best.updated_at ?? "") ? row : best), null);

/** Keywork consolidation: cs_key_work_sessions (what key-working-service
 *  captures) projected into the KeyWorkingSession shape the 30+ intelligence
 *  readers expect. Honest mapping only — moods come from the single recorded
 *  child_mood (before == after: no improvement is ever fabricated), and the
 *  fields capture never records (follow-up tracking, confidentiality) stay
 *  null rather than defaulting to a credit. care_plan_review projects as
 *  "review".
 */
/** The KeyWorkingSession `type` vocabulary (8 values) beside the session_type
 *  strings cs_key_work_sessions stores. `care_plan_review` is the table's
 *  spelling of "review"; the other seven are stored verbatim. One map, used in
 *  both directions, so the read and the write cannot drift: the read knew only
 *  six of the eight and silently folded wellbeing_check and goal_setting into
 *  one_to_one, which would have started losing the recorder's own answer the
 *  moment anything wrote to this table.
 */
const KEYWORK_TYPE_TO_ROW: Record<KeyWorkingSession["type"], string> = {
  one_to_one: "one_to_one", group: "group", informal: "informal",
  review: "care_plan_review", wellbeing_check: "wellbeing_check",
  goal_setting: "goal_setting", life_skills: "life_skills",
  therapeutic: "therapeutic",
};
const KEYWORK_TYPE_FROM_ROW: Record<string, KeyWorkingSession["type"]> =
  Object.fromEntries(
    (Object.entries(KEYWORK_TYPE_TO_ROW) as [KeyWorkingSession["type"], string][])
      .map(([app, row]) => [row, app]),
  );

/** A 1-5 mood, or null. A reading outside the scale is discarded rather than
 *  clamped: it is not evidence of a 1 or a 5.
 */
function keyworkMood(v: unknown): 1 | 2 | 3 | 4 | 5 | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 1 && v <= 5
    ? (Math.round(v) as 1 | 2 | 3 | 4 | 5) : null;
}

function keyworkRowToSession(r: Database["public"]["Tables"]["cs_key_work_sessions"]["Row"]): KeyWorkingSession {
  const strings = (j: unknown): string[] => (Array.isArray(j) ? j.map(String) : []);
  return {
    id: r.id,
    child_id: r.child_id ?? "",
    staff_id: r.key_worker_id ?? "",
    date: r.completed_date ?? r.planned_date ?? r.created_at.slice(0, 10),
    type: KEYWORK_TYPE_FROM_ROW[r.session_type ?? ""] ?? "one_to_one",
    duration: r.duration_minutes ?? 0,
    location: r.location ?? "",
    topics: strings(r.topics_covered),
    child_voice: r.child_voice ?? "",
    // worker_observations is the practitioner's own account; positive_observations
    // is a list of positives only. The two were being conflated by joining the
    // list with "; ". Prefer the column when the row has one, and keep the old
    // join for rows key-working-service wrote before that column existed.
    worker_observations: r.worker_observations ?? strings(r.positive_observations).join("; "),
    actions_agreed: strings(r.actions),
    // The mood pair is two columns now. A row that recorded only one reading
    // (key-working-service writes child_mood alone) still reads back with
    // mood_before null, which is what keeps it out of the page's
    // (mood_after - mood_before) improvement average rather than pegging that
    // average at 0 with a fabricated zero delta.
    mood_before: keyworkMood(r.child_mood_before),
    mood_after: keyworkMood(r.child_mood),
    follow_up: strings(r.next_session_topics).join(", ") || null,
    follow_up_date: r.follow_up_date,
    follow_up_completed: r.follow_up_completed,
    confidential: r.safeguarding_concerns != null && r.safeguarding_concerns.trim() !== "" ? true : null,
    linked_goals: [],
    home_id: r.home_id ?? "",
    created_at: r.created_at,
  };
}

/** Screens and reports read these two as a list and as text; the columns can be empty. */
function supervisionRowToSupervision(row: unknown): Supervision {
  const supervision = asApp<Supervision>(row);
  return {
    ...supervision,
    actions_agreed: supervision.actions_agreed ?? [],
    discussion_points: supervision.discussion_points ?? "",
  };
}

/** The two counts are kept as text in qa_audits; every reader adds them up. */
function qaAuditRowToAudit(row: unknown): Audit {
  const audit = asApp<Audit>(row);
  return { ...audit, findings: Number(audit.findings) || 0, actions: Number(audit.actions) || 0 };
}

/** KeyWorkingSession -> a cs_key_work_sessions row: the inverse of
 *  keyworkRowToSession for every field the /key-working form captures.
 *
 *  A key absent from the input is absent from the row, so a patch never blanks
 *  a column the caller did not mention. linked_goals and confidential have no
 *  column and are dropped: the read cannot produce them either, so neither
 *  direction pretends.
 */
function keyworkSessionToRow(s: Partial<KeyWorkingSession>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  const set = (k: string, v: unknown) => { if (v !== undefined) row[k] = v; };
  set("child_id", s.child_id);
  set("key_worker_id", s.staff_id);
  if (s.type !== undefined) row.session_type = KEYWORK_TYPE_TO_ROW[s.type] ?? "one_to_one";
  // One date in, two columns out. findAll orders by planned_date, so writing
  // completed_date alone would leave every session recorded through the page
  // with a null sort key and no reliable order. A session logged after the
  // fact was, absent any other record, planned for the day it happened.
  if (s.date !== undefined) { row.completed_date = s.date; row.planned_date = s.date; }
  set("duration_minutes", s.duration);
  set("location", s.location);
  set("topics_covered", s.topics);
  set("child_voice", s.child_voice);
  set("worker_observations", s.worker_observations);
  set("actions", s.actions_agreed);
  if (s.mood_before !== undefined) row.child_mood_before = keyworkMood(s.mood_before);
  if (s.mood_after !== undefined) row.child_mood = keyworkMood(s.mood_after);
  if (s.follow_up !== undefined) {
    row.next_session_topics = s.follow_up
      ? s.follow_up.split(",").map((t) => t.trim()).filter(Boolean) : [];
  }
  if (s.follow_up_date !== undefined) row.follow_up_date = s.follow_up_date || null;
  set("follow_up_completed", s.follow_up_completed);
  return row;
}


/** Behaviour consolidation: cs_behaviour_entries (the ABC capture) projected
 *  into the BehaviourEntry shape the intelligence readers expect. direction
 *  is binary (only the 'positive' category is positive); intensity is a
 *  DOCUMENTED translation of the recorder's own category — safety-first, so
 *  self-harm and aggression never under-alarm: crisis→critical,
 *  self_harm/aggression/escalating→high, positive→low, the rest→moderate.
 *  trigger is the recorded antecedent (the A of ABC), strategy_used the
 *  de-escalation list — nothing here is invented.
 */
function behaviourRowToEntry(r: Database["public"]["Tables"]["cs_behaviour_entries"]["Row"]): BehaviourEntry {
  const strings = (j: unknown): string[] => (Array.isArray(j) ? j.map(String) : []);
  const cat = r.category ?? "";
  const intensity: BehaviourEntry["intensity"] =
    cat === "crisis" ? "critical"
    : cat === "self_harm" || cat === "aggression" || cat === "escalating" ? "high"
    : cat === "positive" ? "low"
    : "moderate";
  return {
    id: r.id,
    child_id: r.child_id ?? "",
    date: r.date ?? r.created_at.slice(0, 10),
    time: (r.time ?? "").slice(0, 5),
    direction: cat === "positive" ? "positive" : "concern",
    intensity,
    title: (r.description ?? r.behaviour ?? "").slice(0, 80),
    antecedent: r.antecedent ?? "",
    behaviour: r.behaviour ?? r.description ?? "",
    consequence: r.consequence ?? "",
    trigger: r.antecedent ?? "",
    strategy_used: strings(r.de_escalation_used).join(", "),
    outcome: r.outcome ?? "",
    recorded_by: r.recorded_by ?? "",
    created_at: r.created_at,
  };
}


// ── Risk consolidation (3 of 6): cs_risk_assessments → RiskAssessment ───────
// Capture records likelihood×impact per category; intelligence reads a
// domain-keyed assessment. Honest projection rules:
//  • category → domain only where exact or professionally standard
//    (radicalisation is exploitation-shaped harm under Prevent/EFH). bullying
//    (direction-ambiguous: being bullied ≠ bullying others) and the
//    operational categories (environmental, health_medical, transport,
//    activities) stay capture-only, as do home-level rows with no child — a
//    premises risk cannot wear a child-harm domain. All remain fully visible
//    in the capture surfaces.
//  • current_level = the residual level where the assessor recorded one (the
//    risk as it stands WITH mitigations), else the inherent band; very_low
//    joins low (the intelligence union has no very_low). A row with no
//    recorded level is skipped — it cannot honestly wear one.
//  • previous_level/trend are DERIVED from real history — earlier assessments
//    of the same child+category, compared on the raw five-band scale. A first
//    assessment spans its single reading (previous = current, trend stable):
//    the least-claiming members of the required unions.
//  • status: active/escalated → current (escalated is live — dropping it
//    would under-alarm), mitigated/closed → superseded. An unrecognised
//    status also maps to current: a risk record must never disappear from
//    safety counts because its status string is malformed.
//  • review_date = next_review_date (what the currency engine does overdue
//    arithmetic on; required at capture). Never invented: indicators,
//    contingency_plan, child_views, history_notes and linked_incidents are
//    empty — capture does not record them — and mitigation strings carry
//    effectiveness "not_yet_assessed".
const RISK_CATEGORY_TO_DOMAIN: Record<string, RiskAssessment["domain"]> = {
  self_harm: "self_harm",
  violence_aggression: "aggression",
  absconding: "absconding",
  exploitation: "exploitation",
  radicalisation: "exploitation",
  substance_misuse: "substance_use",
  online_safety: "online_safety",
  fire_setting: "fire_setting",
  sexual_behaviour: "sexual_behaviour",
  emotional_wellbeing: "emotional_harm",
};
const RISK_LEVEL_RANK: Record<string, number> = { very_low: 0, low: 1, medium: 2, high: 3, very_high: 4 };
const RISK_LEVEL_BAND: Record<string, RiskAssessment["current_level"]> = {
  very_low: "low", low: "low", medium: "medium", high: "high", very_high: "very_high",
};
const RISK_STATUS_MAP: Record<string, RiskAssessment["status"]> = {
  active: "current", escalated: "current", under_review: "under_review", mitigated: "superseded", closed: "superseded",
};

function riskRowsToAssessments(rows: Database["public"]["Tables"]["cs_risk_assessments"]["Row"][]): RiskAssessment[] {
  const strings = (j: unknown): string[] => (Array.isArray(j) ? j.map(String) : []);
  const usable = rows.flatMap((r) => {
    const domain = RISK_CATEGORY_TO_DOMAIN[r.category ?? ""];
    const rawLevel = r.residual_risk_level ?? r.current_risk_level;
    if (!r.child_id || !domain || !rawLevel || RISK_LEVEL_RANK[rawLevel] === undefined) return [];
    return [{ r, childId: r.child_id, domain, rawLevel }];
  });
  const threads = new Map<string, typeof usable>();
  for (const u of usable) {
    const key = `${u.childId}|${u.r.category}`;
    const t = threads.get(key);
    if (t) t.push(u); else threads.set(key, [u]);
  }
  const out: RiskAssessment[] = [];
  for (const thread of threads.values()) {
    thread.sort((a, b) => a.r.created_at.localeCompare(b.r.created_at));
    for (let i = 0; i < thread.length; i++) {
      const { r, childId, domain, rawLevel } = thread[i];
      const prevRaw = i > 0 ? thread[i - 1].rawLevel : rawLevel;
      const trend: RiskAssessment["trend"] =
        RISK_LEVEL_RANK[rawLevel] > RISK_LEVEL_RANK[prevRaw] ? "increasing"
        : RISK_LEVEL_RANK[rawLevel] < RISK_LEVEL_RANK[prevRaw] ? "decreasing"
        : "stable";
      out.push({
        id: r.id,
        child_id: childId,
        domain,
        current_level: RISK_LEVEL_BAND[rawLevel],
        previous_level: RISK_LEVEL_BAND[prevRaw],
        trend,
        status: RISK_STATUS_MAP[r.status ?? ""] ?? "current",
        assessed_by: r.assessor_id ?? "",
        assessed_date: r.created_at.slice(0, 10),
        review_date: r.next_review_date ?? r.review_date ?? "",
        triggers: strings(r.triggers),
        indicators: [],
        mitigations: strings(r.mitigations).map((strategy) => ({
          strategy, responsible: "", effectiveness: "not_yet_assessed" as const,
        })),
        contingency_plan: "",
        child_views: "",
        history_notes: "",
        linked_incidents: [],
        home_id: r.home_id ?? "",
        created_at: r.created_at,
      });
    }
  }
  out.sort((a, b) => b.assessed_date.localeCompare(a.assessed_date));
  return out;
}

// ── LAC reviews consolidation (4 of 6): cs_lac_reviews → LACReview ──────────
// TWO services write this table in different vocabularies — lac-review-service
// (IRO, six-member participation scale, domain-reviewed flags, an 8-member
// outcome) and placement-service (chair, attendee names, plan changes,
// boolean participation). Honest projection rules:
//  • only COMPLETED rows project — a scheduled/cancelled/overdue row is not a
//    held review, and projecting one would forge statutory compliance.
//  • vocabulary translation is exact or least-claiming: "second" is the
//    3-month review, which the intelligence union names first_review (its own
//    label says "(3 months)"); too_young keeps the recorded FACT
//    (did_not_participate) and loses only the reason; an unknown review_type
//    label projects as "additional" rather than claim a statutory slot.
//  • outcome: the recorded member translated (escalation_required survives —
//    losing the one alarm member would under-alarm; plan_endorsed /
//    permanence_confirmed / no_change all state the placement continues);
//    where no outcome was recorded it is DERIVED from the completion record
//    (plan changes → care_plan_amended, agreed actions → actions_agreed) or
//    stays null — never defaulted.
//  • attendees carry exactly what was recorded: role-only entries from the
//    attendance booleans, name-only entries from the chair's list.
//  • care_plan_updated: the jsonb columns have no '[]' default, so a null
//    plan_changes means the question was never asked (→ null) while a
//    recorded empty list from the completion form means no changes (→ false).
//  • never invented: venue, child views text (the capture records only THAT
//    views were recorded, not the words), placement_stability (no capture
//    field judges it — stays null), recorded_by. A-side action strings carry
//    completed: false — an action with no completion record is outstanding.
const LAC_TYPE_MAP: Record<string, LACReview["review_type"]> = {
  initial: "initial",
  second: "first_review",
  first_review: "first_review",
  subsequent: "subsequent",
  emergency: "emergency",
  disruption: "disruption",
  additional: "additional",
  pre_discharge: "pre_discharge",
};
const LAC_PART_MAP: Record<string, LACReview["child_participation"]> = {
  attended_spoke: "attended",
  attended: "attended",
  attended_advocate: "advocate_attended",
  advocate_attended: "advocate_attended",
  written_views: "views_submitted",
  views_via_worker: "views_submitted",
  views_submitted: "views_submitted",
  did_not_participate: "did_not_participate",
  too_young: "did_not_participate",
};
const LAC_OUTCOME_MAP: Record<string, NonNullable<LACReview["outcome"]>> = {
  plan_endorsed: "placement_continues",
  permanence_confirmed: "placement_continues",
  no_change: "placement_continues",
  placement_continues: "placement_continues",
  plan_amended: "care_plan_amended",
  care_plan_amended: "care_plan_amended",
  placement_change: "placement_change",
  return_home: "return_home",
  further_assessment: "actions_agreed",
  actions_agreed: "actions_agreed",
  escalation_required: "escalation_required",
};

function lacRowToReview(r: Database["public"]["Tables"]["cs_lac_reviews"]["Row"]): LACReview | null {
  if ((r.status ?? "scheduled") !== "completed" || !r.child_id) return null;
  const strings = (j: unknown): string[] => (Array.isArray(j) ? j.map(String) : []);

  const attendees: LACReviewAttendee[] = [];
  if (r.parent_attended) attendees.push({ name: "", role: "Parent" });
  if (r.social_worker_attended) attendees.push({ name: "", role: "Social Worker" });
  if (r.key_worker_attended) attendees.push({ name: "", role: "Key Worker" });
  for (const name of strings(r.attendees)) attendees.push({ name, role: "" });

  const discussions: string[] = [];
  if (r.placement_stability_discussed) discussions.push("Placement stability");
  if (r.permanence_plan_reviewed) discussions.push("Permanence plan");
  if (r.health_reviewed) discussions.push("Health");
  if (r.education_reviewed) discussions.push("Education");

  const actions: LACReviewAction[] = strings(r.actions_agreed).map((action) => ({
    action, owner: "", due_date: "", completed: false,
  }));
  for (const j of Array.isArray(r.actions) ? r.actions : []) {
    const o = (j ?? {}) as Record<string, unknown>;
    actions.push({
      action: String(o.action ?? ""),
      owner: String(o.responsible ?? ""),
      due_date: String(o.due_date ?? ""),
      completed: o.completed === true,
    });
  }

  const planChanges = Array.isArray(r.plan_changes) ? strings(r.plan_changes) : null;
  const outcome: LACReview["outcome"] =
    LAC_OUTCOME_MAP[r.outcome ?? ""]
    ?? (planChanges && planChanges.length > 0 ? "care_plan_amended"
      : actions.length > 0 ? "actions_agreed"
      : null);

  return {
    id: r.id,
    child_id: r.child_id,
    date: r.review_date ?? r.created_at.slice(0, 10),
    review_type: LAC_TYPE_MAP[r.review_type ?? ""] ?? "additional",
    iro: r.iro_name ?? r.chaired_by ?? "",
    venue: "",
    attendees,
    child_participation:
      LAC_PART_MAP[r.child_participation ?? ""]
      ?? (r.child_participated === true ? "attended" : "did_not_participate"),
    child_views: "",
    key_discussions: discussions,
    recommendations: strings(r.recommendations),
    outcome,
    actions_agreed: actions,
    next_review_date: r.next_review_due ?? r.next_review_date ?? "",
    placement_stability: null,
    care_plan_updated: planChanges ? planChanges.length > 0 : null,
    notes: r.notes ?? "",
    recorded_by: "",
    home_id: r.home_id ?? "",
    created_at: r.created_at,
  };
}

// ── Restraints consolidation (5 of 6): cs_restraint_records → RestraintRecord
// Single writer (restraint-service). cs_restraint_debriefs is promoted
// alongside as a standalone capture read through its own service — the two
// tables share no FK and are NEVER joined by child+date inference. Honest
// projection rules:
//  • reason stays null — no capture field records the statutory ground, and
//    a physical intervention must never wear a legal justification the
//    recorder did not give. staff_debriefed and medical_check_completed stay
//    null for the same shape: the form never asks, and an unasked question
//    is a form gap, not a compliance failure (readers use recorded-subset
//    denominators).
//  • end_time is DERIVED from the recorded start + recorded duration — pure
//    wall-clock arithmetic on two recorded facts; absent either, "".
//  • description composes the recorded technique and outcome text — real
//    prose only, joined with a dash, nothing authored.
//  • review_status: manager_reviewed true → reviewed; otherwise pending_rm —
//    not-yet-reviewed is the honest state of an unreviewed record.
//  • notifications_sent carries one entry per recorded-true notified flag,
//    with the date "" (the capture records WHETHER, not when).
//  • child_debriefed is the record's own debrief_completed answer; an absent
//    answer reads false — the chase-it direction, never assurance.
//  • never invented: justification, witnessed_by, linked incident, per-staff
//    technique; the child's own views text has no intelligence field and
//    stays capture-visible (noted for the recording-philosophy call).
const RESTRAINT_TYPE_SET = new Set<RestraintRecord["restraint_type"]>(["standing", "seated", "ground", "escort", "other"]);

function restraintRowToRecord(r: Database["public"]["Tables"]["cs_restraint_records"]["Row"]): RestraintRecord | null {
  if (!r.child_id) return null;
  const strings = (j: unknown): string[] => (Array.isArray(j) ? j.map(String) : []);
  const objs = (j: unknown): Record<string, unknown>[] =>
    Array.isArray(j) ? j.map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {})) : [];

  const staff: RestraintStaffEntry[] = objs(r.staff_involved).map((o) => ({
    staff_id: String(o.staff_name ?? o.staff_id ?? ""),
    role: String(o.role_in_incident ?? o.role ?? ""),
    technique: "",
    ...(typeof o.trained === "boolean" ? { team_teach_trained: o.trained } : {}),
  }));

  const injury = (person: string) => (o: Record<string, unknown>): RestraintInjury => ({
    person: String(o.person_name ?? person),
    injury: [o.description, o.body_location].filter(Boolean).map(String).join(" — "),
    treatment: String(o.treatment_given ?? ""),
  });
  const injuries = [
    ...objs(r.injuries_child).map(injury("Child")),
    ...objs(r.injuries_staff).map(injury("Staff")),
  ];

  const start = (r.incident_time ?? "").slice(0, 5);
  let end = "";
  if (start && typeof r.duration_minutes === "number") {
    const [h, m] = start.split(":").map(Number);
    if (!Number.isNaN(h) && !Number.isNaN(m)) {
      const t = (h * 60 + m + r.duration_minutes) % 1440;
      end = `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
    }
  }

  const notifications: RestraintRecord["notifications_sent"] = [];
  if (r.ofsted_notified) notifications.push({ party: "Ofsted", date: "" });
  if (r.parent_carer_notified) notifications.push({ party: "Parent/Carer", date: "" });
  if (r.social_worker_notified) notifications.push({ party: "Social Worker", date: "" });

  const rawType = r.restraint_type ?? "";
  return {
    id: r.id,
    date: r.incident_date ?? r.created_at.slice(0, 10),
    start_time: start,
    end_time: end,
    duration: r.duration_minutes ?? 0,
    child_id: r.child_id,
    staff_involved: staff,
    reason: null,
    restraint_type: (RESTRAINT_TYPE_SET.has(rawType as RestraintRecord["restraint_type"]) ? rawType : "other") as RestraintRecord["restraint_type"],
    antecedent: r.antecedent ?? "",
    behaviour: r.behaviour_description ?? "",
    de_escalation_attempts: strings(r.de_escalation_attempted),
    justification: "",
    description: [r.technique_used, r.outcome].filter(Boolean).join(" — "),
    injuries,
    child_debriefed: r.debrief_completed === true,
    child_debrief_notes: r.debrief_notes ?? "",
    staff_debriefed: null,
    witnessed_by: [],
    review_status: r.manager_reviewed === true ? "reviewed" : "pending_rm",
    review_notes: r.manager_review_notes ?? "",
    reviewed_by: "",
    linked_incident_id: "",
    notifications_sent: notifications,
    body_map_completed: r.body_map_completed === true,
    medical_check_completed: null,
    recorded_by: r.created_by ?? "",
    created_at: r.created_at,
  };
}

// Phase 3: cs_education_events row → EducationRecord (the event-log intelligence
// shape). Columns map 1:1; record_type falls back to the generic "concern"
// (never an off-rolling type) and status to "open" (the unresolved, chase-it
// state) only if a malformed row omitted them — the recorder's answer otherwise.
function eduEventRowToRecord(r: Database["public"]["Tables"]["cs_education_events"]["Row"]): EducationRecord {
  return {
    id: r.id,
    child_id: r.child_id ?? "",
    record_type: (r.record_type ?? "concern") as EducationRecord["record_type"],
    title: r.title ?? "",
    date: r.date ?? r.created_at.slice(0, 10),
    school: r.school ?? undefined,
    details: r.details ?? undefined,
    outcome: r.outcome ?? undefined,
    follow_up_date: r.follow_up_date ?? undefined,
    attendance_status: (r.attendance_status ?? null) as EducationRecord["attendance_status"],
    linked_pep: r.linked_pep ?? undefined,
    staff_id: r.staff_id ?? "",
    status: (r.status ?? "open") as EducationRecord["status"],
    home_id: r.home_id ?? undefined,    created_at: r.created_at,
  };
}

/** What a query found, or the database's error thrown: a read that failed must
 *  not look like an empty list. */
async function rowsOf<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw error;
  return data as T;
}

/** A certificate runs out without anybody touching the record, so whether it is in
 *  date is worked out when it is read rather than taken from when it was saved. */
function withTrainingStatus(record: TrainingRecord): TrainingRecord {
  return { ...record, status: trainingStatus(record) };
}

/** A handover with who has acknowledged it. It is complete once everybody coming on
 *  shift has. */
function readBy(handover: HandoverEntry, signOffs: HandoverSignOff[]): HandoverEntry {
  const { incoming_staff } = handover;
  const allRead = incoming_staff.length > 0 && incoming_staff.every((id) => signOffs.some((s) => s.staff_id === id));
  return {
    ...handover,
    sign_offs: signOffs,
    completed_at: handover.completed_at ?? (allRead ? signOffs[signOffs.length - 1].acknowledged_at : null),
  };
}

async function withSignOffs(handovers: HandoverEntry[]): Promise<HandoverEntry[]> {
  if (handovers.length === 0) return [];
  // Nobody can acknowledge a handover before it is written, so older ones needn't be read.
  const oldest = handovers.map((h) => h.created_at).sort()[0];
  const signOffs = asApp<(HandoverSignOff & { handover_id: string })[]>(await readGenericRecords("handoverSignOffs", oldest));
  return handovers.map((h) => ({
    ...readBy(h, signOffs.filter((s) => s.handover_id === h.id)),
    handover_time: h.handover_time?.slice(0, 5) ?? "", // the database adds the seconds
  }));
}

/** Put a changed item back in its list. Null when it has gone. */
function replaceById<T extends { id: string }>(items: T[], item: T): T | null {
  const i = items.findIndex((existing) => existing.id === item.id);
  if (i < 0) return null;
  items[i] = item;
  return item;
}

/** Store something the in-memory store has just made. A live home reads it back
 *  from its table, so the copy in memory is dropped. */
async function storedNotKept<T extends { id: string }>(
  list: "commsChannels" | "commsMessages" | "commsMessageActions" | "staffTrustNoticeAcks",
  item: T,
  store: (item: T) => Promise<void>,
): Promise<T> {
  if (!sb()) return item;
  const items = getStore()[list] as { id: string }[];
  items.splice(items.findIndex((i) => i.id === item.id), 1);
  await store(item);
  return item;
}

/** What an edit to an inspection may change. */
const INSPECTION_COLS = [
  "inspection_date", "inspection_type", "grade", "inspector_name", "report_reference", "report_url",
  "actions_required", "actions_completed", "summary", "published_at",
] as const satisfies readonly (keyof NewRecord<InspectionRecord>)[];

export const dal = {
  // ── Home ──────────────────────────────────────────────────────────────────
  // The one home this deployment serves. In demo mode this is the seeded home
  // (blanked to an empty identity under NEXT_PUBLIC_CARA_MODE=live); when
  // Supabase is connected it is the row SUPABASE_HOME_ID points at.
  home: {
    async get() {
      const c = sb();
      if (c) return asApp<Home | null>(await sq.getHome(c, homeId()));
      return db.home.get();
    },
  },

  // ── Staff ─────────────────────────────────────────────────────────────────
  staff: {
    async findAll(filters?: { role?: string; employment_type?: string; status?: string }) {
      const c = sb();
      if (c) return asApp<StaffMember[]>(await sq.getStaff(c, homeId(), filters));
      return db.staff.findAll();
    },
    async findById(id: string) {
      const c = sb();
      if (c) return asApp<StaffMember | null>(await sq.getStaffById(c, id));
      return db.staff.findById(id);
    },
    async findActive() {
      const c = sb();
      if (c) return asApp<StaffMember[]>(await sq.getStaff(c, homeId(), { status: "active" }));
      return db.staff.findActive();
    },
    async create(data: Parameters<typeof db.staff.create>[0]) {
      const c = sb();
      if (c) return sq.createStaffMember(c, { ...data, home_id: homeId() });
      return db.staff.create(data);
    },
    /** Pre-employment checks only — the allowlist lives in queries.ts so both
     *  modes write exactly the same set of columns. */
    async updateSaferRecruitment(id: string, data: Parameters<typeof db.staff.update>[1]) {
      const c = sb();
      if (c) return sq.updateStaffSaferRecruitment(c, id, data);
      return db.staff.update(id, sq.saferRecruitmentColumns(data));
    },
  },

  // ── Young People ──────────────────────────────────────────────────────────
  youngPeople: {
    async findAll(status?: string): Promise<YoungPerson[]> {
      const c = sb();
      if (c) return asApp<YoungPerson[]>(await sq.getYoungPeople(c, homeId(), status));
      return db.youngPeople.findAll();
    },
    async findById(id: string): Promise<YoungPerson | null> {
      const c = sb();
      if (c) return asApp<YoungPerson | null>(await sq.getYoungPersonById(c, id));
      return db.youngPeople.findById(id) ?? null;
    },
    async findCurrent(): Promise<YoungPerson[]> {
      const c = sb();
      if (c) return asApp<YoungPerson[]>(await sq.getYoungPeople(c, homeId(), "current"));
      return db.youngPeople.findCurrent();
    },
    async create(data: Parameters<typeof db.youngPeople.create>[0]) {
      const c = sb();
      if (c) return sq.createYoungPerson(c, { ...data, home_id: homeId() });
      return db.youngPeople.create(data);
    },
    async update(id: string, data: Parameters<typeof db.youngPeople.update>[1]) {
      const c = sb();
      if (c) return sq.updateYoungPerson(c, id, data);
      return db.youngPeople.update(id, data);
    },
  },

  // ── Tasks ─────────────────────────────────────────────────────────────────
  tasks: {
    async findAll(filters?: { assigned_to?: string; status?: string; priority?: string; category?: string; overdue?: boolean }) {
      const c = sb();
      if (c) return asApp<Task[]>(await sq.getTasks(c, homeId(), filters));
      return db.tasks.findAll();
    },
    async findById(id: string) {
      const c = sb();
      if (c) return asApp<Task | null>(await sq.getTaskById(c, id));
      return db.tasks.findById(id);
    },
    async findActive() {
      const c = sb();
      if (c) return asApp<Task[]>(await sq.getActiveTasks(c, homeId()));
      return db.tasks.findActive();
    },
    async findOverdue() {
      const c = sb();
      if (c) return asApp<Task[]>(await sq.getTasks(c, homeId(), { overdue: true }));
      return db.tasks.findOverdue();
    },
    async create(data: Parameters<typeof db.tasks.create>[0]) {
      const c = sb();
      if (c) return sq.createTask(c, { ...data, home_id: homeId() } as Parameters<typeof sq.createTask>[1]);
      return db.tasks.create(data);
    },
    async update(id: string, data: Parameters<typeof db.tasks.update>[1]) {
      const c = sb();
      if (c) return sq.updateTask(c, id, data);
      return db.tasks.update(id, data);
    },
  },

  // ── Incidents ─────────────────────────────────────────────────────────────
  incidents: {
    async findAll(filters?: { status?: string; child_id?: string; needs_oversight?: boolean }): Promise<Incident[]> {
      const c = sb();
      if (c) return asApp<Incident[]>(await sq.getIncidents(c, homeId(), filters));
      return db.incidents.findAll();
    },
    async findById(id: string): Promise<Incident | null> {
      const c = sb();
      if (c) return asApp<Incident | null>(await sq.getIncidentById(c, id));
      return db.incidents.findById(id) ?? null;
    },
    async create(data: Parameters<typeof db.incidents.create>[0]) {
      const c = sb();
      if (c) return sq.createIncident(c, { ...data, home_id: homeId() } as unknown as Parameters<typeof sq.createIncident>[1]);
      return db.incidents.create(data);
    },
    async update(id: string, data: Parameters<typeof db.incidents.update>[1]) {
      const c = sb();
      if (c) return sq.updateIncident(c, id, data as Parameters<typeof sq.updateIncident>[2]);
      return db.incidents.update(id, data);
    },
    async addOversight(id: string, note: string, by: string) {
      const c = sb();
      if (c) return sq.updateIncident(c, id, { oversight_note: note, oversight_by: by, oversight_at: new Date().toISOString() });
      return db.incidents.addOversight(id, note, by);
    },
  },

  // ── Missing Episodes ──────────────────────────────────────────────────────
  missingEpisodes: {
    async findAll(filters?: { child_id?: string; status?: string; risk_level?: string }): Promise<MissingEpisode[]> {
      const c = sb();
      if (c) return asApp<MissingEpisode[]>(await sq.getMissingEpisodes(c, homeId(), filters));
      return db.missingEpisodes.findAll();
    },
    async findById(id: string): Promise<MissingEpisode | null> {
      const c = sb();
      if (c) {
        const { data } = await c.from("missing_episodes").select("*").eq("id", id).maybeSingle();
        return (data as unknown as MissingEpisode | null) ?? null;
      }
      return db.missingEpisodes.findById(id) ?? null;
    },
    async create(data: Parameters<typeof db.missingEpisodes.create>[0]) {
      const c = sb();
      if (c) return sq.createMissingEpisode(c, { ...data, home_id: homeId() } as Parameters<typeof sq.createMissingEpisode>[1]);
      return db.missingEpisodes.create(data);
    },
    async patch(id: string, data: Parameters<typeof db.missingEpisodes.patch>[1]) {
      const c = sb();
      if (c) {
        const { data: row, error } = await c.from("missing_episodes").update(data as never).eq("id", id).select().single();
        if (error) throw error; // supabase-js returns a refusal rather than throwing it
        return row;
      }
      return db.missingEpisodes.patch(id, data);
    },
  },

  // ── Shifts ────────────────────────────────────────────────────────────────
  shifts: {
    /** A live home gives the next seven days, the demo everything it has. */
    async findAll(): Promise<Shift[]> {
      return sb() ? readShifts(todayStr(), daysFromNow(6)) : db.shifts.findAll();
    },
    /** Both days included. */
    async findBetween(from: string, to: string): Promise<Shift[]> {
      if (sb()) return readShifts(from, to);
      return db.shifts.findAll().filter((s) => s.date >= from && s.date <= to);
    },
    /** Who is due in today, without anybody marked absent. */
    async findToday(): Promise<Shift[]> {
      return (await dal.shifts.findBetween(todayStr(), todayStr())).filter((s) => !isAbsent(s));
    },
    async findByStaff(staffId: string): Promise<Shift[]> {
      return sb() ? readShiftsOf(staffId) : db.shifts.findByStaff(staffId);
    },
    async findById(id: string): Promise<Shift | null> {
      return sb() ? readShift(id) : db.shifts.findAll().find((s) => s.id === id) ?? null;
    },
    /** All of them or, if any is refused, none. */
    async create(shifts: NewShift[]): Promise<Shift[]> {
      if (sb()) return saveShifts(shifts);
      return shifts.map((shift) => db.shifts.create({
        ...shift, staff_id: shift.staff_id ?? "", is_open_shift: !shift.staff_id, status: "scheduled", home_id: homeId(),
        break_minutes: 0, overtime_minutes: 0, actual_start: null, actual_end: null, clock_in_at: null, clock_out_at: null,
      }));
    },
    /** Null when it is no longer on the rota. */
    async update(id: string, change: ShiftChange): Promise<Shift | null> {
      if (sb()) return changeShift(id, change);
      return db.shifts.update(id, change);
    },
    /** Confirm what is still waiting to be published, and say which shifts those were. */
    async publish(from: string, to: string): Promise<Shift[]> {
      if (sb()) return publishShifts(from, to);
      const waiting = (await dal.shifts.findBetween(from, to)).filter((s) => s.status === "scheduled" && !s.is_open_shift);
      return waiting.map((s) => ({ ...s, ...db.shifts.update(s.id, { status: "confirmed" }) }));
    },
    /** All of them or, if any is refused, none. */
    async handOver(handovers: ShiftHandover[]): Promise<void> {
      if (sb()) return handOverShifts(handovers);
      for (const { shift, to } of handovers) db.shifts.update(shift.id, { staff_id: to });
    },
  },

  // ── Leave ─────────────────────────────────────────────────────────────────
  //
  // There was a second accessor, dal.leaveRequests, reading
  // getStore().leaveRequests with no Supabase path at all. It was not a
  // different collection: db.leave reads that same array, so in demo mode the
  // two returned identical rows and the duplication was invisible. On a live
  // tenant this one queries leave_requests and that one returned the array
  // live-mode had already emptied at module load.
  //
  // Ten routes read the empty one — staffing cover, rota generation, conflict
  // detection, retention risk, staff wellbeing, org risk and the inspection
  // evidence pack among them. Collapsed onto this accessor. The store array
  // stays, because it is this accessor's own demo-mode source.
  leave: {
    async findAll(filters?: { staff_id?: string; status?: string; leave_type?: string }) {
      const c = sb();
      if (c) return asApp<LeaveRequest[]>(await sq.getLeaveRequests(c, homeId(), filters));
      return db.leave.findAll();
    },
    async findPending() {
      const c = sb();
      if (c) return asApp<LeaveRequest[]>(await sq.getLeaveRequests(c, homeId(), { status: "pending" }));
      return db.leave.findPending();
    },
    async findOnLeaveToday() {
      const c = sb();
      if (c) return asApp<LeaveRequest[]>(await sq.getLeaveOnDate(c, homeId(), todayStr()));
      return db.leave.findOnLeaveToday();
    },
    async create(data: Parameters<typeof db.leave.create>[0]): Promise<LeaveRequest> {
      const c = sb();
      if (c) return asApp<LeaveRequest>(await sq.createLeaveRequest(c, { ...data, home_id: homeId() }));
      return db.leave.create(data);
    },
    // Approve / decline / return-to-work. Until this existed the catch-all
    // answered 405 to every leave PATCH on live, and the page faked approval
    // with a local override that vanished on refresh.
    async update(id: string, data: Partial<LeaveRequest>) {
      const c = sb();
      if (c) return asApp<LeaveRequest>(await sq.updateLeaveRequest(c, homeId(), id, data as Record<string, unknown>));
      return db.leave.update(id, data);
    },
  },

  // ── Training ──────────────────────────────────────────────────────────────
  //
  // Same story as leave: dal.trainingRecords was a read-only duplicate over
  // getStore().trainingRecords, the very array db.training falls back to, and
  // seventeen routes used it — every inspection and workforce-intelligence
  // route, plus the Ofsted workforce evidence export and the staff compliance
  // summary. All of them reported zero training on Oak House while
  // training_records held the rows. Collapsed onto this accessor.
  training: {
    async findAll(filters?: { staff_id?: string; category?: string }) {
      const c = sb();
      if (c) return asApp<TrainingRecord[]>(await sq.getTrainingRecords(c, homeId(), filters)).map(withTrainingStatus);
      return db.training.findAll();
    },
    async findByStaff(staffId: string) {
      const c = sb();
      if (c) return asApp<TrainingRecord[]>(await sq.getTrainingRecords(c, homeId(), { staff_id: staffId })).map(withTrainingStatus);
      return db.training.findByStaff(staffId);
    },
    async create(data: Omit<TrainingRecord, "id" | "created_at" | "updated_at" | "updated_by">): Promise<TrainingRecord> {
      const c = sb();
      if (c) return rowsOf<TrainingRecord>(c.from("training_records").insert({ ...data, home_id: homeId() } as never).select().single());
      const now = new Date().toISOString();
      return db.training.create({ ...data, id: generateId("trn"), created_at: now, updated_at: now, updated_by: data.created_by });
    },
  },

  // ── Medications ───────────────────────────────────────────────────────────
  medications: {
    async findAll(childId?: string) {
      const c = sb();
      if (c) return asApp<Medication[]>(await sq.getMedications(c, homeId(), childId));
      return db.medications.findAll();
    },
    async findByChild(childId: string) {
      const c = sb();
      if (c) return asApp<Medication[]>(await sq.getMedications(c, homeId(), childId));
      return db.medications.findByChild(childId);
    },
    async create(data: Parameters<typeof db.medications.create>[0]) {
      const c = sb();
      if (c) return sq.createMedication(c, { ...data, home_id: homeId() });
      return db.medications.create(data);
    },
  },

  medicationAdministrations: {
    async findAll(filters?: { child_id?: string; medication_id?: string; since?: string }) {
      const c = sb();
      if (c) return asApp<MedicationAdministration[]>(await sq.getMedicationAdministrations(c, homeId(), filters));
      return db.medicationAdministrations.findAll();
    },
  },

  // ── Daily Log ─────────────────────────────────────────────────────────────
  dailyLog: {
    async findAll(filters?: { child_id?: string; date?: string; entry_type?: string; days?: number }): Promise<DailyLogEntry[]> {
      const c = sb();
      if (c) return asApp<DailyLogEntry[]>(await sq.getDailyLog(c, homeId(), filters));
      return db.dailyLog.findAll();
    },
    async findByChild(childId: string): Promise<DailyLogEntry[]> {
      const c = sb();
      if (c) return asApp<DailyLogEntry[]>(await sq.getDailyLog(c, homeId(), { child_id: childId }));
      return db.dailyLog.findByChild(childId);
    },
    async create(data: Parameters<typeof db.dailyLog.create>[0]) {
      const c = sb();
      if (c) return sq.createDailyLogEntry(c, { ...data, home_id: homeId() } as Parameters<typeof sq.createDailyLogEntry>[1]);
      return db.dailyLog.create(data);
    },
  },

  // ── Supervisions ──────────────────────────────────────────────────────────
  supervisions: {
    async findAll(filters?: { staff_id?: string; supervisor_id?: string; status?: string; overdue?: boolean }) {
      const c = sb();
      if (c) return (await sq.getSupervisions(c, homeId(), filters)).map(supervisionRowToSupervision);
      // In-memory fallback: apply the same filters client-side so demo mode
      // matches live behavior. The primitives (findByStaff, findScheduled,
      // etc.) exist on store.supervisions if a single-filter fast path is ever
      // needed; findAll+filter keeps parity for the multi-filter case.
      let list = db.supervisions.findAll();
      if (filters?.staff_id) list = list.filter((s) => s.staff_id === filters.staff_id);
      if (filters?.supervisor_id) list = list.filter((s) => s.supervisor_id === filters.supervisor_id);
      if (filters?.status) list = list.filter((s) => s.status === filters.status);
      if (filters?.overdue) {
        const today = todayStr();
        list = list.filter((s) => s.status === "scheduled" && s.scheduled_date < today);
      }
      return list;
    },
    async findById(id: string) {
      const c = sb();
      if (c) {
        const row = await sq.getSupervisionById(c, id);
        return row && supervisionRowToSupervision(row);
      }
      return db.supervisions.findById(id);
    },
    async create(data: Parameters<typeof db.supervisions.create>[0]) {
      const c = sb();
      if (c) return asApp<Supervision>(await sq.createSupervision(c, { ...data, home_id: homeId() }));
      return db.supervisions.create(data);
    },
    async update(id: string, data: Parameters<typeof db.supervisions.update>[1]) {
      const c = sb();
      if (c) return asApp<Supervision>(await sq.updateSupervision(c, id, data));
      return db.supervisions.update(id, data);
    },
  },

  // ── Documents ─────────────────────────────────────────────────────────────
  documents: {
    async findAll(filters?: { category?: string; requires_read_sign?: boolean }) {
      const c = sb();
      if (c) return asApp<Document[]>(await sq.getDocuments(c, homeId(), filters));
      return db.documents.findAll();
    },
    async findById(id: string) {
      const c = sb();
      if (c) {
        // Some reviewed documents were pasted in and have no file, so no uuid.
        if (!idOrNull(id)) return null;
        const { data, error } = await c.from("documents").select("*").eq("home_id", homeId()).eq("id", id).maybeSingle();
        if (error) throw error;
        return asApp<Document | null>(data);
      }
      return db.documents.findById(id) ?? null;
    },
    async create(data: Parameters<typeof db.documents.create>[0]) {
      const c = sb();
      if (c) return sq.createDocument(c, { ...data, home_id: homeId() });
      return db.documents.create(data);
    },
  },

  documentReadReceipts: {
    async findAll(): Promise<DocumentReadReceipt[]> {
      if (!sb()) return db.documentReadReceipts.findAll();
      return dal.documentReadReceipts.findByDocuments((await dal.documents.findAll()).map((doc) => doc.id));
    },
    async findByDocument(docId: string) {
      const c = sb();
      if (c) return asApp<DocumentReadReceipt[]>(await sq.getDocumentReadReceipts(c, [docId]));
      return db.documentReadReceipts.findByDocument(docId);
    },
    // Receipts for a set of documents in ONE query — the live-safe way to get a
    // home's receipts (the document ids are already home-scoped), so the bulk
    // documents endpoint no longer needs a home-wide store read (empty on live).
    async findByDocuments(docIds: string[]): Promise<DocumentReadReceipt[]> {
      if (docIds.length === 0) return [];
      const c = sb();
      if (c) return asApp<DocumentReadReceipt[]>(await sq.getDocumentReadReceipts(c, docIds));
      const set = new Set(docIds);
      return db.documentReadReceipts.findAll().filter((r) => set.has(r.document_id));
    },
    async upsertSignature(docId: string, staffId: string) {
      const c = sb();
      if (c) return asApp<DocumentReadReceipt>(await sq.signDocument(c, docId, staffId));
      return db.documentReadReceipts.upsertSignature(docId, staffId);
    },
  },

  // ── Expenses ──────────────────────────────────────────────────────────────
  expenses: {
    async findAll(filters?: { status?: string; submitted_by?: string }) {
      const c = sb();
      if (c) return asApp<Expense[]>(await sq.getExpenses(c, homeId(), filters));
      return db.expenses.findAll();
    },
    async create(data: Parameters<typeof db.expenses.create>[0]) {
      const c = sb();
      if (c) return sq.createExpense(c, { ...data, home_id: homeId() } as Parameters<typeof sq.createExpense>[1]);
      return db.expenses.create(data);
    },
    async update(id: string, data: Parameters<typeof db.expenses.update>[1]) {
      const c = sb();
      if (c) return sq.updateExpense(c, id, data);
      return db.expenses.update(id, data);
    },
  },

  // ── Care Forms ────────────────────────────────────────────────────────────
  careForms: {
    async findAll(filters?: { status?: string; form_type?: string; linked_child_id?: string; priority?: string; pending_review?: boolean }) {
      const c = sb();
      if (c) return asApp<CareForm[]>(await sq.getCareForms(c, homeId(), filters));
      return db.careForms.findAll();
    },
    async findById(id: string) {
      const c = sb();
      if (c) return asApp<CareForm | null>(await sq.getCareFormById(c, id));
      return db.careForms.findById(id);
    },
    async create(data: Parameters<typeof db.careForms.create>[0]) {
      const c = sb();
      if (c) return sq.createCareForm(c, { ...data, home_id: homeId() } as Parameters<typeof sq.createCareForm>[1]);
      return db.careForms.create(data);
    },
    async update(id: string, data: Parameters<typeof db.careForms.update>[1]) {
      const c = sb();
      if (c) return sq.updateCareForm(c, id, data as Parameters<typeof sq.updateCareForm>[2]);
      return db.careForms.update(id, data);
    },
    async submit(id: string, by: string) {
      const c = sb();
      if (c) return sq.updateCareForm(c, id, { status: "submitted", submitted_at: new Date().toISOString(), submitted_by: by, updated_by: by });
      return db.careForms.submit(id, by);
    },
    async approve(id: string, by: string, notes?: string) {
      const c = sb();
      if (c) return sq.updateCareForm(c, id, { status: "approved", approved_at: new Date().toISOString(), approved_by: by, reviewed_by: by, reviewed_at: new Date().toISOString(), review_notes: notes ?? null, updated_by: by });
      return db.careForms.approve(id, by, notes);
    },
  },

  // ── QA Audits ─────────────────────────────────────────────────────────────
  //
  // A third name for the same alias problem: dal.audits returned
  // db.audits.findAll() with no Supabase path, over the very array this
  // accessor falls back to. Four routes used it — conflict detection, the
  // inspection evidence pack, the SOP reality check and the event-stream shape
  // — and all four read an empty list on live while qa_audits held the rows.
  // Collapsed onto this accessor.
  //
  // NOT collapsed: dal.qaAuditRecords. Despite the name it is not this record
  // in another shape. Audit carries findings and actions as COUNTS and the
  // qa_audits table stores them as single text columns; QAAuditRecord carries
  // findings, strengths and areas_for_improvement as lists and actions as
  // structured QAAuditAction objects, plus auditor, scope, overall_rating and
  // notes, none of which qa_audits has anywhere to put. Merging the two would
  // discard the audit's substance and keep its score. It needs columns or a
  // table of its own, which is Tier 1 work rather than a rename.
  qaAudits: {
    async findAll(filters?: { status?: string; category?: string }) {
      const c = sb();
      if (c) return (await sq.getQaAudits(c, homeId(), filters)).map(qaAuditRowToAudit);
      return db.audits.findAll();
    },
    async findById(id: string): Promise<Audit | null> {
      const c = sb();
      if (c) return (await sq.getQaAudits(c, homeId())).map(qaAuditRowToAudit).find((a) => a.id === id) ?? null;
      return db.audits.findById(id) ?? null;
    },
    async create(data: Parameters<typeof db.audits.create>[0]) {
      const c = sb();
      if (c) return qaAuditRowToAudit(await sq.createQaAudit(c, { ...data, home_id: homeId() } as unknown as Parameters<typeof sq.createQaAudit>[1]));
      return db.audits.create(data);
    },
    async update(id: string, data: Parameters<typeof db.audits.update>[1]) {
      const c = sb();
      if (c) return qaAuditRowToAudit(await sq.updateQaAudit(c, id, { ...data, updated_at: new Date().toISOString() } as unknown as Parameters<typeof sq.updateQaAudit>[2]));
      return db.audits.update(id, data);
    },
  },

  // ── Maintenance ───────────────────────────────────────────────────────────
  maintenance: {
    async findAll(filters?: { status?: string; priority?: string }) {
      const c = sb();
      if (c) return asApp<MaintenanceItem[]>(await sq.getMaintenanceItems(c, homeId(), filters));
      return db.maintenance.findAll();
    },
    async findById(id: string) {
      const c = sb();
      if (c) {
        return asApp<MaintenanceItem | null>(await sq.getMaintenanceItemById(c, id));
      }
      return db.maintenance.findById(id);
    },
    async create(data: Parameters<typeof db.maintenance.create>[0]) {
      const c = sb();
      if (c) return sq.createMaintenanceItem(c, { ...data, home_id: homeId() } as Parameters<typeof sq.createMaintenanceItem>[1]);
      return db.maintenance.create(data);
    },
    async update(id: string, data: Parameters<typeof db.maintenance.update>[1]) {
      const c = sb();
      if (c) return sq.updateMaintenanceItem(c, id, data);
      return db.maintenance.update(id, data);
    },
  },

  // ── Chronology ────────────────────────────────────────────────────────────
  chronology: {
    async findAll() {
      const c = sb();
      if (c) return asApp<ChronologyEntry[]>(await sq.getChronologyEntries(c, homeId()));
      return db.chronology.findAll();
    },
    async findByChild(childId: string) {
      const c = sb();
      if (c) return asApp<ChronologyEntry[]>(await sq.getChronologyEntries(c, homeId(), childId));
      return db.chronology.findByChild(childId);
    },
    async create(data: Parameters<typeof db.chronology.create>[0]) {
      const c = sb();
      if (c) return sq.createChronologyEntry(c, { ...data, home_id: homeId() } as Parameters<typeof sq.createChronologyEntry>[1]);
      return db.chronology.create(data);
    },
  },

  // ── Handovers ─────────────────────────────────────────────────────────────
  handovers: {
    /** The last ten unless asked for more. */
    async findAll(limit?: number): Promise<HandoverEntry[]> {
      const c = sb();
      if (c) return withSignOffs(asApp<HandoverEntry[]>(await sq.getHandovers(c, homeId(), limit)));
      return db.handovers.findAll();
    },
    async findById(id: string): Promise<HandoverEntry | null> {
      const c = sb();
      if (!c) return db.handovers.findById(id);
      if (!idOrNull(id)) return null;
      const row = await rowsOf<HandoverEntry | null>(c.from("handovers").select("*").eq("home_id", homeId()).eq("id", id).maybeSingle());
      return row && (await withSignOffs([row]))[0];
    },
    async create(data: Parameters<typeof db.handovers.create>[0]): Promise<HandoverEntry> {
      const c = sb();
      if (!c) return db.handovers.create(data);
      const row = asApp<HandoverEntry>(await sq.createHandover(c, { ...data, home_id: homeId() } as unknown as Parameters<typeof sq.createHandover>[1]));
      return { ...row, sign_offs: [] };
    },
    /** False when they had already acknowledged it. On a live home each
     *  acknowledgement is a record of its own, so two people reading a handover at
     *  the same moment are both kept. */
    async acknowledge(handover: HandoverEntry, signOff: HandoverSignOff): Promise<boolean> {
      const staffId = signOff.staff_id;
      if (sb()) {
        const { created } = await saveGenericRecord({
          recordType: "handoverSignOffs", sourceKey: `${handover.id}:${staffId}`, staffId, createdBy: staffId,
          data: { ...signOff, handover_id: handover.id },
        });
        return created;
      }
      if (handover.sign_offs.some((s) => s.staff_id === staffId)) return false;
      db.handovers.update(handover.id, readBy(handover, [...handover.sign_offs, signOff]));
      return true;
    },
  },

  // ── Buildings ─────────────────────────────────────────────────────────────
  buildings: {
    async findAll() {
      const c = sb();
      if (c) return asApp<Building[]>(await sq.getBuildings(c, homeId()));
      return facilityStore.buildings.findAll();
    },
    async findById(id: string) {
      const c = sb();
      if (c) return rowsOf<Building | null>(c.from("buildings").select("*").eq("home_id", homeId()).eq("id", id).maybeSingle());
      return facilityStore.buildings.findById(id);
    },
    async create(data: Partial<Parameters<typeof sq.createBuilding>[1]>) {
      const c = sb();
      if (c) return sq.createBuilding(c, { ...data, home_id: homeId() });
      return facilityStore.buildings.create(data);
    },
  },

  buildingChecks: {
    async findAll(buildingId?: string) {
      const c = sb();
      if (c) return asApp<BuildingCheck[]>(await sq.getBuildingChecks(c, homeId(), buildingId));
      return facilityStore.buildingChecks.findAll();
    },
    async create(data: Parameters<typeof facilityStore.buildingChecks.create>[0]): Promise<BuildingCheck> {
      const c = sb();
      if (c) return asApp<BuildingCheck>(await sq.createBuildingCheck(c, { ...data, home_id: homeId() } as unknown as Parameters<typeof sq.createBuildingCheck>[1]));
      return facilityStore.buildingChecks.create(data);
    },
    /** Marks a failed check as put right. Null when there is no such check still open. */
    async resolve(id: string, note: string): Promise<BuildingCheck | null> {
      const c = sb();
      const check = c
        ? await rowsOf<BuildingCheck | null>(c.from("building_checks").select("*").eq("home_id", homeId()).eq("id", id).maybeSingle())
        : facilityStore.buildingChecks.findAll().find((existing) => existing.id === id);
      if (check?.status !== "failed") return null;
      const change = { status: "completed" as const, manager_oversight: true, notes: [check.notes, note].filter(Boolean).join("\n") };
      if (!c) return Object.assign(check, change);
      return rowsOf<BuildingCheck | null>(
        c.from("building_checks").update(change).eq("home_id", homeId()).eq("id", id).eq("status", "failed").select().maybeSingle(),
      );
    },
  },

  // ── Vehicles ──────────────────────────────────────────────────────────────
  vehicles: {
    async findAll() {
      const c = sb();
      if (c) return asApp<Vehicle[]>(await sq.getVehicles(c, homeId()));
      return facilityStore.vehicles.findAll();
    },
    async findById(id: string): Promise<Vehicle | null> {
      const c = sb();
      if (!c) return facilityStore.vehicles.findById(id) ?? null;
      if (!idOrNull(id)) return null;
      return rowsOf<Vehicle | null>(c.from("vehicles").select("*").eq("home_id", homeId()).eq("id", id).maybeSingle());
    },
    async create(data: Partial<Parameters<typeof sq.createVehicle>[1]>) {
      const c = sb();
      if (c) return sq.createVehicle(c, { ...data, home_id: homeId() });
      return facilityStore.vehicles.create(data);
    },
    /** Null when there is no such vehicle. */
    async setStatus(id: string, status: Vehicle["status"]): Promise<Vehicle | null> {
      const c = sb();
      if (c) {
        if (!idOrNull(id)) return null;
        return rowsOf<Vehicle | null>(c.from("vehicles").update({ status }).eq("home_id", homeId()).eq("id", id).select().maybeSingle());
      }
      const vehicle = facilityStore.vehicles.findById(id);
      return vehicle ? Object.assign(vehicle, { status }) : null;
    },
  },

  vehicleChecks: {
    async findAll(vehicleId?: string) {
      const c = sb();
      if (c) return asApp<VehicleCheck[]>(await sq.getVehicleChecks(c, homeId(), vehicleId));
      return facilityStore.vehicleChecks.findAll();
    },
    async create(data: Parameters<typeof facilityStore.vehicleChecks.create>[0]): Promise<VehicleCheck> {
      const c = sb();
      if (c) return asApp<VehicleCheck>(await sq.createVehicleCheck(c, { ...data, home_id: homeId() } as unknown as Parameters<typeof sq.createVehicleCheck>[1]));
      return facilityStore.vehicleChecks.create(data);
    },
  },

  // ── Notifications ─────────────────────────────────────────────────────────
  notifications: {
    /** Recipient-scoped read. `unreadOnly` defaults to true (inbox badge); the
     *  notifications page passes false for the full list. */
    async findForUser(userId: string, opts?: { unreadOnly?: boolean }) {
      const c = sb();
      if (c) return asApp<AppNotification[]>(await sq.getNotifications(c, homeId(), userId, opts));
      const unread = db.notifications.findForUser(userId);
      if (opts?.unreadOnly !== false) return unread;
      return db.notifications.findAll().filter((n) => n.recipient_id === userId);
    },
    /** Read-receipt write, scoped to the recipient so a guessed id can't clear
     *  someone else's notification. Returns null when it isn't theirs. */
    async markRead(id: string, userId: string, read: boolean, readAt: string | null) {
      const c = sb();
      if (c) return asApp<AppNotification | null>(await sq.markNotificationRead(c, id, userId, read, readAt));
      const existing = db.notifications.findAll().find((n) => n.id === id);
      if (!existing || existing.recipient_id !== userId) return null;
      return db.notifications.patch(id, { read, read_at: readAt });
    },
    async create(data: Parameters<typeof db.notifications.create>[0]) {
      const c = sb();
      if (c) return sq.createNotification(c, { ...data, home_id: homeId() } as Parameters<typeof sq.createNotification>[1]);
      return db.notifications.create(data);
    },
  },

  // ── Safer Recruitment ─────────────────────────────────────────────────────
  vacancies: {
    async findAll(): Promise<Vacancy[]> {
      const c = sb();
      if (c) return (await sq.getVacancies(c, homeId())) as Vacancy[];
      return db.vacancies.findAll();
    },
    async findById(id: string): Promise<Vacancy | null> {
      const c = sb();
      if (c) return (await sq.getVacancyById(c, id)) as Vacancy | null;
      return db.vacancies.findById(id) ?? null;
    },
  },

  candidateProfiles: {
    async findAll(vacancyId?: string): Promise<CandidateProfile[]> {
      const c = sb();
      if (c) return (await sq.getCandidateProfiles(c, homeId(), vacancyId)) as CandidateProfile[];
      return db.candidateProfiles.findAll();
    },
    async findById(id: string): Promise<CandidateProfile | null> {
      const c = sb();
      if (c) return (await sq.getCandidateById(c, id)) as CandidateProfile | null;
      return db.candidateProfiles.findById(id) ?? null;
    },
    async create(data: Partial<CandidateProfile>): Promise<CandidateProfile> {
      const c = sb();
      if (c) return (await sq.createCandidateProfile(c, { ...data, home_id: homeId() })) as unknown as CandidateProfile;
      return db.candidateProfiles.create(data);
    },
    async update(id: string, data: Partial<CandidateProfile>): Promise<CandidateProfile | null> {
      const c = sb();
      if (c) return (await sq.updateCandidateProfile(c, id, data)) as CandidateProfile | null;
      return db.candidateProfiles.update(id, data);
    },
  },

  candidateChecks: {
    async findAll(): Promise<CandidateCheck[]> {
      const c = sb();
      if (c) return (await sq.getAllCandidateChecks(c)) as CandidateCheck[];
      return getStore().candidateChecks ?? [];
    },
    async findByCandidate(candidateId: string): Promise<CandidateCheck[]> {
      const c = sb();
      if (c) return (await sq.getCandidateChecks(c, candidateId)) as CandidateCheck[];
      return db.candidateChecks.findByCandidate(candidateId);
    },
    async create(data: Partial<CandidateCheck>): Promise<CandidateCheck> {
      const c = sb();
      if (c) return (await sq.createCandidateCheck(c, data as CandidateCheckRow)) as unknown as CandidateCheck;
      return db.candidateChecks.create(data);
    },
    async update(id: string, data: Partial<CandidateCheck>): Promise<CandidateCheck | null> {
      const c = sb();
      if (c) return (await sq.updateCandidateCheck(c, id, data as CandidateCheckRow)) as CandidateCheck | null;
      return db.candidateChecks.update(id, data);
    },
  },

  candidateReferences: {
    async findAll(): Promise<CandidateReference[]> {
      const c = sb();
      if (c) return (await sq.getAllCandidateReferences(c)) as unknown as CandidateReference[];
      return getStore().candidateReferences ?? [];
    },
    async findById(id: string): Promise<CandidateReference | null> {
      const c = sb();
      if (c) return (await sq.getCandidateReferenceById(c, id)) as unknown as CandidateReference | null;
      return db.candidateReferences.findById(id) ?? null;
    },
    async findByCandidate(candidateId: string): Promise<CandidateReference[]> {
      const c = sb();
      if (c) return (await sq.getCandidateReferences(c, candidateId)) as unknown as CandidateReference[];
      return db.candidateReferences.findByCandidate(candidateId);
    },
    async create(data: Partial<CandidateReference>): Promise<CandidateReference> {
      const c = sb();
      if (c) return (await sq.createCandidateReference(c, data as unknown as CandidateReferenceRow)) as unknown as CandidateReference;
      return db.candidateReferences.create(data);
    },
    async update(id: string, data: Partial<CandidateReference>): Promise<CandidateReference | null> {
      const c = sb();
      if (c) return (await sq.updateCandidateReference(c, id, data as unknown as CandidateReferenceRow)) as unknown as CandidateReference | null;
      return db.candidateReferences.update(id, data);
    },
  },

  // The rest of a candidate's file has no table of its own.
  employmentHistory: savedList("employmentHistory", db.employmentHistory),
  gapExplanations: savedList("gapExplanations", db.gapExplanations),
  candidateInterviews: savedList("candidateInterviews", db.candidateInterviews),
  conditionalOffers: savedList("conditionalOffers", db.conditionalOffers),
  recruitmentAudit: savedList("recruitmentAudit", db.recruitmentAudit),

  // ── Inspection history (Phase 2: inspection_history table) ────────────────
  // Untyped table (not yet in generated types) → loose SB client + cast.
  inspectionHistory: {
    async findAll(): Promise<InspectionRecord[]> {
      const c = sb();
      if (!c) return db.inspectionHistory.findAll();
      const { data, error } = await (c as unknown as SB)
        .from("inspection_history").select("*")
        .eq("home_id", homeId()).order("inspection_date", { ascending: false });
      if (error) throw new RecordingError("inspection_history", error);
      return (data ?? []) as InspectionRecord[];
    },
    async latest(): Promise<InspectionRecord | null> {
      return (await dal.inspectionHistory.findAll())[0] ?? null;
    },
    async create(data: NewRecord<InspectionRecord>): Promise<InspectionRecord> {
      const c = sb();
      if (!c) return db.inspectionHistory.create(data);
      const { data: created, error } = await (c as unknown as SB)
        .from("inspection_history").insert({ ...data, home_id: homeId() }).select().single();
      if (error) throw new RecordingError("inspection_history", error);
      return created as InspectionRecord;
    },
    async update(id: string, data: Partial<NewRecord<InspectionRecord>>): Promise<InspectionRecord | null> {
      const c = sb();
      if (!c) return db.inspectionHistory.update(id, data);
      const changes = Object.fromEntries(INSPECTION_COLS.filter((col) => data[col] !== undefined).map((col) => [col, data[col]]));
      const { data: updated, error } = await (c as unknown as SB)
        .from("inspection_history").update({ ...changes, updated_at: new Date().toISOString() })
        .eq("id", id).eq("home_id", homeId())
        .select().maybeSingle();
      if (error) throw new RecordingError("inspection_history", error);
      return (updated as InspectionRecord | null) ?? null;
    },
  },

  // ── Comms Centre (own comms_* tables, migration 403; reads + stateful writes live-safe) ──
  commsChannels: {
    async findForHome(homeId: string): Promise<CommsChannel[]> {
      const c = sb();
      if (c) {
        const sbx = c as unknown as SB;
        const existing = await rowsOf<{ id: string }[]>(sbx.from("comms_channels").select("id").eq("home_id", homeId).limit(1));
        if (existing.length === 0) {
          // Seed the structural default channels only (deterministic ids, idempotent) — NEVER the
          // demo message threads, which carry seed-staff authors (would violate seeded-actors on live).
          const now = new Date().toISOString();
          const defs: Array<{ type: string; name: string; access: string; sensitivity: string; allowed_roles?: string[] }> = [
            // seed-actor-ok: these are structural comms channel TYPES (created_by "system"), not seeded persons; "home_announcements" only resembles a home_* id.
            { type: "home_announcements", name: "Whole Home Announcements", access: "all_staff", sensitivity: "internal" },
            { type: "shift_handover", name: "Shift Handover", access: "on_shift", sensitivity: "internal" },
            { type: "managers_seniors", name: "Managers & Seniors", access: "managers", sensitivity: "confidential" },
            { type: "waking_night", name: "Waking Night Team", access: "role_restricted", sensitivity: "internal", allowed_roles: ["waking_night", "team_leader", "deputy_manager", "registered_manager"] },
            { type: "medication_updates", name: "Medication Updates", access: "on_shift", sensitivity: "confidential" },
            { type: "safeguarding_alerts", name: "Safeguarding Alerts", access: "safeguarding", sensitivity: "restricted" },
            { type: "rota_cover", name: "Rota Cover Requests", access: "all_staff", sensitivity: "internal" },
            { type: "health_safety", name: "Health & Safety", access: "all_staff", sensitivity: "internal" },
            { type: "maintenance", name: "Maintenance", access: "all_staff", sensitivity: "internal" },
            { type: "training_policy", name: "Training & Policy Updates", access: "all_staff", sensitivity: "internal" },
            { type: "keywork_sessions", name: "Key Work & Sessions", access: "on_shift", sensitivity: "confidential" },
            { type: "emergency_broadcast", name: "Emergency Broadcasts", access: "all_staff", sensitivity: "internal" },
          ];
          await rowsOf(sbx.from("comms_channels").upsert(defs.map((d) => ({
            id: `ch_${homeId}_${d.type}`, home_id: homeId, type: d.type, name: d.name, description: null,
            access: d.access, allowed_roles: d.allowed_roles ?? [], linked_child_id: null, linked_incident_id: null,
            sensitivity: d.sensitivity, is_archived: false, created_by: "system", created_at: now, updated_at: now,
          }))));
        }
        return rowsOf<CommsChannel[]>(sbx.from("comms_channels").select("*").eq("home_id", homeId).eq("is_archived", false));
      }
      return db.commsChannels.findForHome(homeId);
    },
    async findById(id: string): Promise<CommsChannel | null> {
      const c = sb();
      if (c) {
        return rowsOf<CommsChannel | null>((c as unknown as SB).from("comms_channels").select("*").eq("id", id).maybeSingle());
      }
      return db.commsChannels.findById(id) ?? null;
    },
    async create(data: Parameters<typeof db.commsChannels.create>[0]): Promise<CommsChannel> {
      return storedNotKept("commsChannels", db.commsChannels.create(data), persistCommsChannel);
    },
  },

  commsMessages: {
    async findForHome(homeId: string): Promise<CommsMessage[]> {
      const c = sb();
      if (!c) return db.commsMessages.findAll().filter((m) => m.home_id === homeId);
      return rowsOf<CommsMessage[]>((c as unknown as SB).from("comms_messages").select("*").eq("home_id", homeId));
    },
    async findByChannel(channelId: string, includeDeleted = false): Promise<CommsMessage[]> {
      const c = sb();
      if (c) {
        let q = (c as unknown as SB).from("comms_messages").select("*").eq("channel_id", channelId);
        if (!includeDeleted) q = q.eq("is_deleted", false);
        return rowsOf<CommsMessage[]>(q.order("created_at", { ascending: true }));
      }
      return db.commsMessages.findByChannel(channelId, includeDeleted);
    },
    async findById(id: string): Promise<CommsMessage | null> {
      const c = sb();
      if (c) {
        return rowsOf<CommsMessage | null>((c as unknown as SB).from("comms_messages").select("*").eq("id", id).maybeSingle());
      }
      return db.commsMessages.findById(id) ?? null;
    },
    async create(data: Partial<CommsMessage>): Promise<CommsMessage> {
      return storedNotKept("commsMessages", db.commsMessages.create(data), persistCommsMessage);
    },
    async patch(id: string, updates: Partial<CommsMessage>): Promise<CommsMessage | null> {
      const c = sb();
      if (c) {
        return rowsOf<CommsMessage | null>((c as unknown as SB).from("comms_messages").update({ ...updates, updated_at: new Date().toISOString() }).eq("id", id).select().maybeSingle());
      }
      return db.commsMessages.patch(id, updates);
    },
  },

  commsMessageReceipts: {
    async findForUser(userId: string): Promise<CommsMessageReceipt[]> {
      const c = sb();
      if (!c) return getStore().commsMessageReceipts.filter((r) => r.user_id === userId);
      return rowsOf<CommsMessageReceipt[]>((c as unknown as SB).from("comms_message_receipts").select("*").eq("user_id", userId));
    },
    async findByMessage(messageId: string): Promise<CommsMessageReceipt[]> {
      const c = sb();
      if (c) {
        return rowsOf<CommsMessageReceipt[]>((c as unknown as SB).from("comms_message_receipts").select("*").eq("message_id", messageId));
      }
      return db.commsMessageReceipts.findByMessage(messageId);
    },
    async findForUserInChannel(userId: string, channelId: string): Promise<CommsMessageReceipt[]> {
      const c = sb();
      if (c) {
        return rowsOf<CommsMessageReceipt[]>((c as unknown as SB).from("comms_message_receipts").select("*").eq("user_id", userId).eq("channel_id", channelId));
      }
      return db.commsMessageReceipts.findForUserInChannel(userId, channelId);
    },
    async mark(messageId: string, channelId: string, userId: string, opts: { read?: boolean; acknowledge?: boolean }): Promise<CommsMessageReceipt> {
      const c = sb();
      if (c) {
        const sbx = c as unknown as SB;
        const existing = await rowsOf<CommsMessageReceipt | null>(sbx.from("comms_message_receipts").select("*").eq("message_id", messageId).eq("user_id", userId).maybeSingle());
        const now = new Date().toISOString();
        const r = (existing ?? { id: `rcpt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`, message_id: messageId, channel_id: channelId, user_id: userId, read_at: null, acknowledged_at: null }) as CommsMessageReceipt;
        if (opts.read && !r.read_at) r.read_at = now;
        if (opts.acknowledge) { r.acknowledged_at = now; if (!r.read_at) r.read_at = now; }
        await rowsOf(sbx.from("comms_message_receipts").upsert(r));
        return r;
      }
      return db.commsMessageReceipts.mark(messageId, channelId, userId, opts);
    },
  },

  commsMessageActions: {
    async findAll(): Promise<CommsMessageAction[]> {
      const c = sb();
      if (c) {
        return rowsOf<CommsMessageAction[]>((c as unknown as SB).from("comms_message_actions").select("*"));
      }
      return db.commsMessageActions.findAll();
    },
    async findByMessage(messageId: string): Promise<CommsMessageAction[]> {
      const c = sb();
      if (c) {
        return rowsOf<CommsMessageAction[]>((c as unknown as SB).from("comms_message_actions").select("*").eq("message_id", messageId));
      }
      return db.commsMessageActions.findByMessage(messageId);
    },
    async create(data: Partial<CommsMessageAction>): Promise<CommsMessageAction> {
      return storedNotKept("commsMessageActions", db.commsMessageActions.create(data), persistCommsMessageAction);
    },
  },

  staffTrustNoticeAcks: {
    async latestForUser(userId: string): Promise<StaffTrustNoticeAck | null> {
      const c = sb();
      if (c) {
        const [latest] = await rowsOf<StaffTrustNoticeAck[]>((c as unknown as SB).from("staff_trust_notice_acknowledgements").select("*").eq("user_id", userId).order("acknowledged_at", { ascending: false }).limit(1));
        return latest ?? null;
      }
      return db.staffTrustNoticeAcks.latestForUser(userId) ?? null;
    },
    async create(data: Partial<StaffTrustNoticeAck>): Promise<StaffTrustNoticeAck> {
      return storedNotKept("staffTrustNoticeAcks", db.staffTrustNoticeAcks.create(data), persistTrustNoticeAck);
    },
  },

  // ── Doc version history + Writing Assistant audit (own tables, live-safe) ──
  documentVersions: {
    async findAll(): Promise<DocVersionRecord[]> {
      const c = sb();
      if (c) {
        const { data } = await (c as unknown as SB).from("document_versions").select("*");
        return (data ?? []) as unknown as DocVersionRecord[];
      }
      return db.documentVersions.findAll();
    },
    async findByDoc(docType: string, docId: string): Promise<DocVersionRecord[]> {
      const c = sb();
      if (c) {
        const { data } = await (c as unknown as SB).from("document_versions").select("*").eq("doc_type", docType).eq("doc_id", docId);
        return (data ?? []) as unknown as DocVersionRecord[];
      }
      return db.documentVersions.findByDoc(docType, docId);
    },
    async create(record: Omit<DocVersionRecord, "id">): Promise<DocVersionRecord> {
      const c = sb();
      if (c) {
        const { data } = await (c as unknown as SB).from("document_versions").insert({ ...record, home_id: homeId() }).select().single();
        return data as unknown as DocVersionRecord;
      }
      return db.documentVersions.create(record);
    },
    async supersede(ids: readonly string[]): Promise<void> {
      const c = sb();
      if (c) {
        if (ids.length) await (c as unknown as SB).from("document_versions").update({ is_current: false }).in("id", ids as string[]);
        return;
      }
      db.documentVersions.supersede(ids);
    },
  },

  writingAssistantAudit: {
    async getAll(days = 7, filterUserId?: string, filterAction?: "accepted" | "ignored"): Promise<WritingAuditEvent[]> {
      const c = sb();
      if (c) {
        const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
        let q = (c as unknown as SB).from("writing_assistant_audit_events").select("*").gte("created_at", cutoff);
        if (filterUserId) q = q.eq("user_id", filterUserId);
        if (filterAction) q = q.eq("action", filterAction);
        const { data } = await q;
        return (data ?? []) as unknown as WritingAuditEvent[];
      }
      return db.writingAssistant.getAllAuditEvents(days, filterUserId, filterAction);
    },
    async log(event: Omit<WritingAuditEvent, "id" | "created_at">): Promise<WritingAuditEvent> {
      const c = sb();
      if (c) {
        const { data } = await (c as unknown as SB).from("writing_assistant_audit_events").insert({ ...event, home_id: homeId() }).select().single();
        return data as unknown as WritingAuditEvent;
      }
      return db.writingAssistant.logAudit(event);
    },
  },

  // ── Intelligence Layer ────────────────────────────────────────────────────
  childExperienceSnapshots: {
    async findByChild(childId: string) {
      const c = sb();
      if (c) return sq.getChildExperienceSnapshots(c, childId);
      return [];
    },
    async findLatest(childId: string) {
      const c = sb();
      if (c) return sq.getLatestChildExperienceSnapshot(c, childId);
      return null;
    },
  },

  patternAlerts: {
    async findAll(filters?: { childId?: string; status?: string; severity?: string }) {
      const c = sb();
      if (c) return sq.getPatternAlerts(c, homeId(), filters);
      return [];
    },
  },

  homeClimateSnapshots: {
    async findAll(limit?: number) {
      const c = sb();
      if (c) return sq.getHomeClimateSnapshots(c, homeId(), limit);
      return [];
    },
    async findLatest() {
      const c = sb();
      if (c) return sq.getLatestHomeClimateSnapshot(c, homeId());
      return null;
    },
  },

  // ─────────────────────────────────────────────────────────────────────────
  // Collections without a table of their own, from here down. One wrapped in
  // savedList is kept in generic_records on a live home. Any other is IN-MEMORY
  // ONLY: on a live home it is always empty, so nothing should write to it.
  // ─────────────────────────────────────────────────────────────────────────

  // ── Calendar events ───────────────────────────────────────────────────────
  // Events have written through to Supabase since migration 416, but there was
  // no read accessor at all — every calendar surface read the in-memory store,
  // which is emptied on a live tenant, so a real home's events were invisible.
  calendarEvents: {
    async findAll(): Promise<CalendarEvent[]> {
      if (sb()) return sqCalendar.getCalendarEvents();
      return db.calendarEvents.findAll();
    },
    async findById(id: string): Promise<CalendarEvent | null> {
      if (sb()) return (await sqCalendar.getCalendarEvents()).find((e) => e.id === id) ?? null;
      return db.calendarEvents.findById(id) ?? null;
    },
    async create(event: CalendarEvent): Promise<CalendarEvent> {
      if (sb()) await sqCalendar.persistCalendarEvent(event);
      else getStore().calendarEvents.push(event);
      return event;
    },
    async update(id: string, patch: Partial<CalendarEvent>): Promise<CalendarEvent | null> {
      if (sb()) {
        const current = (await sqCalendar.getCalendarEvents()).find((e) => e.id === id);
        if (!current) return null;
        const next = { ...current, ...patch, updated_at: new Date().toISOString() };
        await sqCalendar.persistCalendarEvent(next);
        return next;
      }
      return db.calendarEvents.update(id, patch) ?? null;
    },
  },

  keyWorkingSessions: {
    async findAll(filters?: { child_id?: string; staff_id?: string }): Promise<KeyWorkingSession[]> {
      const c = sb();
      if (c) {
        let q = c.from("cs_key_work_sessions").select("*").order("planned_date", { ascending: false });
        if (filters?.child_id) q = q.eq("child_id", filters.child_id);
        if (filters?.staff_id) q = q.eq("key_worker_id", filters.staff_id);
        const { data, error } = await q;
        if (error) throw error;
        return data.map(keyworkRowToSession);
      }
      let list = db.keyWorkingSessions.findAll();
      if (filters?.child_id) list = list.filter((s) => s.child_id === filters.child_id);
      if (filters?.staff_id) list = list.filter((s) => s.staff_id === filters.staff_id);
      return list;
    },
    async findById(id: string): Promise<KeyWorkingSession | null> {
      const c = sb();
      if (c) {
        const { data, error } = await c.from("cs_key_work_sessions").select("*").eq("id", id).maybeSingle();
        if (error) throw error;
        return data && keyworkRowToSession(data);
      }
      return db.keyWorkingSessions.findById(id) ?? null;
    },
    async findByChild(childId: string): Promise<KeyWorkingSession[]> {
      const c = sb();
      if (c) {
        const { data, error } = await c.from("cs_key_work_sessions").select("*").eq("child_id", childId).order("planned_date", { ascending: false });
        if (error) throw error;
        return data.map(keyworkRowToSession);
      }
      return db.keyWorkingSessions.findByChild(childId);
    },
    // Before this, both of these wrote to the in-memory store. On a live tenant
    // that store is gated empty at module load and lost on the next cold start,
    // while every inspection-facing reader - the Reg 45 evidence pack, the
    // handover generator, the regulatory pulse, Cara's today-briefing - reads
    // cs_key_work_sessions. A recorded key-work session was therefore invisible
    // to all of them, and the table had no writer at all.
    //
    // A failed durable write throws rather than falling back to the store: with
    // Supabase configured, the store is not a place a record can survive, and
    // returning a saved-looking session that is already gone is worse than a
    // 500. Demo (no service-role key, sb() null) is unchanged.
    async create(data: Parameters<typeof db.keyWorkingSessions.create>[0]) {
      const c = sb();
      if (c) {
        const { data: row, error } = await c.from("cs_key_work_sessions")
          .insert({ ...keyworkSessionToRow(data as Partial<KeyWorkingSession>), home_id: homeId() } as never)
          .select("*").single();
        if (error || !row) throw error ?? new Error("key-work session insert returned no row");
        return keyworkRowToSession(row);
      }
      return db.keyWorkingSessions.create(data);
    },
    async update(id: string, data: Parameters<typeof db.keyWorkingSessions.update>[1]) {
      const c = sb();
      if (c) {
        // home_id is never patched: a session does not move between homes, and
        // the caller's payload should not be able to walk one across.
        const patch = keyworkSessionToRow(data as Partial<KeyWorkingSession>);
        const { data: row, error } = await c.from("cs_key_work_sessions")
          .update({ ...patch, updated_at: new Date().toISOString() } as never)
          .eq("id", id).select("*").single();
        if (error || !row) throw error ?? new Error("key-work session update matched no row");
        return keyworkRowToSession(row);
      }
      return db.keyWorkingSessions.update(id, data);
    },
  },

  behaviourLog: {
    async findAll(filters?: { child_id?: string }): Promise<BehaviourEntry[]> {
      const c = sb();
      if (c) {
        let q = c.from("cs_behaviour_entries").select("*").order("date", { ascending: false });
        if (filters?.child_id) q = q.eq("child_id", filters.child_id);
        const { data, error } = await q;
        if (!error && data) return data.map(behaviourRowToEntry);
      }
      let list = db.behaviourLog.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string): Promise<BehaviourEntry | null> {
      const c = sb();
      if (c) {
        const { data, error } = await c.from("cs_behaviour_entries").select("*").eq("id", id).single();
        if (!error && data) return behaviourRowToEntry(data);
      }
      return db.behaviourLog.findById(id) ?? null;
    },
    async findByChild(childId: string) { return db.behaviourLog.findByChild(childId); },
    async create(data: Parameters<typeof db.behaviourLog.create>[0]) { return db.behaviourLog.create(data); },
    async update(id: string, data: Parameters<typeof db.behaviourLog.update>[1]) { return db.behaviourLog.update(id, data); },
  },

  riskAssessments: {
    async findAll(filters?: { child_id?: string }): Promise<RiskAssessment[]> {
      const c = sb();
      if (c) {
        let q = c.from("cs_risk_assessments").select("*");
        if (filters?.child_id) q = q.eq("child_id", filters.child_id);
        const { data, error } = await q;
        if (!error && data) return riskRowsToAssessments(data);
      }
      let list = db.riskAssessments.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string): Promise<RiskAssessment | null> {
      const c = sb();
      if (c) {
        const { data, error } = await c.from("cs_risk_assessments").select("*").eq("id", id).single();
        if (!error && data) {
          // previous_level/trend come from the row's real thread, not the row alone.
          const sib = data.child_id && data.category
            ? await c.from("cs_risk_assessments").select("*").eq("child_id", data.child_id).eq("category", data.category)
            : null;
          const rows = sib && !sib.error && sib.data ? sib.data : [data];
          return riskRowsToAssessments(rows).find((a) => a.id === id) ?? null;
        }
      }
      return db.riskAssessments.findById(id) ?? null;
    },
    async findByChild(childId: string): Promise<RiskAssessment[]> {
      const c = sb();
      if (c) {
        const { data, error } = await c.from("cs_risk_assessments").select("*").eq("child_id", childId);
        if (!error && data) return riskRowsToAssessments(data);
      }
      return db.riskAssessments.findByChild(childId);
    },
    // Writes stay on the demo store; live capture goes through risk-assessment-service.
    async create(data: Parameters<typeof db.riskAssessments.create>[0]) { return db.riskAssessments.create(data); },
    async update(id: string, data: Parameters<typeof db.riskAssessments.update>[1]) { return db.riskAssessments.update(id, data); },
  },

  lacReviews: {
    async findAll(filters?: { child_id?: string }): Promise<LACReview[]> {
      const c = sb();
      if (c) {
        let q = c.from("cs_lac_reviews").select("*").order("review_date", { ascending: false });
        if (filters?.child_id) q = q.eq("child_id", filters.child_id);
        const { data, error } = await q;
        if (!error && data) return data.flatMap((r) => lacRowToReview(r) ?? []);
      }
      let list = db.lacReviews.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string): Promise<LACReview | null> {
      const c = sb();
      if (c) {
        const { data, error } = await c.from("cs_lac_reviews").select("*").eq("id", id).single();
        if (!error && data) return lacRowToReview(data);
      }
      return db.lacReviews.findById(id) ?? null;
    },
    async findByChild(childId: string): Promise<LACReview[]> {
      const c = sb();
      if (c) {
        const { data, error } = await c.from("cs_lac_reviews").select("*").eq("child_id", childId).order("review_date", { ascending: false });
        if (!error && data) return data.flatMap((r) => lacRowToReview(r) ?? []);
      }
      return db.lacReviews.findByChild(childId);
    },
    // Writes stay on the demo store; live capture goes through the two services.
    async create(data: Parameters<typeof db.lacReviews.create>[0]) { return db.lacReviews.create(data); },
  },

  // Phase 3: the education EVENT LOG goes live via cs_education_events (distinct
  // from #108's cs_education_records profile). All reads round-trip through the
  // dedicated table on live, so the off-rolling triggers and education
  // intelligence see events created from care events instead of an empty store.
  educationRecords: {
    async findAll(filters?: { child_id?: string }): Promise<EducationRecord[]> {
      const c = sb();
      if (c) return (await sq.getEducationEvents(c, homeId(), filters?.child_id)).map(eduEventRowToRecord);
      let list = db.educationRecords.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string): Promise<EducationRecord | null> {
      const c = sb();
      if (c) {
        try { const r = await sq.getEducationEventById(c, id); return r ? eduEventRowToRecord(r) : null; } catch { return null; }
      }
      return db.educationRecords.findById(id) ?? null;
    },
    async findByChild(childId: string): Promise<EducationRecord[]> {
      const c = sb();
      if (c) return (await sq.getEducationEvents(c, homeId(), childId)).map(eduEventRowToRecord);
      return db.educationRecords.findByChild(childId);
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async create(data: any): Promise<EducationRecord> {
      const c = sb();
      if (c) {
        const created = await sq.createEducationEvent(c, { ...data, home_id: homeId() });
        if (!created) throw new Error("cs_education_events insert returned no row");
        return eduEventRowToRecord(created);
      }
      return db.educationRecords.create(data);
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async update(id: string, data: any): Promise<EducationRecord | null> {
      const c = sb();
      if (c) { const r = await sq.updateEducationEvent(c, id, data); return r ? eduEventRowToRecord(r) : null; }
      return db.educationRecords.update(id, data);
    },
  },

  // What a care event filed, and the time it saved. Neither has a table of its own:
  // both are written once per event as general records (see care-events/live-router).
  filingCabinet: {
    async findAll(): Promise<FilingCabinetItem[]> {
      return sb() ? asApp<FilingCabinetItem[]>(await readGenericRecords("filingCabinet")) : db.filingCabinet.findAll();
    },
    async findByHome(homeId_: string): Promise<FilingCabinetItem[]> {
      return sb() ? this.findAll() : db.filingCabinet.findByHome(homeId_);
    },
    async findByCareEvent(careEventId: string): Promise<FilingCabinetItem[]> {
      return (await this.findAll()).filter((item) => item.care_event_id === careEventId);
    },
    /** Marks these items as checked by a manager. Ones already checked are left as they are. */
    async verify(items: FilingCabinetItem[], verifiedBy: string): Promise<void> {
      const verified = { is_verified: true, verified_at: new Date().toISOString(), verified_by: verifiedBy };
      const c = sb();
      await Promise.all(items.filter((item) => !item.is_verified).map(async ({ id }) => {
        if (!c) return void db.filingCabinet.patch(id, verified);
        const row = await sq.getGenericRecordById(c, id);
        if (row) await sq.updateGenericRecord(c, id, genericRowUpdate(row, { ...verified, updated_by: verifiedBy }));
      }));
    },
    /** The manager has verified the source entry, so what was filed from it is
     *  verified too. */
    async markVerified(careEventId: string, verifiedBy: string): Promise<void> {
      await this.verify(await this.findByCareEvent(careEventId), verifiedBy);
    },
  },
  savedTimeMetrics: {
    async findAll(): Promise<SavedTimeMetric[]> {
      return sb() ? asApp<SavedTimeMetric[]>(await readGenericRecords("savedTimeMetrics")) : db.savedTimeMetrics.findAll();
    },
    async findByHome(homeId_: string): Promise<SavedTimeMetric[]> {
      return sb() ? this.findAll() : db.savedTimeMetrics.findByHome(homeId_);
    },
  },

  restraints: {
    async findAll(filters?: { child_id?: string }): Promise<RestraintRecord[]> {
      const c = sb();
      if (c) {
        let q = c.from("cs_restraint_records").select("*").order("incident_date", { ascending: false });
        if (filters?.child_id) q = q.eq("child_id", filters.child_id);
        const { data, error } = await q;
        if (!error && data) return data.flatMap((r) => restraintRowToRecord(r) ?? []);
      }
      let list = db.restraints.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string): Promise<RestraintRecord | null> {
      const c = sb();
      if (c) {
        const { data, error } = await c.from("cs_restraint_records").select("*").eq("id", id).single();
        if (!error && data) return restraintRowToRecord(data);
      }
      return db.restraints.findById(id) ?? null;
    },
    async findByChild(childId: string): Promise<RestraintRecord[]> {
      const c = sb();
      if (c) {
        const { data, error } = await c.from("cs_restraint_records").select("*").eq("child_id", childId).order("incident_date", { ascending: false });
        if (!error && data) return data.flatMap((r) => restraintRowToRecord(r) ?? []);
      }
      return db.restraints.findByChild(childId);
    },
    // Writes stay on the demo store; live capture goes through restraint-service.
    async create(data: Parameters<typeof db.restraints.create>[0]) { return db.restraints.create(data); },
  },

  reflectiveSupervisions: savedList("reflectiveSupervisions", {
    async findAll(filters?: { staff_id?: string }) {
      let list = getStore().reflectiveSupervisions;
      if (filters?.staff_id) list = list.filter((r) => r.staff_id === filters.staff_id);
      return list;
    },
    async findById(id: string) { return getStore().reflectiveSupervisions.find((r) => r.id === id) ?? null; },
    async findByStaff(staffId: string) { return getStore().reflectiveSupervisions.filter((r) => r.staff_id === staffId); },
    async create(record: NonNullable<ReturnType<typeof getStore>["reflectiveSupervisions"]>[number]) {
      const s = (getStore());
      s.reflectiveSupervisions = s.reflectiveSupervisions ?? [];
      s.reflectiveSupervisions.push(record);
      return record;
    },
  }),

  outcomeTargets: savedList("outcomeTargets", {
    findAll(filters?: { child_id?: string; status?: string; domain?: string }) {
      let list = db.outcomeTargets.findAll();
      if (filters?.child_id) list = list.filter((t) => t.child_id === filters.child_id);
      if (filters?.status) list = list.filter((t) => t.status === filters.status);
      if (filters?.domain) list = list.filter((t) => t.domain === filters.domain);
      return list;
    },
    findById: (id: string) => db.outcomeTargets.findById(id) ?? null,
    findByChild: (childId: string) => db.outcomeTargets.findByChild(childId),
    findActive: () => db.outcomeTargets.findActive(),
    create: (data: Parameters<typeof db.outcomeTargets.create>[0]) => db.outcomeTargets.create(data),
  }),

  debriefRecords: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.debriefRecords.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.debriefRecords.findById(id) ?? null; },
    async findByChild(childId: string) { return db.debriefRecords.findByChild(childId); },
    async create(data: Parameters<typeof db.debriefRecords.create>[0]) { return db.debriefRecords.create(data); },
  },

  familyTimeSessions: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.familyTimeSessions.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.familyTimeSessions.findById(id) ?? null; },
    async findByChild(childId: string) { return db.familyTimeSessions.findByChild(childId); },
    async create(data: Parameters<typeof db.familyTimeSessions.create>[0]) { return db.familyTimeSessions.create(data); },
  },

  sanctionRewards: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.sanctionRewards.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.sanctionRewards.findById(id) ?? null; },
    async findByChild(childId: string) { return db.sanctionRewards.findByChild(childId); },
    async create(data: Parameters<typeof db.sanctionRewards.create>[0]) { return db.sanctionRewards.create(data); },
  },

  returnInterviews: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.returnInterviews.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.returnInterviews.findById(id) ?? null; },
    async findByChild(childId: string) { return db.returnInterviews.findByChild(childId); },
    async create(data: Parameters<typeof db.returnInterviews.create>[0]) { return db.returnInterviews.create(data); },
  },

  positiveAchievements: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.positiveAchievements.getAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.positiveAchievements.getAll().find((r) => r.id === id) ?? null; },
    async findByChild(childId: string) { return db.positiveAchievements.getAll().filter((r) => r.child_id === childId); },
    async create(data: Parameters<typeof db.positiveAchievements.create>[0]) { return db.positiveAchievements.create(data); },
    async update(id: string, data: Parameters<typeof db.positiveAchievements.update>[1]) { return db.positiveAchievements.update(id, data); },
  },

  caraRecordingReviews: savedList("caraRecordingReviews", {
    async findAll(filters?: { user_id?: string; child_id?: string }) {
      let list = getStore().caraRecordingReviews;
      if (filters?.user_id) list = list.filter((r) => r.user_id === filters.user_id);
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return getStore().caraRecordingReviews.find((r) => r.id === id) ?? null; },
    async create(review: NonNullable<ReturnType<typeof getStore>["caraRecordingReviews"]>[number]) {
      const s = (getStore());
      s.caraRecordingReviews = s.caraRecordingReviews ?? [];
      s.caraRecordingReviews.push(review);
      return review;
    },
    /** Null if there is no such review. */
    async update(id: string, patch: Partial<NonNullable<ReturnType<typeof getStore>["caraRecordingReviews"]>[number]>) {
      const review = getStore().caraRecordingReviews.find((r) => r.id === id);
      if (!review) return null;
      Object.assign(review, patch);
      return review;
    },
  }),

  // ─────────────────────────────────────────────────────────────────────────
  // DEMO-ONLY extensions — batch 2 (2026-08-02). Unlocks ~77 more raw-store
  // routes for DAL migration. Same demo-only pattern — reads always in-memory
  // until a Supabase table lands.
  // ─────────────────────────────────────────────────────────────────────────

  ypFeedback: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.ypFeedback.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.ypFeedback.findById(id) ?? null; },
    async findByChild(childId: string) { return db.ypFeedback.findByChild(childId); },
    async create(data: Parameters<typeof db.ypFeedback.create>[0]) { return db.ypFeedback.create(data); },
  },

  healthAssessments: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.healthAssessments.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.healthAssessments.findById(id) ?? null; },
    async findByChild(childId: string) { return db.healthAssessments.findByChild(childId); },
    async create(data: Parameters<typeof db.healthAssessments.create>[0]) { return db.healthAssessments.create(data); },
  },

  // Regulation 40. The record IS the evidence: a home that notified Ofsted
  // correctly could not show it, because nothing persisted. Reads project the
  // two tables into the flat three-recipient shape these eight routes expect
  // (see notifiable-events-persist.ts); the store leg is demo mode only.
  notifiableEvents: {
    async findAll(filters?: { child_id?: string }) {
      if (sb()) return sqNotifiable.getNotifiableEvents(filters);
      let list = db.notifiableEvents.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) {
      if (sb()) return (await sqNotifiable.getNotifiableEvents()).find((e) => e.id === id) ?? null;
      return db.notifiableEvents.findById(id) ?? null;
    },
    async create({ created_by, ...data }: Omit<NotifiableEvent, "id"> & { id?: string; created_by: string }): Promise<NotifiableEvent> {
      if (!sb()) return db.notifiableEvents.create(data);
      const event = { ...data, id: data.id ?? generateId("ne") };
      await sqNotifiable.saveNotifiableEvent(event, created_by);
      return event;
    },
    /** Records that one of them has been told, and when. */
    async recordNotified(event: NotifiableEvent, party: NotifiedParty, told: NotifiableNotification): Promise<NotifiableEvent> {
      const updated = {
        ...event,
        [party]: told,
        ofsted_status: party === "ofsted" ? sqNotifiable.ofstedOutcome(event.date, told.notified_date) : event.ofsted_status,
      };
      if (sb()) {
        const recipient = sqNotifiable.FLAT_RECIPIENTS[party];
        await sqNotifiable.saveNotifications(event.id, sqNotifiable.notificationLegs(updated).filter((n) => n.recipient_type === recipient));
      } else {
        db.notifiableEvents.update(event.id, updated);
      }
      return updated;
    },
  },

  // Dual-mode as of the employer_values_profiles migration: the real table on
  // live (direct-cast — the app type is already snake_case), the in-memory store
  // in demo. Before the table existed, the home's values profile was empty on a
  // live tenant and an edit saved nothing beyond the serverless instance.
  employerValuesProfiles: {
    async findAll(): Promise<EmployerValuesProfile[]> {
      const c = sb();
      if (c) return (await sq.getEmployerValuesProfiles(c)) as unknown as EmployerValuesProfile[];
      return getStore().employerValuesProfiles;
    },
    async findById(id: string): Promise<EmployerValuesProfile | null> {
      const c = sb();
      if (c) return (await sq.getEmployerValuesProfile(c, id)) as unknown as EmployerValuesProfile | null;
      return getStore().employerValuesProfiles.find((r) => r.id === id) ?? null;
    },
    // One profile per home. On live, inject the home uuid for tenant scoping;
    // in demo, mirror the route's list[0]-replace mutation exactly.
    async upsert(updated: EmployerValuesProfile): Promise<EmployerValuesProfile> {
      const c = sb();
      if (c) {
        return (await sq.upsertEmployerValuesProfile(
          c,
          { ...updated, home_id: homeId() } as unknown as Parameters<typeof sq.upsertEmployerValuesProfile>[1],
        )) as unknown as EmployerValuesProfile;
      }
      const s = getStore();
      const list = s.employerValuesProfiles ?? [];
      if (list[0]) list[0] = updated; else list.push(updated);
      s.employerValuesProfiles = list;
      return updated;
    },
  },

  // Dual-mode as of the shift_swaps migration: the real table on live, the store
  // in demo. The record carries no home_id, so create injects the home uuid.
  shiftSwaps: {
    async findAll(): Promise<ShiftSwapRequest[]> {
      const c = sb();
      if (c) return (await sq.getShiftSwaps(c)) as unknown as ShiftSwapRequest[];
      return db.shiftSwaps.findAll();
    },
    async create(data: Parameters<typeof db.shiftSwaps.create>[0]): Promise<ShiftSwapRequest> {
      const c = sb();
      if (c) return (await sq.createShiftSwap(c, { ...data, home_id: homeId() } as unknown as Parameters<typeof sq.createShiftSwap>[1])) as unknown as ShiftSwapRequest;
      return db.shiftSwaps.create(data);
    },
    /** Null when it isn't in that state any more, so a swap can't be decided twice. */
    async change(
      id: string, from: ShiftSwapRequest["status"], to: Pick<ShiftSwapRequest, "status" | "decided_by" | "decided_at">,
    ): Promise<ShiftSwapRequest | null> {
      const c = sb();
      if (c) {
        return rowsOf<ShiftSwapRequest | null>(
          c.from("shift_swaps").update(to).eq("home_id", homeId()).eq("id", id).eq("status", from).select().maybeSingle(),
        );
      }
      return db.shiftSwaps.findAll().some((s) => s.id === id && s.status === from) ? db.shiftSwaps.update(id, to) : null;
    },
  },

  reg44VisitReports: savedList("reg44VisitReports", {
    findAll(filters?: { home_id?: string }) {
      let list = db.reg44VisitReports.findAll();
      if (filters?.home_id) list = list.filter((r) => r.home_id === filters.home_id);
      return list;
    },
    findById: (id: string) => db.reg44VisitReports.findById(id) ?? null,
    create: (data: Parameters<typeof db.reg44VisitReports.create>[0]) => db.reg44VisitReports.create(data),
    updateRecommendation: (...args: Parameters<typeof db.reg44VisitReports.updateRecommendation>) => db.reg44VisitReports.updateRecommendation(...args),
  }),

  mentalHealthCheckIns: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.mentalHealthCheckIns.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.mentalHealthCheckIns.findById(id) ?? null; },
    async create(data: Parameters<typeof db.mentalHealthCheckIns.create>[0]) { return db.mentalHealthCheckIns.create(data); },
  },

  // Dual-mode as of the child_pace_profiles migration: the real table on live
  // (mapped snake↔camel), the in-memory store in demo. Before the table existed,
  // a child's PACE profile was empty on a live tenant — the wrong thing for a
  // record staff read while a child is escalating.
  childPaceProfiles: {
    async findAll(filters?: { child_id?: string }): Promise<ChildPACEProfile[]> {
      const c = sb();
      if (c) {
        let list = ((await sq.getChildPaceProfiles(c)) as Record<string, unknown>[]).map(paceRowToApp);
        if (filters?.child_id) list = list.filter((r) => r.childId === filters.child_id);
        return list;
      }
      let list = db.childPaceProfiles.findAll();
      if (filters?.child_id) list = list.filter((r) => r.childId === filters.child_id);
      return list;
    },
    async findByChild(childId: string): Promise<ChildPACEProfile | null> {
      const c = sb();
      if (c) {
        const row = await sq.getChildPaceProfile(c, childId);
        return row ? paceRowToApp(row as Record<string, unknown>) : null;
      }
      return db.childPaceProfiles.findByChild(childId) ?? null;
    },
    async upsert(profile: ChildPACEProfile): Promise<ChildPACEProfile> {
      const c = sb();
      if (c) {
        const saved = await sq.upsertChildPaceProfile(c, {
          child_id: profile.childId,
          home_id: homeId(),
          known_triggers: profile.knownTriggers,
          calming_approaches: profile.calmingApproaches,
          trusted_adults: profile.trustedAdults,
          phrases_that_help: profile.phrasesThatHelp,
          phrases_that_escalate: profile.phrasesThatEscalate,
          sensory_needs: profile.sensoryNeeds,
          repair_approaches: profile.repairApproaches,
          preferred_debrief_style: profile.preferredDebriefStyle,
          trauma_informed_strategies: profile.traumaInformedStrategies,
          risk_linked_escalation_rules: profile.riskLinkedEscalationRules,
          updated_by: profile.updatedBy,
          updated_at: profile.updatedAt,
        });
        return paceRowToApp(saved as unknown as Record<string, unknown>);
      }
      return db.childPaceProfiles.upsert(profile);
    },
  },

  complaints: {
    /** On a live home these are the ones made on the Complaints page. */
    async findAll(filters?: { status?: string }): Promise<Complaint[]> {
      const list = sb() ? await intelligenceDal.complaints.findAll(homeId()) : getStore().complaints;
      return filters?.status ? list.filter((r) => r.status === filters.status) : list;
    },
    async findById(id: string) { return (await dal.complaints.findAll()).find((r) => r.id === id) ?? null; },
  },

  /** On a live home each check is stored inside its round. */
  welfareChecks: {
    async findAll(filters?: { child_id?: string }) {
      let list = sb() ? (await dal.welfareCheckRounds.findAll()).flatMap((r) => r.checks) : db.welfareChecks.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
  },

  medicationErrors: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.medicationErrors.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.medicationErrors.findById(id) ?? null; },
    async create(data: Parameters<typeof db.medicationErrors.create>[0]) { return db.medicationErrors.create(data); },
  },

  outcomeReviews: {
    ...savedList("outcomeReviews", {
      findAll(filters?: { child_id?: string }) {
        let list = db.outcomeReviews.findAll();
        if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
        return list;
      },
      findByChild: (childId: string) => db.outcomeReviews.findByChild(childId),
    }),
    /** A review also moves its target on: the rating, the direction and, once the
     *  goal is reached, the status. Null when there is no such target. */
    async create(targetId: string, review: Omit<OutcomeReview, "id" | "created_at" | "target_id" | "child_id" | "home_id" | "previous_rating" | "direction">) {
      return withSavedLists(["outcomeTargets", "outcomeReviews"], () => {
        const target = db.outcomeTargets.findById(targetId);
        if (!target) return null;
        const change = review.new_rating - target.current_rating;
        const saved = db.outcomeReviews.create({
          ...review, target_id: target.id, child_id: target.child_id, home_id: target.home_id, previous_rating: target.current_rating,
          direction: change > 0 ? "improving" : change < 0 ? "declining" : "stable",
        });
        if (review.new_rating >= target.target_rating) db.outcomeTargets.update(target.id, { status: "achieved" });
        return saved;
      });
    },
  },

  advocacyRecords: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.advocacyRecords.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.advocacyRecords.findById(id) ?? null; },
  },

  qaAuditRecords: {
    async findAll() { return db.qaAuditRecords.getAll(); },
    async create(data: Parameters<typeof db.qaAuditRecords.create>[0]) { return db.qaAuditRecords.create(data); },
    async update(id: string, data: Parameters<typeof db.qaAuditRecords.update>[1]) { return db.qaAuditRecords.update(id, data); },
  },

  candidateValuesProfiles: {
    async findAll(filters?: { candidate_id?: string }) {
      let list = getStore().candidateValuesProfiles;
      if (filters?.candidate_id) list = list.filter((r) => r.candidate_id === filters.candidate_id);
      return list;
    },
    async findById(id: string) { return getStore().candidateValuesProfiles.find((r) => r.id === id) ?? null; },
  },

  appointments: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.appointments.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.appointments.findById(id) ?? null; },
    async create(data: Parameters<typeof db.appointments.create>[0]) { return db.appointments.create(data); },
  },

  staffSicknessRecords: {
    async findAll(filters?: { staff_id?: string }) {
      let list = db.staffSicknessRecords.getAll();
      if (filters?.staff_id) list = list.filter((r) => r.staff_id === filters.staff_id);
      return list;
    },
    async create(data: Parameters<typeof db.staffSicknessRecords.create>[0]) { return db.staffSicknessRecords.create(data); },
    async update(id: string, data: Parameters<typeof db.staffSicknessRecords.update>[1]) { return db.staffSicknessRecords.update(id, data); },
  },

  complaintOutcomeRecords: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.complaintOutcomeRecords.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.complaintOutcomeRecords.findById(id) ?? null; },
    async findByChild(childId: string) { return db.complaintOutcomeRecords.findByChild(childId); },
  },

  exploitationScreenings: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.exploitationScreenings.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.exploitationScreenings.findById(id) ?? null; },
    async create(data: Parameters<typeof db.exploitationScreenings.create>[0]) { return db.exploitationScreenings.create(data); },
  },

  independenceSkillsRecords: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.independenceSkillsRecords.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.independenceSkillsRecords.findById(id) ?? null; },
    async findByChild(childId: string) { return db.independenceSkillsRecords.findByChild(childId); },
    async create(data: Parameters<typeof db.independenceSkillsRecords.create>[0]) { return db.independenceSkillsRecords.create(data); },
  },

  postIncidentReflections: savedList("postIncidentReflections", db.postIncidentReflections),

  dentalRecords: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.dentalRecords.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.dentalRecords.findById(id) ?? null; },
    async findByChild(childId: string) { return db.dentalRecords.findByChild(childId); },
    async create(data: Parameters<typeof db.dentalRecords.create>[0]) { return db.dentalRecords.create(data); },
  },

  // Dual-mode as of the behaviour_support_plans migration: the real table when
  // Supabase is configured, the in-memory store otherwise. Before the table
  // existed, a plan and the clinical detail added to it lived only as long as
  // the serverless instance — for the record staff read while a child is
  // escalating, that was the wrong place to keep it.
  behaviourSupportPlans: {
    async findAll(filters?: { child_id?: string }) {
      const c = sb();
      if (c) return (await sq.getBehaviourSupportPlans(c, { childId: filters?.child_id })) as unknown as BehaviourSupportPlan[];
      let list = db.behaviourSupportPlans.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) {
      const c = sb();
      if (c) return (await sq.getBehaviourSupportPlan(c, id)) as unknown as BehaviourSupportPlan | null;
      return db.behaviourSupportPlans.findById(id) ?? null;
    },
    async findByChild(childId: string) {
      const c = sb();
      if (c) return (await sq.getBehaviourSupportPlans(c, { childId })) as unknown as BehaviourSupportPlan[];
      return db.behaviourSupportPlans.findByChild(childId);
    },
    async create(data: Parameters<typeof db.behaviourSupportPlans.create>[0]) {
      const c = sb();
      if (c) return (await sq.createBehaviourSupportPlan(c, data as unknown as Parameters<typeof sq.createBehaviourSupportPlan>[1])) as unknown as BehaviourSupportPlan;
      return db.behaviourSupportPlans.create(data);
    },
    // Amending a plan has to be possible: the clinical sections (behaviours,
    // triggers, de-escalation, strategies, safety plan) are recorded after
    // creation, because each item needs judgement the create step cannot ask
    // for.
    async update(id: string, data: Parameters<typeof db.behaviourSupportPlans.update>[1]) {
      const c = sb();
      if (c) return (await sq.updateBehaviourSupportPlan(c, id, data as Parameters<typeof sq.updateBehaviourSupportPlan>[2])) as unknown as BehaviourSupportPlan;
      return db.behaviourSupportPlans.update(id, data);
    },
  },

  carePlans: {
    async findAll(filters?: { child_id?: string }) {
      let list = getStore().carePlans;
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return getStore().carePlans.find((r) => r.id === id) ?? null; },
  },

  camhsReferrals: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.camhsReferrals.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findById(id: string) { return db.camhsReferrals.findById(id) ?? null; },
    async create(data: Parameters<typeof db.camhsReferrals.create>[0]) { return db.camhsReferrals.create(data); },
  },

  inductionRecords: {
    ...staffList<InductionRecord>("induction_records", db.inductionRecords),
    findByStaff: async (staffId: string) => latest(await staffRows<InductionRecord>("induction_records", db.inductionRecords, { staff_id: staffId })),
    findByStatus: (status: string) => staffRows<InductionRecord>("induction_records", db.inductionRecords, { overall_status: status }),
  },

  // ─────────────────────────────────────────────────────────────────────────
  // DEMO-ONLY extensions — batch 3 (2026-08-02). Unblocks the single-gap
  // pure-read routes. Reads always in-memory until a Supabase table lands;
  // then swap the `if (sb())` branch in the block, routes stay unchanged.
  // ─────────────────────────────────────────────────────────────────────────

  admissionReferrals: genericTable(
    () => db.admissionReferrals.getAll(),
    (data) => db.admissionReferrals.create(data as Parameters<typeof db.admissionReferrals.create>[0]),
    (id, data) => db.admissionReferrals.update(id, data),
    "admissionReferrals",
  ),

  independencePathways: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.independencePathways.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.independencePathways.findByChild(childId); },
  },

  cornerstoneEvents: {
    async findAll() { return db.cornerstoneEvents.findAll(); },
  },

  // Dual-mode as of the welfare_check_rounds migration: the real table on live,
  // the store in demo. create injects the home uuid; the per-child checks ride
  // inline as jsonb (the flat welfareChecks collection is a derived projection).
  welfareCheckRounds: {
    async findAll(): Promise<WelfareCheckRound[]> {
      const c = sb();
      if (c) return (await sq.getWelfareCheckRounds(c)) as unknown as WelfareCheckRound[];
      return db.welfareCheckRounds.findAll();
    },
    async create(data: Parameters<typeof db.welfareCheckRounds.create>[0]): Promise<WelfareCheckRound> {
      const c = sb();
      if (c) return (await sq.createWelfareCheckRound(c, { ...data, home_id: homeId() } as unknown as Parameters<typeof sq.createWelfareCheckRound>[1])) as unknown as WelfareCheckRound;
      return db.welfareCheckRounds.create(data);
    },
  },

  /** Only the documents somebody has reviewed. lib/compliance/uploaded-documents
   *  has them all. */
  uploadedDocuments: savedList("uploadedDocuments", {
    findAll: () => db.uploadedDocuments.findAll(),
    findById: (id: string) => db.uploadedDocuments.findById(id) ?? null,
    create: (doc: Parameters<typeof db.uploadedDocuments.create>[0]) => db.uploadedDocuments.create(doc),
  }),

  documentAuditLog: savedList("documentAuditLog", {
    findByDocument: (docId: string) => db.documentAuditLog.findByDocument(docId),
    append: (entry: Parameters<typeof db.documentAuditLog.append>[0]) => db.documentAuditLog.append(entry),
  }),

  pathwayPlans: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.pathwayPlans.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.pathwayPlans.findByChild(childId); },
  },

  aspirationRecords: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.aspirationRecords.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.aspirationRecords.findByChild(childId); },
  },

  escalationDecisions: savedList("escalationDecisions", db.escalationDecisions),

  contactPlans: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.contactPlans.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.contactPlans.findByChild(childId); },
  },

  // Phase 2: healthRecordEntries has no dedicated table — it round-trips through
  // the generic_records catch-all (record_type "healthRecordEntries") on live,
  // the same home the care-events processor's best-effort write-through targets,
  // so a health record created from a care event survives a cold start and
  // surfaces in the health-intelligence engine instead of evaporating.
  healthRecordEntries: genericTable(
    () => db.healthRecordEntries.getAll(),
    (data) => db.healthRecordEntries.create(data as Parameters<typeof db.healthRecordEntries.create>[0]),
    (id, data) => db.healthRecordEntries.update(id, data as Parameters<typeof db.healthRecordEntries.update>[1]),
    "healthRecordEntries",
  ),

  homePolicies: {
    async findAll() { return db.homePolicies.getAll(); },
  },

  ladoReferrals: {
    async findAll() { return db.ladoReferrals.findAll(); },
  },

  dolRecords: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.dolRecords.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.dolRecords.findByChild(childId); },
  },

  pepRecords: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.pepRecords.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.pepRecords.findByChild(childId); },
  },

  selfEvaluationAreas: {
    async findAll() { return db.selfEvaluationAreas.findAll(); },
  },

  visitors: {
    async findAll() { return db.visitors.findAll(); },
  },

  developmentPlans: staffList<DevelopmentPlan>("development_plans", db.developmentPlans),

  activities: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.activities.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.activities.findByChild(childId); },
  },

  appraisals: staffList<AppraisalRecord>("appraisals", db.appraisals),

  whistleblowingRecords: {
    async findAll() { return db.whistleblowingRecords.getAll(); },
  },

  contextualSafeguardingRisks: {
    async findAll() { return db.contextualSafeguardingRisks.findAll(); },
  },

  absenceTracking: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.absenceTracking.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.absenceTracking.findByChild(childId); },
  },

  localityRisks: {
    async findAll() { return db.localityRisks.findAll(); },
  },

  fireDrills: {
    async findAll() { return db.fireDrills.findAll(); },
  },

  houseMeetings: {
    async findAll() { return db.houseMeetings.findAll(); },
  },

  traumaTherapyLogs: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.traumaTherapyLogs.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.traumaTherapyLogs.findByChild(childId); },
  },

  sleepLog: {
    async findAll() { return db.sleepLog.findAll(); },
  },

  belongingsRecords: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.belongingsRecords.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.belongingsRecords.findByChild(childId); },
  },

  lessonsLearned: {
    async findAll() { return db.lessonsLearned.findAll(); },
  },

  therapeuticInputRecords: {
    async findAll() { return db.therapeuticInputRecords.getAll(); },
  },

  significantEvents: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.significantEvents.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.significantEvents.findByChild(childId); },
  },

  staffDisciplinaryRecords: {
    async findAll() { return db.staffDisciplinaryRecords.getAll(); },
  },

  qualityOfCareReviews: {
    async findAll() { return db.qualityOfCareReviews.getAll(); },
  },

  disclosures: {
    async findAll(filters?: { child_id?: string }) {
      let list = db.disclosures.findAll();
      if (filters?.child_id) list = list.filter((r) => r.child_id === filters.child_id);
      return list;
    },
    async findByChild(childId: string) { return db.disclosures.findByChild(childId); },
  },

  caraPracticeAssessments: savedList("caraPracticeAssessments", db.caraPracticeAssessments),

  // Cara Studio: how a child learns, what Cara drafted, and the home's own resources.
  caraLearningProfiles: savedList("caraLearningProfiles", db.caraLearningProfiles),
  caraStudioOutputs: savedList("caraStudioOutputs", db.caraStudioOutputs),
  caraLibraryResources: savedList("caraLibraryResources", db.caraLibraryResources),

  timeSaved: {
    async findAll() { return getStore().timeSaved; },
  },

  integrityHealEvents: {
    async findAll() { return getStore().integrityHealEvents; },
  },

  caraIncidentSessions: savedList("caraIncidentSessions", {
    async findAll() { return getStore().caraIncidentSessions; },
    async create(session: ReturnType<typeof getStore>["caraIncidentSessions"][number]) { getStore().caraIncidentSessions.push(session); return session; },
  }),

  askCaraAuditEvents: {
    async findAll() {
      if (sb()) return (await readList("askCaraAuditEvents")) as unknown as ReturnType<typeof getStore>["askCaraAuditEvents"];
      return getStore().askCaraAuditEvents;
    },
    /** Kept in full on a live home; the demo keeps the most recent 1,000. */
    async create(data: NonNullable<ReturnType<typeof getStore>["askCaraAuditEvents"]>[number]) {
      const events = getStore().askCaraAuditEvents;
      const evt = {
        ...data,
        id: data.id ?? generateId("ac_evt"),
        createdAt: data.createdAt ?? new Date().toISOString(),
      };
      if (sb()) {
        await changeLists([{ list: "askCaraAuditEvents", added: [evt as unknown as RecordItem], changed: [], removedIds: [] }]);
        return evt;
      }
      events.push(evt);
      if (events.length > 1000) events.splice(0, events.length - 1000);
      return evt;
    },
  },

  shiftPatterns: savedList("shiftPatterns", {
    async findAll() { return getStore().shiftPatterns; },
    async create(pattern: NonNullable<ReturnType<typeof getStore>["shiftPatterns"]>[number]) {
      getStore().shiftPatterns.push(pattern);
      return pattern;
    },
    async update(id: string, pattern: NonNullable<ReturnType<typeof getStore>["shiftPatterns"]>[number]) {
      const s = (getStore());
      const list = ((s.shiftPatterns ?? []));
      s.shiftPatterns = list.map((p) => (p.id === id ? pattern : p));
      return pattern;
    },
    async remove(id: string) {
      const s = (getStore());
      const list = ((s.shiftPatterns ?? []));
      s.shiftPatterns = list.filter((p) => p.id !== id);
    },
  }),

  waterHygieneRecords: {
    async findAll() { return db.waterHygieneRecords.getAll(); },
  },

  fireEquipmentChecks: {
    async findAll() { return db.fireEquipmentChecks.findAll(); },
  },

  // ─────────────────────────────────────────────────────────────────────────
  // Write-slice 2 (2026-08-03): external-AI declarations, prompt bank, professional
  // challenge, regulation profiles, post-incident reflections, voice follow-through.
  // savedList stores what each function changes, so an item that findAll returned
  // has to go back through `save` or `update`: changing it in a route stores nothing.
  // ─────────────────────────────────────────────────────────────────────────

  externalAiDeclarations: savedList("externalAiDeclarations", {
    async findAll() { return getStore().externalAiDeclarations; },
    async findById(id: string) { return getStore().externalAiDeclarations.find((r) => r.id === id) ?? null; },
    async create(decl: NonNullable<ReturnType<typeof getStore>["externalAiDeclarations"]>[number]) {
      const s = (getStore());
      s.externalAiDeclarations = s.externalAiDeclarations ?? [];
      s.externalAiDeclarations.push(decl);
      return decl;
    },
    // Replace-by-id (mirrors the PATCH review mutation exactly).
    async update(id: string, record: NonNullable<ReturnType<typeof getStore>["externalAiDeclarations"]>[number]) {
      const s = (getStore());
      const list = ((s.externalAiDeclarations ?? []));
      const idx = list.findIndex((d) => d.id === id);
      if (idx !== -1) list[idx] = record;
      return record;
    },
  }),

  caraPostIncidentReflections: savedList("caraPostIncidentReflections", {
    async findAll() { return getStore().caraPostIncidentReflections ?? []; },
    async create(rec: NonNullable<ReturnType<typeof getStore>["caraPostIncidentReflections"]>[number]) {
      const s = (getStore());
      s.caraPostIncidentReflections = s.caraPostIncidentReflections ?? [];
      s.caraPostIncidentReflections.push(rec);
      return rec;
    },
  }),

  caraRestorativeConversations: savedList("caraRestorativeConversations", {
    async findAll() { return getStore().caraRestorativeConversations ?? []; },
    async create(rec: NonNullable<ReturnType<typeof getStore>["caraRestorativeConversations"]>[number]) {
      const s = (getStore());
      s.caraRestorativeConversations = s.caraRestorativeConversations ?? [];
      s.caraRestorativeConversations.push(rec);
      return rec;
    },
  }),

  caraPromptBank: savedList("caraPromptBank", {
    async findAll() { return getStore().caraPromptBank ?? []; },
    async create(entry: NonNullable<ReturnType<typeof getStore>["caraPromptBank"]>[number]) {
      const s = (getStore());
      s.caraPromptBank = s.caraPromptBank ?? [];
      s.caraPromptBank.push(entry);
      return entry;
    },
    async remove(id: string) {
      const s = (getStore());
      s.caraPromptBank = (s.caraPromptBank ?? []).filter((p) => p.id !== id);
    },
    async setActive(id: string, active: boolean) {
      const prompt = getStore().caraPromptBank.find((p) => p.id === id);
      if (prompt) Object.assign(prompt, { is_active: active, updated_at: new Date().toISOString() });
    },
  }),

  /** In memory only, and switched off by default (knowledge_governance_write):
   *  it needs storage of its own before it is switched on for a live home. */
  knowledgeGovernance: {
    async findAll() { return getStore().knowledgeGovernance ?? []; },
    async create(record: NonNullable<ReturnType<typeof getStore>["knowledgeGovernance"]>[number]) {
      const s = (getStore());
      s.knowledgeGovernance = s.knowledgeGovernance ?? [];
      s.knowledgeGovernance.push(record);
      return record;
    },
  },

  professionalChallenges: savedList("professionalChallenges", {
    async findAll() { return getStore().professionalChallenges ?? []; },
    async create(challenge: NonNullable<ReturnType<typeof getStore>["professionalChallenges"]>[number]) {
      const s = (getStore());
      s.professionalChallenges = s.professionalChallenges ?? [];
      s.professionalChallenges.push(challenge);
      return challenge;
    },
    async save(item: NonNullable<ReturnType<typeof getStore>["professionalChallenges"]>[number]) { return replaceById(getStore().professionalChallenges ?? [], item); },
  }),

  regulationProfiles: savedList("regulationProfiles", {
    async findAll() { return getStore().regulationProfiles ?? []; },
    async create(profile: NonNullable<ReturnType<typeof getStore>["regulationProfiles"]>[number]) {
      const s = (getStore());
      s.regulationProfiles = s.regulationProfiles ?? [];
      s.regulationProfiles.push(profile);
      return profile;
    },
    async save(item: NonNullable<ReturnType<typeof getStore>["regulationProfiles"]>[number]) { return replaceById(getStore().regulationProfiles ?? [], item); },
  }),

  adultRegulationReflections: savedList("adultRegulationReflections", {
    async findAll() { return getStore().adultRegulationReflections ?? []; },
    async create(reflection: NonNullable<ReturnType<typeof getStore>["adultRegulationReflections"]>[number]) {
      const s = (getStore());
      s.adultRegulationReflections = s.adultRegulationReflections ?? [];
      s.adultRegulationReflections.push(reflection);
      return reflection;
    },
  }),

  voiceConcernLoops: savedList("voiceConcernLoops", {
    async findAll() { return getStore().voiceConcernLoops ?? []; },
    async create(loop: NonNullable<ReturnType<typeof getStore>["voiceConcernLoops"]>[number]) {
      const s = (getStore());
      s.voiceConcernLoops = s.voiceConcernLoops ?? [];
      s.voiceConcernLoops.push(loop);
      return loop;
    },
    async save(item: NonNullable<ReturnType<typeof getStore>["voiceConcernLoops"]>[number]) { return replaceById(getStore().voiceConcernLoops ?? [], item); },
  }),

  /** Enquiries from the public website. */
  earlyAccessRequests: {
    async create(record: EarlyAccessRequest) {
      const c = sb();
      if (c) await rowsOf((c as unknown as SB).from("early_access_requests").insert(record));
      else getStore().earlyAccessRequests.push(record);
      return record;
    },
  },

  // ─────────────────────────────────────────────────────────────────────────
  // DEMO-ONLY extensions — direct-read routes (2026-08-05). findAll returns the
  // live store array so migrating those routes is behaviour-preserving; when a
  // Supabase table lands, only the `if (sb())` branch changes.
  // ─────────────────────────────────────────────────────────────────────────

  annualHealthAssessments: {
    async findAll() { return getStore().annualHealthAssessments ?? []; },
  },
  caraPracticeFlags: savedList("caraPracticeFlags", db.caraPracticeFlags),
  caraStaffWellbeingSignals: {
    async findAll() { return getStore().caraStaffWellbeingSignals ?? []; },
  },
  caraThresholdConsultations: savedList("caraThresholdConsultations", db.caraThresholdConsultations),
  caseFileAudits: {
    async findAll() { return getStore().caseFileAudits ?? []; },
  },
  clothingAllowanceRecords: {
    async findAll() { return getStore().clothingAllowanceRecords ?? []; },
  },
  competencyProfiles: {
    ...staffList<StaffCompetencyProfile>("competency_profiles", db.competencyProfiles),
    findByStaff: async (staffId: string) => latest(await staffRows<StaffCompetencyProfile>("competency_profiles", db.competencyProfiles, { staff_id: staffId })),
  },
  contactDirectoryEntries: {
    async findAll() { return getStore().contactDirectoryEntries ?? []; },
  },
  eduAttendanceRecords: {
    async findAll() { return getStore().eduAttendanceRecords ?? []; },
  },
  ehcpRecords: {
    async findAll() { return getStore().ehcpRecords ?? []; },
  },
  emergencyPlans: {
    async findAll() { return getStore().emergencyPlans ?? []; },
  },
  genogramEntries: {
    async findAll() { return getStore().genogramEntries ?? []; },
  },
  homeworkSessions: {
    async findAll() { return getStore().homeworkSessions ?? []; },
  },
  immunisationRecords: {
    async findAll() { return getStore().immunisationRecords ?? []; },
  },
  improvementObjectives: {
    async findAll() { return getStore().improvementObjectives ?? []; },
  },
  // The 1:1 Sessions page's view of cs_key_work_sessions - the same rows
  // dal.keyWorkingSessions reads, in the richer shape that page records.
  //
  // This used to return getStore().keyworkerSessions, which on a live tenant is
  // gated empty at module load, while the page's writes went to generic_records
  // under record_type 'keyworkerSessions'. So a recorded 1:1 was invisible to
  // the Reg 45 evidence pack, the handover generator, the regulatory pulse and
  // Cara's today-briefing, all of which read cs_key_work_sessions.
  //
  // A failed durable write throws rather than falling back to the store, for
  // the same reason as the KeyWorkingSession writer: with Supabase configured
  // the store is not a place a record survives.
  keyworkerSessions: {
    async findAll(filters?: { child_id?: string }): Promise<KeyworkerSessionRecord[]> {
      const c = sb();
      if (c) {
        let q = c.from("cs_key_work_sessions").select("*").order("planned_date", { ascending: false });
        if (filters?.child_id) q = q.eq("child_id", filters.child_id);
        const { data, error } = await q;
        if (error) throw error;
        return data.map(rowTo1to1);
      }
      const list = getStore().keyworkerSessions ?? [];
      return filters?.child_id ? list.filter((s) => s.child_id === filters.child_id) : list;
    },
    async findById(id: string): Promise<KeyworkerSessionRecord | null> {
      const c = sb();
      if (c) {
        const { data, error } = await c.from("cs_key_work_sessions").select("*").eq("id", id).maybeSingle();
        if (error) throw error;
        return data && rowTo1to1(data);
      }
      return (getStore().keyworkerSessions ?? []).find((s) => s.id === id) ?? null;
    },
    async findByChild(childId: string): Promise<KeyworkerSessionRecord[]> {
      return this.findAll({ child_id: childId });
    },
    async create(data: Partial<KeyworkerSessionRecord>) {
      const c = sb();
      if (c) {
        const { data: row, error } = await c.from("cs_key_work_sessions")
          .insert({ ...oneToOneToRow(data), home_id: homeId() } as never)
          .select("*").single();
        if (error || !row) throw error ?? new Error("1:1 session insert returned no row");
        return rowTo1to1(row);
      }
      const rec = { ...data, id: data.id ?? `kws_${Date.now()}` } as KeyworkerSessionRecord;
      (getStore().keyworkerSessions ?? []).push(rec);
      return rec;
    },
    async update(id: string, data: Partial<KeyworkerSessionRecord>) {
      const c = sb();
      if (c) {
        // home_id is never patched: a session does not move between homes.
        const { data: row, error } = await c.from("cs_key_work_sessions")
          .update({ ...oneToOneToRow(data), updated_at: new Date().toISOString() } as never)
          .eq("id", id).select("*").single();
        if (error || !row) throw error ?? new Error("1:1 session update matched no row");
        return rowTo1to1(row);
      }
      const list = getStore().keyworkerSessions ?? [];
      const i = list.findIndex((s) => s.id === id);
      if (i < 0) return null;
      list[i] = { ...list[i], ...data } as KeyworkerSessionRecord;
      return list[i];
    },
  },
  matchingReferrals: {
    async findAll() { return getStore().matchingReferrals ?? []; },
  },
  multiAgencyMeetings: {
    async findAll() { return getStore().multiAgencyMeetings ?? []; },
  },
  opticiansRecords: {
    async findAll() { return getStore().opticiansRecords ?? []; },
  },
  participationEntries: {
    async findAll() { return getStore().participationEntries ?? []; },
  },
  peerDynamics: {
    async findAll() { return getStore().peerDynamics ?? []; },
  },
  peerGroupDynamics: {
    async findAll() { return getStore().peerGroupDynamics ?? []; },
  },
  placementStabilityRecords: {
    async findAll() { return getStore().placementStabilityRecords ?? []; },
  },
  pocketMoneyAccounts: {
    async findAll() { return getStore().pocketMoneyAccounts ?? []; },
  },
  pocketMoneyTransactions: {
    async findAll() { return getStore().pocketMoneyTransactions ?? []; },
  },
  policyReviewRecords: {
    async findAll() { return getStore().policyReviewRecords ?? []; },
  },
  professionalNetworkContacts: {
    async findAll() { return getStore().professionalNetworkContacts ?? []; },
  },
  protocolDrills: {
    async findAll() { return getStore().protocolDrills ?? []; },
  },
  qualifications: {
    ...staffList<QualificationRecord>("qualification_records", db.qualifications),
    async findExpiring(days: number): Promise<QualificationRecord[]> {
      const cutoff = daysFromNow(days);
      return (await staffRows<QualificationRecord>("qualification_records", db.qualifications))
        .filter((q) => q.expiry_date && q.expiry_date.slice(0, 10) <= cutoff && q.status !== "expired");
    },
  },
  relationshipEntries: savedList("relationshipEntries", db.relationshipEntries),
  restrictionReviews: savedList("restrictionReviews", db.restrictionReviews),
  schoolEngagementEvents: {
    async findAll() { return getStore().schoolEngagementEvents ?? []; },
  },
  staffDebriefRecords: {
    async findAll() { return getStore().staffDebriefRecords ?? []; },
  },
  staffGrievanceRecords: {
    async findAll() { return getStore().staffGrievanceRecords ?? []; },
  },
  staffRecognitionRecords: {
    async findAll() { return getStore().staffRecognitionRecords ?? []; },
  },
  staffWellbeingRecords: {
    async findAll() { return getStore().staffWellbeingRecords ?? []; },
  },
  stayingSafePlans: savedList("stayingSafePlans", db.stayingSafePlans),
  escalations: savedList("escalations", db.escalations),
  successionPlans: savedList("successionPlans", db.successionPlans),
  caraReg45EvidenceItems: savedList("caraReg45EvidenceItems", db.caraReg45EvidenceItems),
  caraReg45Reports: savedList("caraReg45Reports", db.caraReg45Reports),
  caraReg40Triages: savedList("caraReg40Triages", db.caraReg40Triages),
  therapeuticChildImpact: {
    async findAll() { return getStore().therapeuticChildImpact ?? []; },
  },
  trackedDocuments: {
    async findAll() { return getStore().trackedDocuments ?? []; },
  },
  tutoringRecords: {
    async findAll() { return getStore().tutoringRecords ?? []; },
  },

  // ── DEMO-ONLY extensions — typed-compose builder routes (2026-08-05) ──────
  // Same placeholder pattern as above: reads fall back to the in-memory store
  // until a Supabase table lands (then only the `if (sb())` branch changes).
  practiceObservations: staffList<PracticeObservation>("practice_observations", db.practiceObservations),
  writingAssistantAuditEvents: {
    async findAll() { return getStore().writingAssistantAuditEvents ?? []; },
  },

  // ── DEMO-ONLY extensions — uncovered-tier routes (2026-08-05) ─────────────
  // Same placeholder pattern: in-memory reads until a Supabase table lands.
  adhdPlans: {
    async findAll() { return getStore().adhdPlans ?? []; },
  },
  autismPlans: {
    async findAll() { return getStore().autismPlans ?? []; },
  },
  caraPaceAnalyses: {
    async findAll() { return getStore().caraPaceAnalyses ?? []; },
  },
  caraWritingReviews: {
    async findAll() { return getStore().caraWritingReviews ?? []; },
  },
  childFeedbackLoops: {
    async findAll() { return getStore().childFeedbackLoops ?? []; },
  },
  competencyScores: {
    async findAll() { return getStore().competencyScores ?? []; },
  },
  multiDisciplinaryFormulations: {
    async findAll() { return getStore().multiDisciplinaryFormulations ?? []; },
  },
  reg44ActionRecords: genericTable<Reg44ActionRecord>(
    () => db.reg44ActionRecords.getAll(),
    (data) => db.reg44ActionRecords.create(data),
    (id, data) => db.reg44ActionRecords.update(id, data),
    "reg44ActionRecords",
  ),
  // What staff write in Record anything about a colleague, or about the home.
  staffNotes: noteTable("staffNotes"),
  homeNotes: noteTable("homeNotes"),
  reg45EvidenceQueue: {
    async findAll() { return sb() ? sbReg45EvidenceQueue.findAll() : getStore().reg45EvidenceQueue ?? []; },
  },
  sensoryProfileRecords: {
    async findAll() { return getStore().sensoryProfileRecords ?? []; },
  },

  // ── DEMO-ONLY extensions — HQ metering routes (2026-08-05) ────────────────
  // Platform-owner cockpit collections (real seeded arrays). Same placeholder
  // pattern: in-memory reads until Supabase tables land.
  hqAiUsage: {
    async findAll() { return getStore().hqAiUsage ?? []; },
  },
  hqApiCalls: {
    async findAll() { return getStore().hqApiCalls ?? []; },
  },
  hqBreakGlassGrants: {
    async findAll() { return getStore().hqBreakGlassGrants ?? []; },
  },
  hqDecisions: {
    async findAll() { return getStore().hqDecisions ?? []; },
  },
  hqOrganisations: {
    async findAll() { return getStore().hqOrganisations ?? []; },
  },
  hqUsageEvents: {
    async findAll() { return getStore().hqUsageEvents ?? []; },
  },

  // ── Write-slice 3 (2026-08-05) ────────────────────────────────────────────
  shiftCoverNotes: savedList("shiftCoverNotes", {
    async findAll() { return getStore().shiftCoverNotes ?? []; },
    /** One reason per day and period: a new one replaces what was there. */
    async save(note: NonNullable<ReturnType<typeof getStore>["shiftCoverNotes"]>[number]) {
      const notes = (getStore().shiftCoverNotes ??= []);
      const i = notes.findIndex((n) => String(n.date).slice(0, 10) === note.date && n.period === note.period);
      if (i < 0) notes.push(note);
      else notes[i] = { ...note, id: notes[i].id };
      return note;
    },
  }),
  /** One policy object rather than a list. */
  staffingPolicy: {
    async get() {
      return (sb() && (await readSavedSettings<NonNullable<ReturnType<typeof getStore>["staffingPolicy"]>>("staffingPolicy"))) || getStore().staffingPolicy;
    },
    async set(next: NonNullable<ReturnType<typeof getStore>["staffingPolicy"]>) {
      if (sb()) await saveSettings("staffingPolicy", next);
      else getStore().staffingPolicy = next;
      return next;
    },
  },
  caraManagerAlertStates: savedList("caraManagerAlertStates", {
    async findAll() { return getStore().caraManagerAlertStates ?? []; },
    /** Upsert by id. */
    async save(record: NonNullable<ReturnType<typeof getStore>["caraManagerAlertStates"]>[number]) {
      const s = getStore();
      s.caraManagerAlertStates = s.caraManagerAlertStates ?? [];
      const i = s.caraManagerAlertStates.findIndex((r) => r.id === record.id);
      if (i >= 0) s.caraManagerAlertStates[i] = record;
      else s.caraManagerAlertStates.push(record);
      return record;
    },
    /** Reopen = remove the override record. */
    async removeById(id: string) {
      const s = getStore();
      s.caraManagerAlertStates = (s.caraManagerAlertStates ?? []).filter((r) => r.id !== id);
    },
  }),
  caraIncidentTimeline: savedList("caraIncidentTimeline", {
    async findAll() { return getStore().caraIncidentTimeline ?? []; },
  }),
  circleNotes: savedList("circleNotes", {
    async findAll() { return getStore().circleNotes ?? []; },
    async create(data: NonNullable<ReturnType<typeof getStore>["circleNotes"]>[number]) {
      getStore().circleNotes.push(data);
      return data;
    },
  }),
  circleRhythms: {
    async findAll() { return getStore().circleRhythms ?? []; },
    /** Patch a circle's config (enabled / starts_at); returns null if unknown. */
    async update(id: string, patch: { enabled?: boolean; starts_at?: string }) {
      const rhythm = (getStore().circleRhythms ?? []).find((r) => r.id === id);
      if (!rhythm) return null;
      if (typeof patch.enabled === "boolean") rhythm.enabled = patch.enabled;
      if (patch.starts_at) rhythm.starts_at = patch.starts_at;
      rhythm.updated_at = new Date().toISOString();
      return rhythm;
    },
  },
  shiftLifecycleRecords: savedList("shiftLifecycleRecords", {
    async findAll() { return getStore().shiftLifecycleRecords ?? []; },
    async create(data: NonNullable<ReturnType<typeof getStore>["shiftLifecycleRecords"]>[number]) {
      getStore().shiftLifecycleRecords.push(data);
      return data;
    },
    /** Patch-in-place by record id; returns null if unknown. */
    async update(id: string, patch: Partial<NonNullable<ReturnType<typeof getStore>["shiftLifecycleRecords"]>[number]>) {
      const record = (getStore().shiftLifecycleRecords ?? []).find((r) => r.id === id);
      if (!record) return null;
      Object.assign(record, patch);
      return record;
    },
  }),
  helpReflections: savedList("helpReflections", {
    async findAll() { return getStore().helpReflections ?? []; },
    async create(data: NonNullable<ReturnType<typeof getStore>["helpReflections"]>[number]) {
      getStore().helpReflections.push(data);
      return data;
    },
  }),

};

// ─────────────────────────────────────────────────────────────────────────────
// GENERIC TABLE FACTORY — for extended types without dedicated Supabase tables
//
// Creates async CRUD wrappers. When Supabase is enabled, uses the
// `generic_records` catch-all table. Otherwise wraps the in-memory store.
// ─────────────────────────────────────────────────────────────────────────────

type GenericRow = Database["public"]["Tables"]["generic_records"]["Row"];
type CandidateCheckRow = Database["public"]["Tables"]["candidate_checks"]["Update"];
type CandidateReferenceRow = Database["public"]["Tables"]["candidate_references"]["Update"];

/** The columns to write for a change to one, keeping those columns in step. Who
 *  wrote it, and when, never change. */
export function genericRowUpdate(
  existing: GenericRow, changes: Record<string, unknown>,
): Database["public"]["Tables"]["generic_records"]["Update"] {
  const { id: _id, child_id, staff_id, created_by: _by, created_at: _at, updated_at: _changed, updated_by, ...rest } = changes;
  const idFrom = (value: unknown, current: string | null) => (value === undefined ? current : typeof value === "string" && value ? value : null);
  return {
    data: { ...(existing.data as Record<string, Json>), ...(rest as Record<string, Json>) },
    child_id: idFrom(child_id, existing.child_id),
    staff_id: idFrom(staff_id, existing.staff_id),
    updated_by: typeof updated_by === "string" ? updated_by : null,
  };
}

function noteTable(collection: "staffNotes" | "homeNotes") {
  return genericTable<RecordedNote>(
    () => getStore()[collection],
    (data) => {
      const note = { ...data, id: generateId("note"), created_at: new Date().toISOString() } as RecordedNote;
      getStore()[collection].push(note);
      return note;
    },
    undefined,
    collection,
  );
}

export function genericTable<T extends { id: string }>(
  /** In-memory store collection accessor */
  memoryGetAll: () => T[],
  memoryCreate: (data: Partial<T>) => T,
  memoryUpdate?: (id: string, data: Partial<T>) => T | null,
  /** The record_type string for the generic_records table */
  recordType?: string,
) {
  return {
    async findAll(filters?: { child_id?: string; staff_id?: string }): Promise<T[]> {
      const c = sb();
      if (c && recordType) {
        const rows = await sq.getGenericRecords(c, homeId(), recordType, filters);
        return rows.map((r) => fromGenericRow(r) as unknown as T);
      }
      return memoryGetAll();
    },

    async findById(id: string): Promise<T | null> {
      const c = sb();
      if (c && recordType) {
        const r = await sq.getGenericRecordById(c, id);
        return r ? (fromGenericRow(r) as unknown as T) : null;
      }
      return memoryGetAll().find((item) => item.id === id) ?? null;
    },

    async create(data: Partial<T> & { child_id?: string | null; staff_id?: string | null; created_by?: string | null }): Promise<T> {
      const c = sb();
      if (c && recordType) {
        const { id: _id, child_id, staff_id, created_by, ...rest } = data;
        const row = await sq.createGenericRecord(c, {
          home_id: homeId(),
          record_type: recordType,
          data: rest,
          child_id: child_id ?? undefined,
          staff_id: staff_id ?? undefined,
          created_by: created_by ?? undefined,
        });
        // The insert returned nothing, so nothing was stored — say so rather
        // than handing back a record shape the caller will treat as saved.
        if (!row) throw new Error(`generic_records insert returned no row for ${recordType}`);
        return fromGenericRow(row) as unknown as T;
      }
      return memoryCreate(data);
    },

    async update(id: string, data: Partial<T> & { updated_by?: string | null }): Promise<T | null> {
      const c = sb();
      if (c && recordType) {
        const existing = await sq.getGenericRecordById(c, id);
        // Updating a record that is not there is a miss, not a crash — this
        // used to read `.data` straight off a null and throw a 500.
        if (!existing) return null;
        return fromGenericRow(await sq.updateGenericRecord(c, id, genericRowUpdate(existing, data))) as unknown as T;
      }
      return memoryUpdate ? memoryUpdate(id, data) : null;
    },
  };
}
