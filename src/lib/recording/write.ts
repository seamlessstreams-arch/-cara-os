// ══════════════════════════════════════════════════════════════════════════════
// CARA — SAVE A RECORD (server only)
//
// A live home saves to its database, where a refusal is an error. The demo has
// no database, so the same record goes into its in-memory store. The forms and
// everything they set off save through here, so the two cannot drift apart: the
// demo used to accept records that a real home's database refused.
// ══════════════════════════════════════════════════════════════════════════════

import { db } from "@/lib/db/store";
import {
  alertOnce, saveChronologyEntry, saveDailyLogEntry, saveDose, saveExpense, saveIncident, saveIncidentTaskLinks, saveMaintenanceItem,
  saveMissingEpisode, saveTask, type AlertInput, type ChronologyInput, type DailyLogInput, type DoseInput, type ExpenseInput, type IncidentInput,
  type MaintenanceInput, type MissingEpisodeInput, type TaskInput,
} from "@/lib/supabase/recording";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { todayStr } from "@/lib/utils";
import type { DailyLogEntry, Expense, Incident, MedicationAdministration, Task } from "@/types";
import type { ChronologyEntry, MaintenanceItem, MissingEpisode } from "@/types/extended";

/** The app's own types name the same columns as the tables, except that a row
 *  may hold null where the type says the value is always there (see dal.ts). */
const asApp = <T>(row: unknown): T => row as T;

export async function writeIncident(input: IncidentInput): Promise<Incident> {
  if (isSupabaseEnabled()) return asApp<Incident>((await saveIncident(input)).row);
  const year = todayStr().slice(0, 4);
  return db.incidents.create({
    reference: `${input.referencePrefix ?? "INC"}-${year}-${String(db.incidents.findAll().length + 1).padStart(4, "0")}`,
    type: input.type, severity: input.severity, child_id: input.childId ?? "", date: input.date, time: input.time ?? "",
    location: input.location, description: input.description, immediate_action: input.immediateAction,
    child_account: input.childAccount ?? null, reported_by: input.reportedBy ?? "", witnesses: input.witnesses ?? [],
    body_map_required: input.bodyMapRequired, body_map_completed: false, body_map_url: null,
    notifications: input.notifications ?? [], requires_oversight: input.requiresOversight, oversight_note: null,
    oversight_by: null, oversight_at: null, status: "open", outcome: null, lessons_learned: null, linked_task_ids: [],
    linked_document_ids: [], home_id: tenantHomeId(), created_by: input.reportedBy ?? "", updated_by: input.reportedBy ?? "",
  });
}

export async function writeIncidentTaskLinks(incidentId: string, taskIds: string[]): Promise<void> {
  if (isSupabaseEnabled()) return saveIncidentTaskLinks(incidentId, taskIds);
  db.incidents.update(incidentId, { linked_task_ids: taskIds });
}

export async function writeMissingEpisode(input: MissingEpisodeInput): Promise<MissingEpisode> {
  if (isSupabaseEnabled()) return asApp<MissingEpisode>((await saveMissingEpisode(input)).row);
  return db.missingEpisodes.create({
    child_id: input.childId ?? "", date_missing: input.date, time_missing: input.time ?? "", date_returned: null,
    time_returned: null, duration_hours: null, risk_level: input.riskLevel,
    location_last_seen: input.locationLastSeen?.trim() || "Not recorded", return_location: null,
    reported_to_police: input.reportedToPolice, police_reference: input.policeReference?.trim() || null,
    reported_to_la: input.reportedToLa ?? false, la_notified_at: null, return_interview_completed: false,
    return_interview_by: null, return_interview_date: null, return_interview_notes: null,
    contextual_safeguarding_risk: null, linked_incident_id: input.linkedIncidentId ?? null, pattern_notes: input.notes,
    status: "active", home_id: tenantHomeId(), created_by: input.createdBy ?? undefined,
  });
}

export async function writeDailyLog(input: DailyLogInput): Promise<DailyLogEntry> {
  if (isSupabaseEnabled()) return asApp<DailyLogEntry>((await saveDailyLogEntry(input)).row);
  return db.dailyLog.create({
    child_id: input.childId ?? "", date: input.date, time: input.time ?? "", entry_type: input.entryType,
    content: input.content, mood_score: input.moodScore, staff_id: input.staffId ?? "",
    linked_incident_id: input.linkedIncidentId ?? null, is_significant: input.isSignificant, home_id: tenantHomeId(),
    created_by: input.staffId ?? undefined,
  });
}

export async function writeTask(input: TaskInput): Promise<Task> {
  if (isSupabaseEnabled()) return asApp<Task>((await saveTask(input)).row);
  return db.tasks.create({
    title: input.title, description: input.description, category: input.category, priority: input.priority,
    status: "not_started", assigned_to: input.assignedTo ?? null, assigned_role: input.assignedRole ?? null,
    due_date: input.dueDate, start_date: null, completed_at: null, completed_by: null, estimated_minutes: null,
    actual_minutes: null, recurring: false, recurring_schedule: null, requires_sign_off: input.requiresSignOff ?? false,
    signed_off_by: null, signed_off_at: null, evidence_note: null, evidence_files: [],
    escalated: input.escalation !== undefined, escalated_to: input.escalation?.to ?? null,
    escalated_at: input.escalation ? new Date().toISOString() : null, escalation_reason: input.escalation?.reason ?? null,
    linked_child_id: input.linkedChildId ?? null, linked_incident_id: input.linkedIncidentId ?? null,
    linked_document_id: input.linkedDocumentId ?? null, parent_task_id: null, home_id: tenantHomeId(), tags: input.tags ?? [],
    created_by: input.createdBy ?? undefined,
  });
}

export async function writeMaintenanceItem(input: MaintenanceInput): Promise<MaintenanceItem> {
  if (isSupabaseEnabled()) return asApp<MaintenanceItem>((await saveMaintenanceItem(input)).row);
  return db.maintenance.create({
    title: input.title, category: input.category ?? "general", priority: input.priority, status: "open", due_date: input.dueDate,
    assigned_to: input.assignedTo ?? null, notes: input.notes, recurring: input.recurring ?? false, home_id: tenantHomeId(),
    created_by: input.reportedBy, updated_by: input.reportedBy,
  });
}

export async function writeExpense(input: ExpenseInput): Promise<Expense> {
  if (isSupabaseEnabled()) return asApp<Expense>(await saveExpense(input));
  return db.expenses.create({
    ...input, status: "submitted", receipt_url: null, approved_by: null, approved_at: null, linked_child_id: null,
    home_id: tenantHomeId(), created_by: input.submitted_by, updated_by: input.submitted_by,
  });
}

/** Null when that scheduled dose has already been recorded (see saveDose). */
export async function writeDose(input: DoseInput): Promise<MedicationAdministration | null> {
  if (isSupabaseEnabled()) return asApp<MedicationAdministration | null>(await saveDose(input));
  const outcome = {
    status: input.status, actual_time: input.taken ? input.when : null, administered_by: input.administeredBy,
    witnessed_by: input.witnessedBy, dose_given: input.doseGiven, reason_not_given: input.reasonNotGiven,
    notes: input.notes, prn_reason: input.prnReason, prn_effectiveness: input.prnEffectiveness,
  };
  if (input.scheduledDoseId) {
    const due = db.medicationAdministrations.findScheduled().some((dose) => dose.id === input.scheduledDoseId);
    return due ? db.medicationAdministrations.administer(input.scheduledDoseId, outcome) : null;
  }
  return db.medicationAdministrations.create({
    ...outcome, medication_id: input.medicationId, child_id: input.childId, scheduled_time: input.when,
    home_id: tenantHomeId(), created_by: input.recordedBy, updated_by: input.recordedBy,
  });
}

export async function writeChronology(input: ChronologyInput): Promise<ChronologyEntry> {
  if (isSupabaseEnabled()) return asApp<ChronologyEntry>((await saveChronologyEntry(input)).row);
  return db.chronology.create({
    child_id: input.childId ?? "", date: input.date, time: input.time, category: input.category, title: input.title,
    description: input.description, significance: input.significance, recorded_by: input.recordedBy,
    linked_incident_id: input.linkedIncidentId ?? null, home_id: tenantHomeId(),
    ...(input.importedFrom ? { imported: true, source_label: input.importedFrom } : {}),
  });
}

/** An in-app alert about a record. On a live home it is sent once per record, so
 *  trying again does not alert the same person twice. */
export async function writeAlert(input: AlertInput & { entityType: string; entityId: string }): Promise<void> {
  if (isSupabaseEnabled()) return alertOnce(input);
  db.notifications.create({
    home_id: tenantHomeId(), recipient_id: input.recipientId, title: input.title, body: input.body, type: input.type,
    priority: input.priority, read: false, read_at: null, action_url: input.actionUrl,
    entity_type: input.entityType, entity_id: input.entityId,
  });
}
