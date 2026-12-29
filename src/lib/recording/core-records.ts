// ══════════════════════════════════════════════════════════════════════════════
// CARA — THE EVERYDAY RECORDS (server only)
//
// Incidents, daily log entries, missing episodes, tasks, repairs, expense claims
// and notifiable events, as the forms send them. Each is checked, completed with what a form does
// not ask (its reference, who is signed in), stored, and then followed up.
//
// Only named fields are read. These used to be stored exactly as they arrived,
// so one field the table did not have, or a date the form never asked for, was
// enough for a live home's database to refuse the whole record.
// ══════════════════════════════════════════════════════════════════════════════

import {
  EXPENSE_CATEGORIES, INCIDENT_SEVERITIES, INCIDENT_TYPES, TASK_CATEGORIES, TASK_PRIORITIES, type SystemRole, type TaskCategory,
} from "@/lib/constants";
import { responsibleIndividualId } from "@/lib/db/home-roles";
import { processIncidentCreated, processMissingEpisodeCreated, type LinkedUpdates } from "@/lib/db/linked-updates";
import {
  readChild, readChoice, readDueDate, readMood, readPastDate, readStaff, readTime, requireChild, requireText, textOf,
} from "@/lib/recording/read-input";
import { recordNotifiableEvent } from "@/lib/recording/notifiable-event";
import { InputError } from "@/lib/http/input-error";
import { writeDailyLog, writeExpense, writeIncident, writeMaintenanceItem, writeMissingEpisode, writeTask } from "@/lib/recording/write";
import type { TaskInput } from "@/lib/supabase/recording";
import { daysFromNow } from "@/lib/utils";
import type { DailyLogEntry, Expense, Incident, IncidentNotification, Task } from "@/types";
import type { MaintenanceItem, MissingEpisode } from "@/types/extended";

type Body = Record<string, unknown>;

export interface RecordOutcome<R> {
  data: R;
  /** What was stored besides the record itself. */
  linked_updates: string[];
  /** What could not be, and why. The record itself IS stored. */
  not_updated: string[];
}

export interface CoreRecord {
  /** Opens the sentence when it could not be stored ("This incident has not…"). */
  what: string;
  /** What the audit trail calls it. */
  entity: "incident" | "daily_log" | "missing_episode" | "task" | "maintenance_item" | "expense" | "notifiable_event";
  save: (body: Body, author: string) => Promise<RecordOutcome<{ id: string; reference?: string; severity?: string }>>;
}

/** By the address each form posts to. */
export const CORE_RECORDS: { [slug: string]: CoreRecord | undefined } = {
  "incidents": { what: "This incident", entity: "incident", save: recordIncident },
  "daily-log": { what: "This daily log entry", entity: "daily_log", save: recordDailyLog },
  "missing-episodes": { what: "This missing from care record", entity: "missing_episode", save: recordMissingEpisode },
  "tasks": { what: "This task", entity: "task", save: recordTask },
  "maintenance": { what: "This maintenance issue", entity: "maintenance_item", save: recordMaintenance },
  "expenses": { what: "This expense claim", entity: "expense", save: recordExpense },
  "notifiable-events": { what: "This notifiable event", entity: "notifiable_event", save: recordNotifiableEvent },
};

// ── Incidents ─────────────────────────────────────────────────────────────────

const REFERENCE_PREFIX: Partial<Record<Incident["type"], "SG" | "CMP">> = { safeguarding_concern: "SG", complaint: "CMP" };

export async function recordIncident(body: Body, author: string): Promise<RecordOutcome<Incident>> {
  const type = readChoice(body.type, INCIDENT_TYPES, "type of incident");
  const severity = readChoice(body.severity, INCIDENT_SEVERITIES, "severity");
  const incident = await writeIncident({
    childId: await requireChild(body.child_id),
    reportedBy: author,
    type,
    severity,
    date: readPastDate(body.date),
    time: readTime(body.time),
    location: textOf(body.location) || null,
    description: requireText(body.description, "A description of what happened"),
    immediateAction: requireText(body.immediate_action, "The immediate action taken"),
    childAccount: textOf(body.child_account) || null,
    witnesses: Array.isArray(body.witnesses) ? body.witnesses.filter((w) => typeof w === "string") : [],
    notifications: readNotifications(body.notifications),
    bodyMapRequired: body.body_map_required === true,
    // A high or critical incident goes to a manager whatever the form says.
    requiresOversight: severity === "high" || severity === "critical" || body.requires_oversight === true,
    referencePrefix: REFERENCE_PREFIX[type] ?? "INC",
  });
  return followedUp(incident, await processIncidentCreated(incident, author));
}

function readNotifications(value: unknown): IncidentNotification[] {
  if (!Array.isArray(value)) return [];
  return value.map((n: Body) => ({
    role: textOf(n?.role),
    name: textOf(n?.name),
    method: textOf(n?.method),
    notified_at: textOf(n?.notified_at),
    acknowledged: n?.acknowledged === true,
  })).filter((n) => n.role !== "");
}

// ── Daily log ─────────────────────────────────────────────────────────────────

const DAILY_LOG_TYPES: DailyLogEntry["entry_type"][] = [
  "general", "behaviour", "health", "education", "contact", "activity", "mood", "sleep", "food",
];

export async function recordDailyLog(body: Body, author: string): Promise<RecordOutcome<DailyLogEntry>> {
  const entry = await writeDailyLog({
    childId: await requireChild(body.child_id),
    staffId: author,
    date: readPastDate(body.date),
    time: readTime(body.time),
    entryType: readChoice(body.entry_type, DAILY_LOG_TYPES, "type of entry", "general"),
    content: requireText(body.content, "Something in the notes"),
    moodScore: readMood(body.mood_score),
    isSignificant: body.is_significant === true,
    autoGenerated: false,
  });
  return { data: entry, linked_updates: [], not_updated: [] };
}

// ── Missing episodes ──────────────────────────────────────────────────────────

const MISSING_RISK_LEVELS: MissingEpisode["risk_level"][] = ["low", "medium", "high", "critical", "not_assessed"];

export async function recordMissingEpisode(body: Body, author: string): Promise<RecordOutcome<MissingEpisode>> {
  const episode = await writeMissingEpisode({
    childId: await requireChild(body.child_id),
    createdBy: author,
    date: readPastDate(body.date_missing),
    time: readTime(body.time_missing),
    riskLevel: readChoice(body.risk_level, MISSING_RISK_LEVELS, "risk level", "not_assessed"),
    locationLastSeen: textOf(body.location_last_seen) || null,
    reportedToPolice: body.reported_to_police === true,
    policeReference: textOf(body.police_reference) || null,
    reportedToLa: body.reported_to_la === true,
    notes: textOf(body.pattern_notes) || null,
  });
  return followedUp(episode, await processMissingEpisodeCreated(episode, author));
}

function followedUp<R>(data: R, outcome: LinkedUpdates): RecordOutcome<R> {
  return { data, linked_updates: outcome.updated, not_updated: outcome.failed };
}

// ── Tasks ─────────────────────────────────────────────────────────────────────

/** The roles a task can be given to. The app has others (therapist, auditor)
 *  that the tasks table does not know. */
const TASK_ROLES: SystemRole[] = [
  "registered_manager", "responsible_individual", "deputy_manager", "team_leader",
  "residential_care_worker", "bank_staff", "admin", "super_admin",
];

export async function recordTask(body: Body, author: string): Promise<RecordOutcome<Task>> {
  const assignedTo = await readStaff(body.assigned_to);
  const { escalation, roleEscalatedTo, notUpdated } = await readEscalation(body);

  // Cara's suggestions name a role in words, not always one a task can hold.
  const suggestedRole = textOf(body.assigned_role);
  const assignedRole = TASK_ROLES.find((role) => role === suggestedRole.toLowerCase().replace(/[\s-]+/g, "_"));
  const description = [textOf(body.description), suggestedRole && !assignedRole ? `Suggested for: ${suggestedRole}.` : ""];

  const task = await writeTask({
    title: requireText(body.title, "A title"),
    description: description.filter(Boolean).join("\n\n"),
    category: TASK_CATEGORIES.find((c): c is TaskCategory => c === body.category) ?? "admin",
    priority: readChoice(body.priority, TASK_PRIORITIES, "priority", "medium"),
    dueDate: readDueDate(body.due_date),
    assignedTo,
    assignedRole: assignedRole ?? (assignedTo ? null : roleEscalatedTo),
    linkedChildId: await readChild(body.linked_child_id),
    linkedIncidentId: textOf(body.linked_incident_id) || null,
    requiresSignOff: body.requires_sign_off === true,
    escalation,
    tags: Array.isArray(body.tags) ? body.tags.filter((t) => typeof t === "string") : [],
    createdBy: author,
    autoGenerated: body.auto_generated === true,
  });
  return { data: task, linked_updates: [], not_updated: notUpdated };
}

/** A task is escalated to a person, or to whoever holds a post. */
async function readEscalation(body: Body): Promise<{
  escalation: TaskInput["escalation"]; roleEscalatedTo: SystemRole | null; notUpdated: string[];
}> {
  if (body.escalated !== true) return { escalation: undefined, roleEscalatedTo: null, notUpdated: [] };
  const reason = requireText(body.escalation_reason, "The reason for escalating this");
  if (body.escalated_to !== "responsible_individual") {
    return { escalation: { to: await readStaff(body.escalated_to), reason }, roleEscalatedTo: null, notUpdated: [] };
  }
  const to = await responsibleIndividualId();
  return {
    escalation: { to, reason },
    roleEscalatedTo: "responsible_individual",
    notUpdated: to ? [] : ["Escalation: Cara has no active Responsible Individual on its staff list, so please tell them directly."],
  };
}

// ── Maintenance ───────────────────────────────────────────────────────────────

const MAINTENANCE_PRIORITIES: MaintenanceItem["priority"][] = ["urgent", "high", "medium", "low"];

export async function recordMaintenance(body: Body, author: string): Promise<RecordOutcome<MaintenanceItem>> {
  const item = await writeMaintenanceItem({
    title: requireText(body.title, "A title"),
    category: textOf(body.category) || "general",
    priority: readChoice(body.priority, MAINTENANCE_PRIORITIES, "priority", "medium"),
    dueDate: readDueDate(body.due_date) ?? daysFromNow(7),
    assignedTo: textOf(body.assigned_to) || null,
    notes: textOf(body.notes),
    recurring: body.recurring === true,
    reportedBy: author,
  });
  return { data: item, linked_updates: [], not_updated: [] };
}

// ── Expenses ──────────────────────────────────────────────────────────────────

export async function recordExpense(body: Body, author: string): Promise<RecordOutcome<Expense>> {
  const amount = Math.round(Number(body.amount) * 100) / 100;
  if (!(amount > 0)) throw new InputError("Please enter how much it cost.");
  const claim = await writeExpense({
    submitted_by: author,
    category: readChoice(body.category, EXPENSE_CATEGORIES, "category"),
    description: requireText(body.description, "A description"),
    amount,
    date: readPastDate(requireText(body.date, "The date")),
    payment_method: textOf(body.payment_method) || null,
  });
  return { data: claim, linked_updates: [], not_updated: [] };
}
