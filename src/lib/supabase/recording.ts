// ══════════════════════════════════════════════════════════════════════════════
// CARA — RECORDING WRITES (server only)
//
// Where something a member of staff recorded becomes a row in the database.
//
// Why this file exists: the older helpers spread an in-memory object straight
// into an insert, cast away the type error, and swallowed whatever the database
// answered. The database refused nearly all of them — an unknown column, a
// missing date, an id that was not a real one — and the screen still said
// "saved". So, four rules, and every function below keeps them:
//
//   1. Rows are written out column by column against the table's own type. No
//      spreads, no casts: a column that does not exist will not compile.
//   2. A refusal THROWS. Nothing here catches a database error and carries on.
//   3. Anything made from a Care Event carries that event's id, and the database
//      holds one per event — so running it twice returns the first record, and
//      `created` says which of the two happened.
//   4. Nothing is invented to satisfy a required column. A caller that does not
//      know something passes null, or is told the record cannot be stored.
// ══════════════════════════════════════════════════════════════════════════════

import { createServerClient } from "./server";
import { tenantHomeId } from "./tenant";
import type { RawClient } from "./loose-client";
import { todayStr } from "@/lib/utils";
import type { Database, Json } from "./types";
import type {
  AdministrationStatus, IncidentSeverity, IncidentType, SystemRole, TaskCategory, TaskPriority,
} from "@/lib/constants";
import type { DailyLogEntry, Expense, IncidentNotification, Shift } from "@/types";
import type { ChronologyCategory, ChronologyEntry, MaintenanceItem, MissingEpisode, Notification } from "@/types/extended";
import { errorMessage } from "@/lib/http/error-message";

type Tables = Database["public"]["Tables"];
type Row<T extends keyof Tables> = Tables[T]["Row"];
type Insert<T extends keyof Tables> = Tables[T]["Insert"];

/** What a jsonb column holds. No `undefined`: leave a key out, or pass null. */
export type JsonRecord = { [key: string]: Json };

/** A stored row, and whether this call created it or found it already there. */
export interface Saved<R> {
  row: R;
  created: boolean;
}

// ── Errors ────────────────────────────────────────────────────────────────────

interface DbError {
  code?: string | null;
  message?: string | null;
}

/** The record was not stored: the database refused it, or (given a sentence) it
 *  could not be sent at all. Never carries the row's contents: Postgres puts
 *  those in `details`, which is deliberately not read. */
export class RecordingError extends Error {
  readonly table: string;
  readonly code: string | null;
  /** Set when the message was written for staff rather than by the database. */
  readonly forStaff: boolean;
  constructor(table: string, cause: DbError | string) {
    super(typeof cause === "string" ? cause : (cause.message ?? "unknown database error"));
    this.name = "RecordingError";
    this.table = table;
    this.code = typeof cause === "string" ? null : (cause.code || null);
    this.forStaff = typeof cause === "string";
  }
}

/** The database's error code, from our error or from supabase-js's own. */
export function databaseErrorCode(err: unknown): string | null {
  const code = err !== null && typeof err === "object" && "code" in err ? err.code : null;
  return typeof code === "string" && code !== "" ? code : null;
}

/** Unknown column / table / conflict target: the code is ahead of the database. */
const DATABASE_BEHIND = new Set(["PGRST204", "PGRST205", "42703", "42P01", "42P10"]);

/** What to tell a member of staff. Plain, accurate, and free of record content. */
export function recordingFailureReason(err: unknown): string {
  if (err instanceof RecordingError && err.forStaff) return err.message;
  const code = databaseErrorCode(err);
  if (!code) return "Cara couldn't reach its database.";
  const missingEnumValue = code === "22P02" && /enum/i.test(errorMessage(err, ""));
  if (DATABASE_BEHIND.has(code) || missingEnumValue) return `Cara's database is missing an update it needs to store this (${code}).`;
  if (code === "23503") return `The child or staff member on this entry isn't in Cara's records (${code}).`;
  if (/^(22|23)/.test(code)) return `Part of this entry isn't in a form Cara can store (${code}).`;
  return `Cara's database didn't accept this (${code}).`;
}

/** For the server log. Table, code and message only — never the record. */
export function logRecordingFailure(context: string, err: unknown): void {
  const table = err instanceof RecordingError ? `${err.table} ` : "";
  console.error(`[recording] ${context}: ${table}${databaseErrorCode(err) ?? ""} ${errorMessage(err, "unknown error")}`);
}

// ── Building blocks ───────────────────────────────────────────────────────────

function client(table: string) {
  const c = createServerClient();
  if (!c) throw new RecordingError(table, "Cara isn't connected to a database.");
  return c;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The id if it is a real database id, else null. For OPTIONAL links only — a
 *  demo id or a placeholder is not a person, so the link is left empty. */
export function idOrNull(id: unknown): string | null {
  return typeof id === "string" && UUID.test(id) ? id : null;
}

function requireId(table: string, id: unknown, missing: string): string {
  const real = idOrNull(id);
  if (!real) throw new RecordingError(table, missing);
  return real;
}

/** "14:30" / "14:30:00" → "14:30"; anything else → null (not recorded). */
export function timeOrNull(time: unknown): string | null {
  const m = typeof time === "string" ? /^([01]\d|2[0-3]):([0-5]\d)/.exec(time) : null;
  return m ? `${m[1]}:${m[2]}` : null;
}

/** A whole mood score from 1 to 10, else null (not recorded). */
export function moodOrNull(score: unknown): number | null {
  return typeof score === "number" && Number.isInteger(score) && score >= 1 && score <= 10 ? score : null;
}

async function insertedOrExisting<R>(
  table: string,
  insert: PromiseLike<{ data: R[] | null; error: DbError | null }>,
  existing?: () => PromiseLike<{ data: R | null; error: DbError | null }>,
): Promise<Saved<R>> {
  const ins = await insert;
  if (ins.error) throw new RecordingError(table, ins.error);
  const row = ins.data?.[0];
  if (row) return { row, created: true };
  if (existing) {
    const found = await existing();
    if (found.error) throw new RecordingError(table, found.error);
    if (found.data) return { row: found.data, created: false };
  }
  throw new RecordingError(table, "Cara's database didn't confirm the record was stored.");
}

// ── References (INC-2026-0001) ────────────────────────────────────────────────

const REFERENCE_ATTEMPTS = 5;

/** The next free reference, read from the database. Counting records in memory
 *  restarts at 1 whenever the server does, and the database refuses the repeat. */
async function nextReference(table: "incidents" | "missing_episodes", prefix: string, width: number): Promise<string> {
  const stem = `${prefix}-${todayStr().slice(0, 4)}-`;
  const { data, error } = await client(table)
    .from(table)
    .select("reference")
    .like("reference", `${stem}%`)
    .order("reference", { ascending: false })
    .limit(50);
  if (error) throw new RecordingError(table, error);
  const highest = (data ?? [])
    .map((r) => Number(/^(\d+)$/.exec(r.reference.slice(stem.length))?.[1] ?? 0))
    .reduce((a, b) => Math.max(a, b), 0);
  return `${stem}${String(highest + 1).padStart(width, "0")}`;
}

/** Two people saving at once can be offered the same number; the second one
 *  simply takes the next. */
async function withReference<R>(
  table: "incidents" | "missing_episodes",
  prefix: string,
  width: number,
  save: (reference: string) => Promise<Saved<R>>,
): Promise<Saved<R>> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await save(await nextReference(table, prefix, width));
    } catch (err) {
      const taken = err instanceof RecordingError && err.code === "23505" && /reference/.test(err.message);
      if (!taken || attempt >= REFERENCE_ATTEMPTS) throw err;
    }
  }
}

// ── Daily log ─────────────────────────────────────────────────────────────────

export interface DailyLogInput {
  childId: string | null | undefined;
  staffId: string | null | undefined;
  date: string;
  time: string | null;
  entryType: DailyLogEntry["entry_type"];
  content: string;
  moodScore: number | null;
  isSignificant: boolean;
  /** True when Cara wrote the entry from another record, not a person. */
  autoGenerated: boolean;
  linkedIncidentId?: string | null;
  careEventId?: string;
}

export async function saveDailyLogEntry(input: DailyLogInput): Promise<Saved<Row<"daily_log_entries">>> {
  const table = "daily_log_entries";
  const staffId = requireId(table, input.staffId, "The person recording this isn't linked to a staff record in Cara.");
  const row: Insert<"daily_log_entries"> = {
    home_id: tenantHomeId(),
    child_id: requireId(table, input.childId, "A daily log entry needs a child."),
    date: input.date,
    time: timeOrNull(input.time),
    entry_type: input.entryType,
    content: input.content,
    mood_score: moodOrNull(input.moodScore),
    staff_id: staffId,
    linked_incident_id: idOrNull(input.linkedIncidentId),
    is_significant: input.isSignificant,
    auto_generated: input.autoGenerated,
    created_by: staffId,
  };
  const c = client(table);
  const eventId = input.careEventId;
  if (!eventId) return insertedOrExisting(table, c.from(table).insert(row).select());
  return insertedOrExisting(
    table,
    c.from(table).upsert({ ...row, care_event_id: eventId }, { onConflict: "care_event_id", ignoreDuplicates: true }).select(),
    () => c.from(table).select("*").eq("care_event_id", eventId).maybeSingle(),
  );
}

// ── Incidents ─────────────────────────────────────────────────────────────────

export interface IncidentInput {
  childId: string | null | undefined;
  reportedBy: string | null | undefined;
  type: IncidentType;
  severity: IncidentSeverity;
  date: string;
  time: string | null;
  location: string | null;
  description: string;
  immediateAction: string;
  childAccount?: string | null;
  witnesses?: string[];
  notifications?: IncidentNotification[];
  bodyMapRequired: boolean;
  requiresOversight: boolean;
  /** INC unless the record is a safeguarding concern (SG) or a complaint (CMP). */
  referencePrefix?: "INC" | "SG" | "CMP";
  careEventId?: string;
}

export async function saveIncident(input: IncidentInput): Promise<Saved<Row<"incidents">>> {
  const table = "incidents";
  const c = client(table);
  const reportedBy = requireId(table, input.reportedBy, "The person recording this isn't linked to a staff record in Cara.");
  const childId = requireId(table, input.childId, "An incident record needs a child.");
  const eventId = input.careEventId;

  // Look first: a repeat must not use up a reference number.
  if (eventId) {
    const prior = await c.from(table).select("*").eq("care_event_id", eventId).maybeSingle();
    if (prior.error) throw new RecordingError(table, prior.error);
    if (prior.data) return { row: prior.data, created: false };
  }

  return withReference(table, input.referencePrefix ?? "INC", 4, (reference) => {
    const row: Insert<"incidents"> = {
      home_id: tenantHomeId(),
      reference,
      type: input.type,
      severity: input.severity,
      child_id: childId,
      date: input.date,
      time: timeOrNull(input.time),
      location: input.location,
      description: input.description,
      immediate_action: input.immediateAction,
      child_account: input.childAccount ?? null,
      reported_by: reportedBy,
      witnesses: (input.witnesses ?? []).filter((w) => idOrNull(w)),
      body_map_required: input.bodyMapRequired,
      body_map_completed: false,
      body_map_url: null,
      notifications: (input.notifications ?? []).map((n) => ({
        role: n.role, name: n.name, method: n.method, notified_at: n.notified_at, acknowledged: n.acknowledged,
      })),
      requires_oversight: input.requiresOversight,
      oversight_note: null,
      oversight_by: null,
      oversight_at: null,
      status: "open",
      outcome: null,
      lessons_learned: null,
      linked_task_ids: [],
      linked_document_ids: [],
      cara_oversight_used: false,
      created_by: reportedBy,
      updated_by: reportedBy,
    };
    if (!eventId) return insertedOrExisting(table, c.from(table).insert(row).select());
    return insertedOrExisting(
      table,
      c.from(table).upsert({ ...row, care_event_id: eventId }, { onConflict: "care_event_id", ignoreDuplicates: true }).select(),
      () => c.from(table).select("*").eq("care_event_id", eventId).maybeSingle(),
    );
  });
}

/** An incident lists its follow-up tasks, so its page can show them. */
export async function saveIncidentTaskLinks(incidentId: string, taskIds: string[]): Promise<void> {
  const table = "incidents";
  const { data, error } = await client(table).from(table).update({ linked_task_ids: taskIds }).eq("id", incidentId).select("id");
  if (error) throw new RecordingError(table, error);
  if (!data?.length) throw new RecordingError(table, "Cara's database didn't confirm the tasks were linked to the incident.");
}

// ── Missing episodes ──────────────────────────────────────────────────────────

export interface MissingEpisodeInput {
  childId: string | null | undefined;
  createdBy: string | null | undefined;
  date: string;
  time: string | null;
  /** "not_assessed" when nobody has judged it — never a guess. */
  riskLevel: MissingEpisode["risk_level"];
  locationLastSeen: string | null;
  reportedToPolice: boolean;
  policeReference?: string | null;
  reportedToLa?: boolean;
  notes: string | null;
  linkedIncidentId?: string | null;
  careEventId?: string;
}

export async function saveMissingEpisode(input: MissingEpisodeInput): Promise<Saved<Row<"missing_episodes">>> {
  const table = "missing_episodes";
  const c = client(table);
  const childId = requireId(table, input.childId, "A missing episode record needs a child.");
  const eventId = input.careEventId;

  if (eventId) {
    const prior = await c.from(table).select("*").eq("care_event_id", eventId).maybeSingle();
    if (prior.error) throw new RecordingError(table, prior.error);
    if (prior.data) return { row: prior.data, created: false };
  }

  return withReference(table, "MFC", 3, (reference) => {
    const row: Insert<"missing_episodes"> = {
      home_id: tenantHomeId(),
      reference,
      child_id: childId,
      date_missing: input.date,
      time_missing: timeOrNull(input.time),
      date_returned: null,
      time_returned: null,
      duration_hours: null,
      risk_level: input.riskLevel,
      location_last_seen: input.locationLastSeen?.trim() || "Not recorded",
      return_location: null,
      reported_to_police: input.reportedToPolice,
      police_reference: input.policeReference?.trim() || null,
      reported_to_la: input.reportedToLa ?? false,
      // The form asks whether, not when, so the time stays blank.
      la_notified_at: null,
      return_interview_completed: false,
      return_interview_by: null,
      return_interview_date: null,
      return_interview_notes: null,
      contextual_safeguarding_risk: null,
      linked_incident_id: idOrNull(input.linkedIncidentId),
      pattern_notes: input.notes,
      status: "active",
      created_by: idOrNull(input.createdBy),
    };
    if (!eventId) return insertedOrExisting(table, c.from(table).insert(row).select());
    return insertedOrExisting(
      table,
      c.from(table).upsert({ ...row, care_event_id: eventId }, { onConflict: "care_event_id", ignoreDuplicates: true }).select(),
      () => c.from(table).select("*").eq("care_event_id", eventId).maybeSingle(),
    );
  });
}

// ── Tasks ─────────────────────────────────────────────────────────────────────

export interface TaskInput {
  title: string;
  description: string;
  category: TaskCategory;
  priority: TaskPriority;
  dueDate: string | null;
  /** Null leaves the task visibly unassigned, which is better than assigning it
   *  to somebody who does not work here. */
  assignedTo?: string | null;
  assignedRole?: SystemRole | null;
  linkedChildId?: string | null;
  linkedIncidentId?: string | null;
  linkedDocumentId?: string | null;
  requiresSignOff?: boolean;
  /** Passed up to somebody. `to` is null when nobody here holds that post. */
  escalation?: { to: string | null; reason: string };
  tags?: string[];
  createdBy?: string | null;
  autoGenerated: boolean;
  /** Set together: the event, and which of its tasks this is. */
  careEvent?: { id: string; taskType: string };
}

export async function saveTask(input: TaskInput): Promise<Saved<Row<"tasks">>> {
  const table = "tasks";
  const c = client(table);
  const row: Insert<"tasks"> = {
    home_id: tenantHomeId(),
    title: input.title,
    description: input.description,
    category: input.category,
    priority: input.priority,
    status: "not_started",
    assigned_to: idOrNull(input.assignedTo),
    assigned_role: input.assignedRole ?? null,
    due_date: input.dueDate,
    requires_sign_off: input.requiresSignOff ?? false,
    escalated: input.escalation !== undefined,
    escalated_to: idOrNull(input.escalation?.to),
    escalated_at: input.escalation ? new Date().toISOString() : null,
    escalation_reason: input.escalation?.reason ?? null,
    linked_child_id: idOrNull(input.linkedChildId),
    linked_incident_id: idOrNull(input.linkedIncidentId),
    linked_document_id: idOrNull(input.linkedDocumentId),
    tags: input.tags ?? [],
    auto_generated: input.autoGenerated,
    created_by: idOrNull(input.createdBy),
    updated_by: idOrNull(input.createdBy),
  };
  const ev = input.careEvent;
  if (!ev) return insertedOrExisting(table, c.from(table).insert(row).select());
  return insertedOrExisting(
    table,
    c.from(table)
      .upsert({ ...row, care_event_id: ev.id, care_event_task_type: ev.taskType }, { onConflict: "care_event_id,care_event_task_type", ignoreDuplicates: true })
      .select(),
    () => c.from(table).select("*").eq("care_event_id", ev.id).eq("care_event_task_type", ev.taskType).maybeSingle(),
  );
}

// ── Chronology ────────────────────────────────────────────────────────────────

export interface ChronologyInput {
  childId: string | null | undefined;
  recordedBy: string;
  date: string;
  time: string | null;
  category: ChronologyCategory;
  title: string;
  description: string;
  significance: ChronologyEntry["significance"];
  linkedIncidentId?: string | null;
  careEventId?: string;
  /** Where it came from, when it was brought in from an earlier placement's chronology. */
  importedFrom?: string;
}

export async function saveChronologyEntry(input: ChronologyInput): Promise<Saved<Row<"chronology_entries">>> {
  const table = "chronology_entries";
  const c = client(table);
  const row: Insert<"chronology_entries"> = {
    home_id: tenantHomeId(),
    child_id: requireId(table, input.childId, "A chronology entry needs a child."),
    date: input.date,
    time: timeOrNull(input.time),
    category: input.category,
    title: input.title,
    description: input.description,
    significance: input.significance,
    recorded_by: input.recordedBy,
    linked_incident_id: idOrNull(input.linkedIncidentId),
    ...(input.importedFrom ? { imported: true, source_label: input.importedFrom } : {}),
  };
  const eventId = input.careEventId;
  if (!eventId) return insertedOrExisting(table, c.from(table).insert(row).select());
  return insertedOrExisting(
    table,
    c.from(table).upsert({ ...row, care_event_id: eventId }, { onConflict: "care_event_id", ignoreDuplicates: true }).select(),
    () => c.from(table).select("*").eq("care_event_id", eventId).maybeSingle(),
  );
}

// ── What an earlier version of a care event already made ─────────────────────
// Amending an entry makes a new care event. Its incident, missing episode and
// follow-up task are cases with their own history, so the amended entry points
// at the one already open instead of opening a second.

export async function findIncidentForCareEvents(careEventIds: string[]): Promise<{ id: string; reference: string; severity: string } | null> {
  if (careEventIds.length === 0) return null;
  const { data, error } = await client("incidents").from("incidents")
    .select("id, reference, severity").in("care_event_id", careEventIds).limit(1);
  if (error) throw new RecordingError("incidents", error);
  return data?.[0] ?? null;
}

export async function findMissingEpisodeForCareEvents(careEventIds: string[]): Promise<{ id: string; reference: string } | null> {
  if (careEventIds.length === 0) return null;
  const { data, error } = await client("missing_episodes").from("missing_episodes")
    .select("id, reference").in("care_event_id", careEventIds).limit(1);
  if (error) throw new RecordingError("missing_episodes", error);
  return data?.[0] ?? null;
}

export async function findTaskForCareEvents(careEventIds: string[], taskType: string): Promise<{ id: string } | null> {
  if (careEventIds.length === 0) return null;
  const { data, error } = await client("tasks").from("tasks")
    .select("id").in("care_event_id", careEventIds).eq("care_event_task_type", taskType).limit(1);
  if (error) throw new RecordingError("tasks", error);
  return data?.[0] ?? null;
}

// ── In-app alerts ─────────────────────────────────────────────────────────────

export interface AlertInput {
  recipientId: string;
  title: string;
  body: string;
  type: Notification["type"];
  priority: Notification["priority"];
  actionUrl: string | null;
  entityType: string | null;
  entityId: string | null;
}

export async function saveAlert(input: AlertInput): Promise<Saved<Row<"notifications">>> {
  const table = "notifications";
  const row: Insert<"notifications"> = {
    home_id: tenantHomeId(),
    recipient_id: input.recipientId,
    title: input.title,
    body: input.body,
    type: input.type,
    priority: input.priority,
    read: false,
    read_at: null,
    action_url: input.actionUrl,
    entity_type: input.entityType,
    entity_id: input.entityId,
  };
  return insertedOrExisting(table, client(table).from(table).insert(row).select());
}

/** Alert somebody about a record once. A retry after a failed alert sends it; a
 *  retry after a successful one does not ring the manager's phone again. */
export async function alertOnce(input: AlertInput & { entityType: string; entityId: string }): Promise<void> {
  const table = "notifications";
  const { data, error } = await client(table).from(table).select("id")
    .eq("recipient_id", input.recipientId)
    .eq("entity_type", input.entityType)
    .eq("entity_id", input.entityId)
    .eq("title", input.title)
    .limit(1);
  if (error) throw new RecordingError(table, error);
  if (data && data.length > 0) return;
  await saveAlert(input);
}

// ── Education ─────────────────────────────────────────────────────────────────

export interface EducationEventInput {
  childId: string | null | undefined;
  staffId: string;
  recordType: string;
  title: string;
  date: string;
  details: string;
  status: string;
  careEventId: string;
}

export async function saveEducationEvent(input: EducationEventInput): Promise<Saved<Row<"cs_education_events">>> {
  const table = "cs_education_events";
  const c = client(table);
  const row: Insert<"cs_education_events"> = {
    home_id: tenantHomeId(),
    child_id: requireId(table, input.childId, "An education record needs a child."),
    record_type: input.recordType,
    title: input.title,
    date: input.date,
    details: input.details,
    status: input.status,
    staff_id: input.staffId,
    care_event_id: input.careEventId,
  };
  return insertedOrExisting(
    table,
    c.from(table).upsert(row, { onConflict: "care_event_id", ignoreDuplicates: true }).select(),
    () => c.from(table).select("*").eq("care_event_id", input.careEventId).maybeSingle(),
  );
}

// ── Maintenance ───────────────────────────────────────────────────────────────

export interface MaintenanceInput {
  title: string;
  notes: string;
  priority: MaintenanceItem["priority"];
  /** When it should be looked at by. The page lists repairs in this order. */
  dueDate: string;
  reportedBy: string;
  /** "general" when nobody has said. */
  category?: string;
  assignedTo?: string | null;
  recurring?: boolean;
}

export async function saveMaintenanceItem(input: MaintenanceInput): Promise<Saved<Row<"maintenance_items">>> {
  const table = "maintenance_items";
  const row: Insert<"maintenance_items"> = {
    home_id: tenantHomeId(),
    title: input.title,
    category: input.category ?? "general",
    priority: input.priority,
    status: "open",
    due_date: input.dueDate,
    assigned_to: input.assignedTo ?? null,
    notes: input.notes,
    recurring: input.recurring ?? false,
    created_by: input.reportedBy,
    updated_by: input.reportedBy,
  };
  return insertedOrExisting(table, client(table).from(table).insert(row).select());
}

// ── Expenses ──────────────────────────────────────────────────────────────────

/** A claim waiting for approval. */
export type ExpenseInput = Pick<Expense, "category" | "description" | "amount" | "date" | "payment_method" | "submitted_by">;

export async function saveExpense(input: ExpenseInput): Promise<Row<"expenses">> {
  const table = "expenses";
  const { data, error } = await client(table).from(table).insert({
    ...input, home_id: tenantHomeId(), status: "submitted", receipt_url: null, approved_by: null, approved_at: null,
    linked_child_id: null, created_by: input.submitted_by,
  }).select().single();
  if (error) throw new RecordingError(table, error);
  return data;
}

// ── Medication doses ──────────────────────────────────────────────────────────

export interface DoseInput {
  medicationId: string;
  childId: string;
  /** The scheduled dose this answers, or null when nothing was scheduled. */
  scheduledDoseId: string | null;
  /** When it was given, refused or missed, with London's offset. */
  when: string;
  status: Exclude<AdministrationStatus, "scheduled">;
  /** False when the child did not have it, so no time "given" is stored. */
  taken: boolean;
  administeredBy: string;
  witnessedBy: string | null;
  doseGiven: string | null;
  reasonNotGiven: string | null;
  notes: string | null;
  prnReason: string | null;
  prnEffectiveness: string | null;
  recordedBy: string;
}

/** Null when that scheduled dose already has an outcome: a second person must be
 *  told about the first one, not write over it. */
export async function saveDose(input: DoseInput): Promise<Row<"medication_administrations"> | null> {
  const table = "medication_administrations";
  const outcome = {
    status: input.status,
    actual_time: input.taken ? input.when : null,
    administered_by: input.administeredBy,
    witnessed_by: input.witnessedBy,
    dose_given: input.doseGiven,
    reason_not_given: input.reasonNotGiven,
    notes: input.notes,
    prn_reason: input.prnReason,
    prn_effectiveness: input.prnEffectiveness,
  };
  if (input.scheduledDoseId) {
    const { data, error } = await client(table).from(table).update(outcome).eq("id", input.scheduledDoseId).eq("status", "scheduled").select();
    if (error) throw new RecordingError(table, error);
    return data?.[0] ?? null;
  }
  const row: Insert<"medication_administrations"> = {
    ...outcome,
    home_id: tenantHomeId(),
    medication_id: input.medicationId,
    child_id: input.childId,
    scheduled_time: input.when,
    created_by: input.recordedBy,
  };
  return (await insertedOrExisting(table, client(table).from(table).insert(row).select())).row;
}

// ── The rota, and clocking in and out ─────────────────────────────────────────

/** The table keeps times as "14:05:00"; the app compares them as "14:05". */
const shiftFromRow = (row: Row<"shifts">) => ({
  ...row,
  start_time: row.start_time.slice(0, 5), end_time: row.end_time.slice(0, 5),
  actual_start: timeOrNull(row.actual_start), actual_end: timeOrNull(row.actual_end),
}) as Shift;

/** Everyone's shifts from one day to another, both included. */
export async function readShifts(from: string, to: string): Promise<Shift[]> {
  const table = "shifts";
  const rows = await everyRow<Row<"shifts">>(table, (first, last) =>
    client(table).from(table).select("*").eq("home_id", tenantHomeId()).gte("date", from).lte("date", to)
      .order("date").order("start_time").order("id").range(first, last));
  return rows.map(shiftFromRow);
}

/** All of one person's shifts, newest first. */
export async function readShiftsOf(staffId: string): Promise<Shift[]> {
  const table = "shifts";
  const rows = await everyRow<Row<"shifts">>(table, (first, last) =>
    client(table).from(table).select("*").eq("home_id", tenantHomeId()).eq("staff_id", staffId)
      .order("date", { ascending: false }).order("id").range(first, last));
  return rows.map(shiftFromRow);
}

export async function readShift(id: string): Promise<Shift | null> {
  const table = "shifts";
  if (!idOrNull(id)) return null;
  const { data, error } = await client(table).from(table).select("*").eq("home_id", tenantHomeId()).eq("id", id).maybeSingle();
  if (error) throw new RecordingError(table, error);
  return data ? shiftFromRow(data) : null;
}

/** A shift going on the rota. Nobody chosen makes it an open shift. */
export type NewShift = Pick<Shift, "date" | "shift_type" | "start_time" | "end_time" | "notes" | "created_by"> & { staff_id: string | null };

/** All of them or, if any is refused, none. */
export async function saveShifts(shifts: NewShift[]): Promise<Shift[]> {
  const table = "shifts";
  if (shifts.length === 0) return [];
  const { data, error } = await client(table).from(table).insert(shifts.map((shift) => ({
    home_id: tenantHomeId(), staff_id: idOrNull(shift.staff_id), is_open_shift: !shift.staff_id, status: "scheduled",
    date: shift.date, shift_type: shift.shift_type, start_time: shift.start_time, end_time: shift.end_time,
    notes: shift.notes, created_by: idOrNull(shift.created_by),
  }))).select();
  if (error) throw new RecordingError(table, error);
  return data.map(shiftFromRow);
}

export type ShiftChange = Partial<Pick<Shift, "staff_id" | "status" | "notes" | "is_open_shift"
  | "clock_in_at" | "clock_out_at" | "actual_start" | "actual_end" | "overtime_minutes" | "break_minutes">>;

/** Null when it is no longer on the rota. */
export async function changeShift(id: string, change: ShiftChange): Promise<Shift | null> {
  const table = "shifts";
  const { data, error } = await client(table).from(table).update(change).eq("home_id", tenantHomeId()).eq("id", id).select().maybeSingle();
  if (error) throw new RecordingError(table, error);
  return data ? shiftFromRow(data) : null;
}

/** Confirm every shift still waiting to be published, both days included. Open
 *  shifts, and any already worked or marked absent, are left alone. */
export async function publishShifts(from: string, to: string): Promise<Shift[]> {
  const table = "shifts";
  const { data, error } = await client(table).from(table).update({ status: "confirmed" }).eq("home_id", tenantHomeId())
    .eq("status", "scheduled").eq("is_open_shift", false).gte("date", from).lte("date", to).select();
  if (error) throw new RecordingError(table, error);
  return data.map(shiftFromRow);
}

export interface ShiftHandover { shift: Shift; to: string }

/** Give shifts to other people: all of them or, if any is refused, none. */
export async function handOverShifts(handovers: ShiftHandover[]): Promise<void> {
  const table = "shifts";
  if (handovers.length === 0) return;
  // One upsert so it is one change. Postgres wants the required columns even
  // though every shift is already there; only staff_id is different.
  const { error } = await client(table).from(table).upsert(handovers.map(({ shift, to }) => ({
    id: shift.id, home_id: tenantHomeId(), staff_id: to,
    date: shift.date, shift_type: shift.shift_type, start_time: shift.start_time, end_time: shift.end_time,
  })));
  if (error) throw new RecordingError(table, error);
}

/** `isNew` when there was nothing on the rota to clock into. */
export async function saveClocking(shift: Shift, isNew: boolean): Promise<void> {
  const table = "shifts";
  const clocked = {
    clock_in_at: shift.clock_in_at, clock_out_at: shift.clock_out_at, actual_start: shift.actual_start, actual_end: shift.actual_end,
    overtime_minutes: shift.overtime_minutes, notes: shift.notes, status: shift.status,
  };
  const { data, error } = isNew
    ? await client(table).from(table).insert({
        id: shift.id, home_id: tenantHomeId(), staff_id: shift.staff_id, date: shift.date, shift_type: shift.shift_type,
        start_time: shift.start_time, end_time: shift.end_time, break_minutes: shift.break_minutes,
        is_open_shift: false, created_by: shift.staff_id, ...clocked,
      }).select("id")
    : await client(table).from(table).update(clocked).eq("home_id", tenantHomeId()).eq("id", shift.id).select("id");
  if (error) throw new RecordingError(table, error);
  if (!data || data.length === 0) throw new RecordingError(table, "This shift is no longer on the rota. Please refresh the page.");
}

// ── Records without a table of their own ──────────────────────────────────────

export interface GenericRecordInput {
  recordType: string;
  data: JsonRecord;
  childId?: string | null;
  staffId?: string | null;
  createdBy?: string | null;
  /** The same source is only ever filed once under a record type. */
  sourceKey?: string;
}

export async function saveGenericRecord(input: GenericRecordInput): Promise<Saved<Row<"generic_records">>> {
  const table = "generic_records";
  const c = client(table);
  const row: Insert<"generic_records"> = {
    home_id: tenantHomeId(),
    record_type: input.recordType,
    data: input.data,
    child_id: input.childId ?? null,
    staff_id: input.staffId ?? null,
    created_by: input.createdBy ?? null,
    updated_by: null,
  };
  const key = input.sourceKey;
  if (!key) return insertedOrExisting(table, c.from(table).insert(row).select());
  return insertedOrExisting(
    table,
    c.from(table).upsert({ ...row, source_key: key }, { onConflict: "record_type,source_key", ignoreDuplicates: true }).select(),
    () => c.from(table).select("*").eq("record_type", input.recordType).eq("source_key", key).maybeSingle(),
  );
}

/** One of those records as the rest of Cara holds it. */
export type RecordItem = { id: string } & Record<string, unknown>;

/** A generic_records row as the record it holds. Who it is about and who wrote
 *  it are kept in columns of their own, so they are put back here: without them,
 *  every one of these records read on a live home had lost its child. */
export function fromGenericRow(row: Row<"generic_records">): RecordItem {
  return {
    ...(row.data as Record<string, unknown>), // an object by construction
    ...(row.child_id ? { child_id: row.child_id } : {}),
    ...(row.staff_id ? { staff_id: row.staff_id } : {}),
    ...(row.created_by ? { created_by: row.created_by } : {}),
    home_id: row.home_id, // where it is kept, whatever home the screen named
    id: row.id,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** The database hands over at most 1,000 rows at a time, so this asks until it has them all.
 *  Ask for the oldest first: a row saved in the meantime then goes on the end. */
export async function everyRow<R>(
  table: string,
  page: (from: number, to: number) => PromiseLike<{ data: R[] | null; error: DbError | null }>,
): Promise<R[]> {
  const pageSize = 1000;
  const rows: R[] = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + pageSize - 1);
    if (error) throw new RecordingError(table, error);
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) return rows;
  }
}

/** Every general record of one type, oldest first. `since` leaves out those stored before it. */
export async function readGenericRecords(recordType: string, since?: string): Promise<RecordItem[]> {
  const table = "generic_records";
  const rows = await everyRow<Row<"generic_records">>(table, (from, to) => {
    const query = client(table).from(table).select("*").eq("home_id", tenantHomeId()).eq("record_type", recordType);
    return (since ? query.gte("created_at", since) : query)
      .order("created_at", { ascending: true }).order("id", { ascending: true })
      .range(from, to);
  });
  return rows.map(fromGenericRow);
}

// ── Whole lists ───────────────────────────────────────────────────────────────
// Parts of Cara work on a list as a whole (lib/db/saved-lists). Most of those are
// kept in general_records. These have a table of their own instead, with a column
// for each field, so the record goes in as it is.

interface OwnTable {
  table: string;
  /** Only where the columns go by other names than the fields. */
  toRow?: (item: RecordItem) => Record<string, unknown>;
  fromRow?: (row: RecordItem) => RecordItem;
}

const OWN_TABLE: Record<string, OwnTable> = {
  caraIncidentSessions: { table: "incident_sessions" },
  caraIncidentTimeline: { table: "incident_timeline_entries" },
  caraRecordingReviews: { table: "cara_recording_reviews" },
  caraRestorativeConversations: { table: "restorative_conversations" },
  caraPostIncidentReflections: { table: "post_incident_reflections" },
  reflectiveSupervisions: { table: "reflective_supervisions" },
  caraStudioOutputs: { table: "cara_studio_outputs" },
  // What Cara's AI suggested and what a person did about it, wherever in Cara that was.
  "intelligence:caraAuditTrail": {
    table: "cara_audit_logs",
    toRow: ({ id, child_id, user_id, action_type, source_table, source_id, created_at, home_id: _home, ...metadata }) => ({
      id, child_id, user_id, action_type, entity_type: source_table, entity_id: source_id, created_at, metadata,
    }),
    fromRow: ({ entity_type, entity_id, metadata, ...row }) => {
      const { note, ...details } = (metadata ?? {}) as JsonRecord;
      return { ...(note ? { human_edit: note } : {}), ...details, ...row, source_table: entity_type, source_id: entity_id };
    },
  },
};

/** Table names chosen at run time, which the generated types can't follow. */
const ownTable = (table: string) => (client(table) as unknown as RawClient).from(table);

/** Everything on one list, oldest first. */
export async function readList(list: string): Promise<RecordItem[]> {
  const own = OWN_TABLE[list];
  if (!own) return readGenericRecords(list);
  const rows = await everyRow<RecordItem>(own.table, (from, to) =>
    ownTable(own.table).select("*").eq("home_id", tenantHomeId())
      .order("created_at", { ascending: true }).order("id", { ascending: true })
      .range(from, to));
  return own.fromRow ? rows.map(own.fromRow) : rows;
}

export interface ListChanges {
  list: string;
  added: RecordItem[];
  changed: RecordItem[];
  removedIds: string[];
}

const text = (value: unknown) => (typeof value === "string" && value ? value : null);

const genericColumns = (item: RecordItem) => ({
  data: JSON.parse(JSON.stringify(item)) as JsonRecord,
  child_id: text(item.child_id) ?? text(item.childId),
  staff_id: text(item.staff_id),
});

async function changeItem(list: string, item: RecordItem): Promise<void> {
  const own = OWN_TABLE[list];
  const table = own?.table ?? "generic_records";
  let result: { data: unknown[] | null; error: DbError | null };
  if (own) {
    const { id, home_id: _home, created_at: _at, ...columns } = own.toRow ? own.toRow(item) : item;
    result = await ownTable(table).update(columns).eq("home_id", tenantHomeId()).eq("id", id).select("id");
  } else {
    result = await client(table).from("generic_records")
      .update({ ...genericColumns(item), updated_by: text(item.updated_by), updated_at: new Date().toISOString() })
      .eq("home_id", tenantHomeId()).eq("record_type", list).eq("id", item.id).select("id");
  }
  if (result.error) throw new RecordingError(table, result.error);
  if (!result.data?.length) throw new RecordingError(table, "Somebody has removed this since you opened it. Please refresh the page.");
}

async function removeItems(list: string, ids: string[]): Promise<void> {
  const own = OWN_TABLE[list];
  const table = own?.table ?? "generic_records";
  const { error } = own
    ? await ownTable(table).delete().eq("home_id", tenantHomeId()).in("id", ids)
    : await client(table).from("generic_records").delete().eq("home_id", tenantHomeId()).eq("record_type", list).in("id", ids);
  if (error) throw new RecordingError(table, error);
}

/** New records go last, and all together: if anything is refused, "not saved" is
 *  true of every one of them, and trying again can't store one twice. */
export async function changeLists(changes: ListChanges[]): Promise<void> {
  for (const { list, changed, removedIds } of changes) {
    for (const item of changed) await changeItem(list, item);
    if (removedIds.length > 0) await removeItems(list, removedIds);
  }

  for (const { list, added } of changes) {
    const own = OWN_TABLE[list];
    if (!own || added.length === 0) continue;
    const rows = added.map((item) => ({ ...(own.toRow ? own.toRow(item) : item), home_id: tenantHomeId() }));
    const { error } = await ownTable(own.table).insert(rows);
    if (error) throw new RecordingError(own.table, error);
  }

  const rows: Insert<"generic_records">[] = changes.filter(({ list }) => !OWN_TABLE[list]).flatMap(({ list, added }) => added.map((item) => ({
    id: item.id, home_id: tenantHomeId(), record_type: list, ...genericColumns(item),
    created_by: text(item.created_by) ?? text(item.createdBy), updated_by: null,
  })));
  if (rows.length === 0) return;
  const table = "generic_records";
  const { error } = await client(table).from(table).insert(rows);
  if (error) throw new RecordingError(table, error);
}
