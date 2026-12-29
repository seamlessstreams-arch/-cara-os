/**
 * Supabase query helpers
 *
 * Each function accepts a Supabase client and returns data in the same
 * shape as the in-memory store, so API routes can swap between them
 * with minimal changes.
 *
 * All queries are scoped to home_id (passed explicitly — service role bypasses RLS).
 */


import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "./types";
import { everyRow } from "./recording";
import { todayStr, daysFromNow } from "@/lib/utils";
import { WORKING_STATUSES } from "@/lib/staffing/works-here";

// The Database type now satisfies the SDK's GenericSchema (Relationships[]
// per table), so the facade runs fully typed — selects and inserts are
// compiler-checked against the live schema.
type SB = SupabaseClient<Database>;
type Tbl = Database["public"]["Tables"];
type Ins<T extends keyof Tbl> = Tbl[T]["Insert"];
type Upd<T extends keyof Tbl> = Tbl[T]["Update"];

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function unwrap<T>(result: { data: T | null; error: unknown }): T {
  if (result.error) throw result.error;
  return result.data as T;
}

// ─────────────────────────────────────────────────────────────────────────────
// STAFF
// ─────────────────────────────────────────────────────────────────────────────

export async function getStaff(sb: SB, homeId: string, filters?: {
  role?: string;
  employment_type?: string;
  status?: string;
}) {
  let query = sb
    .from("staff_members")
    .select("*")
    .eq("home_id", homeId);

  // Status "all" also brings back people who are suspended or have left.
  if (!filters?.status || filters.status === "active") {
    query = query.eq("is_active", true).in("employment_status", WORKING_STATUSES);
  } else if (filters.status === "inactive") {
    query = query.eq("is_active", false);
  }
  if (filters?.role) query = query.eq("role", filters.role);
  if (filters?.employment_type) query = query.eq("employment_type", filters.employment_type);

  return unwrap(await query.order("last_name"));
}

export async function getStaffById(sb: SB, id: string) {
  return unwrap(await sb.from("staff_members").select("*").eq("id", id).maybeSingle());
}

/**
 * The pre-employment fields a manager may record against a staff member.
 *
 * An allowlist, and the fourth of this shape in the codebase (reg44 responses
 * #936, competence columns #939, reg45 sections #940). Staff rows carry salary,
 * role and employment status; a screen that records a barred-list check has no
 * business reaching any of that, so it cannot.
 */
const SAFER_RECRUITMENT_COLUMNS = [
  "dbs_number",
  "dbs_issue_date",
  "dbs_update_service",
  "right_to_work_checked_date",
  "right_to_work_checked_by",
  "barred_list_checked_date",
  "barred_list_checked_by",
  "prohibition_checked_date",
  "prohibition_checked_by",
] as const;

/** Only the supplied fields, and only ones on the allowlist. */
export function saferRecruitmentColumns(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const column of SAFER_RECRUITMENT_COLUMNS) {
    if (!Object.prototype.hasOwnProperty.call(input, column)) continue;
    const value = input[column];
    if (value === undefined) continue;
    // An explicit null CLEARS a check — recording one in error must be
    // correctable, and clearing is different from never having recorded.
    out[column] = value;
  }
  return out;
}

export async function updateStaffSaferRecruitment(
  sb: SB,
  id: string,
  input: Record<string, unknown>,
) {
  // saferRecruitmentColumns allowlists real staff_members columns.
  const updates = saferRecruitmentColumns(input) as Upd<"staff_members">;
  if (Object.keys(updates).length === 0) return null;
  return unwrap(
    await sb.from("staff_members").update(updates).eq("id", id).select().single(),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// HOME (the one home this deployment serves — selected by SUPABASE_HOME_ID)
// ─────────────────────────────────────────────────────────────────────────────

/** The deployment's own home row, or null if the id matches nothing. */
export async function getHome(sb: SB, homeId: string) {
  return unwrap(await sb.from("homes").select("*").eq("id", homeId).maybeSingle());
}

// ─────────────────────────────────────────────────────────────────────────────
// YOUNG PEOPLE
// ─────────────────────────────────────────────────────────────────────────────

export async function getYoungPeople(sb: SB, homeId: string, status?: string) {
  let query = sb.from("young_people").select("*").eq("home_id", homeId);
  if (status && status !== "all") {
    const statusMap: Record<string, string> = { current: "current", former: "ended" };
    query = query.eq("status", statusMap[status] ?? status);
  }
  return unwrap(await query.order("first_name"));
}

export async function getYoungPersonById(sb: SB, id: string) {
  return unwrap(await sb.from("young_people").select("*").eq("id", id).maybeSingle());
}

// ─────────────────────────────────────────────────────────────────────────────
// TASKS
// ─────────────────────────────────────────────────────────────────────────────

export async function getTasks(sb: SB, homeId: string, filters?: {
  assigned_to?: string;
  status?: string;
  priority?: string;
  category?: string;
  overdue?: boolean;
}) {
  let query = sb.from("tasks").select("*").eq("home_id", homeId);

  if (filters?.assigned_to) query = query.eq("assigned_to", filters.assigned_to);
  if (filters?.status)      query = query.eq("status", filters.status);
  if (filters?.priority)    query = query.eq("priority", filters.priority);
  if (filters?.category)    query = query.eq("category", filters.category);
  if (filters?.overdue)     query = query.lt("due_date", todayStr()).not("status", "in", '("completed","cancelled")');

  return unwrap(await query.order("due_date", { nullsFirst: false }));
}

export async function getTaskById(sb: SB, id: string) {
  return unwrap(await sb.from("tasks").select("*").eq("id", id).maybeSingle());
}

/**
 * Active = anything not yet finished. Matches `store.tasks.findActive`
 * (excludes "completed" and "cancelled" — includes "not_started",
 * "in_progress", and any other in-flight status).
 */
export async function getActiveTasks(sb: SB, homeId: string) {
  return unwrap(
    await sb.from("tasks").select("*").eq("home_id", homeId)
      .not("status", "in", '("completed","cancelled")')
      .order("due_date", { nullsFirst: false })
  );
}

export async function createTask(sb: SB, data: Database["public"]["Tables"]["tasks"]["Insert"]) {
  return unwrap(await sb.from("tasks").insert(data).select().single());
}

export async function updateTask(sb: SB, id: string, data: Database["public"]["Tables"]["tasks"]["Update"]) {
  return unwrap(await sb.from("tasks").update(data).eq("id", id).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// INCIDENTS
// ─────────────────────────────────────────────────────────────────────────────

export async function getIncidents(sb: SB, homeId: string, filters?: {
  status?: string;
  child_id?: string;
  needs_oversight?: boolean;
}) {
  let query = sb.from("incidents").select("*").eq("home_id", homeId);
  if (filters?.status)           query = query.eq("status", filters.status);
  if (filters?.child_id)         query = query.eq("child_id", filters.child_id);
  if (filters?.needs_oversight)  query = query.eq("requires_oversight", true).is("oversight_by", null);
  return unwrap(await query.order("date", { ascending: false }));
}

export async function getIncidentById(sb: SB, id: string) {
  return unwrap(await sb.from("incidents").select("*").eq("id", id).maybeSingle());
}

export async function createIncident(sb: SB, data: Database["public"]["Tables"]["incidents"]["Insert"]) {
  return unwrap(await sb.from("incidents").insert(data).select().single());
}

export async function updateIncident(sb: SB, id: string, data: Database["public"]["Tables"]["incidents"]["Update"]) {
  return unwrap(await sb.from("incidents").update(data).eq("id", id).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// SHIFTS
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// LEAVE
// ─────────────────────────────────────────────────────────────────────────────

export async function getLeaveRequests(sb: SB, homeId: string, filters?: {
  staff_id?: string;
  status?: string;
  leave_type?: string;
}) {
  let query = sb.from("leave_requests").select("*").eq("home_id", homeId);
  if (filters?.staff_id)   query = query.eq("staff_id", filters.staff_id);
  if (filters?.status)     query = query.eq("status", filters.status);
  if (filters?.leave_type) query = query.eq("leave_type", filters.leave_type);
  return unwrap(await query.order("start_date", { ascending: false }));
}

export async function getLeaveOnDate(sb: SB, homeId: string, date: string) {
  return unwrap(
    await sb.from("leave_requests")
      .select("*")
      .eq("home_id", homeId)
      .eq("status", "approved")
      .lte("start_date", date)
      .gte("end_date", date)
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TRAINING
// ─────────────────────────────────────────────────────────────────────────────

export async function getTrainingRecords(sb: SB, homeId: string, filters?: {
  staff_id?: string;
  status?: string;
  category?: string;
}) {
  let query = sb.from("training_records").select("*").eq("home_id", homeId);
  if (filters?.staff_id) query = query.eq("staff_id", filters.staff_id);
  if (filters?.status)   query = query.eq("status", filters.status);
  if (filters?.category) query = query.eq("category", filters.category);
  return unwrap(await query.order("expiry_date", { nullsFirst: false }));
}

// ─────────────────────────────────────────────────────────────────────────────
// MEDICATIONS
// ─────────────────────────────────────────────────────────────────────────────

export async function getMedications(sb: SB, homeId: string, childId?: string) {
  let query = sb.from("medications").select("*").eq("home_id", homeId);
  if (childId) query = query.eq("child_id", childId);
  return unwrap(await query.order("name"));
}

export async function getMedicationAdministrations(sb: SB, homeId: string, filters?: {
  child_id?: string;
  medication_id?: string;
  since?: string;
}) {
  let query = sb.from("medication_administrations").select("*").eq("home_id", homeId);
  if (filters?.child_id)      query = query.eq("child_id", filters.child_id);
  if (filters?.medication_id) query = query.eq("medication_id", filters.medication_id);
  if (filters?.since)         query = query.gte("scheduled_time", filters.since);
  return unwrap(await query.order("scheduled_time", { ascending: false }));
}

// ─────────────────────────────────────────────────────────────────────────────
// DAILY LOG
// ─────────────────────────────────────────────────────────────────────────────

export async function getDailyLog(sb: SB, homeId: string, filters?: {
  child_id?: string;
  date?: string;
  entry_type?: string;
  days?: number;
}) {
  let query = sb.from("daily_log_entries").select("*").eq("home_id", homeId);
  if (filters?.child_id)   query = query.eq("child_id", filters.child_id);
  if (filters?.date)       query = query.eq("date", filters.date);
  if (filters?.entry_type) query = query.eq("entry_type", filters.entry_type);
  if (filters?.days) {
    const since = daysFromNow(-(filters.days));
    query = query.gte("date", since);
  }
  return unwrap(await query.order("date", { ascending: false }).order("time", { ascending: false, nullsFirst: false }));
}

export async function createDailyLogEntry(
  sb: SB,
  data: Database["public"]["Tables"]["daily_log_entries"]["Insert"]
) {
  return unwrap(await sb.from("daily_log_entries").insert(data).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// SUPERVISIONS
// ─────────────────────────────────────────────────────────────────────────────

export async function getSupervisions(sb: SB, homeId: string, filters?: {
  staff_id?: string;
  supervisor_id?: string;
  status?: string;
  overdue?: boolean;
}) {
  let query = sb.from("supervisions").select("*").eq("home_id", homeId);
  if (filters?.staff_id)     query = query.eq("staff_id", filters.staff_id);
  if (filters?.supervisor_id) query = query.eq("supervisor_id", filters.supervisor_id);
  if (filters?.status)       query = query.eq("status", filters.status);
  if (filters?.overdue)      query = query.lt("scheduled_date", todayStr()).eq("status", "scheduled");
  return unwrap(await query.order("scheduled_date", { ascending: false }));
}

export async function getSupervisionById(sb: SB, id: string) {
  return unwrap(await sb.from("supervisions").select("*").eq("id", id).maybeSingle());
}

// The table has no updated_by, and the screens send one, so every save used to be
// refused. Who changed what is in the audit log.
const SUPERVISION_COLS = [
  "staff_id", "supervisor_id", "type", "scheduled_date", "actual_date", "duration_minutes", "status",
  "discussion_points", "actions_agreed", "wellbeing_score", "staff_signature", "supervisor_signature",
  "next_date", "linked_document_id", "cara_assist_used",
] as const;

export async function createSupervision(sb: SB, data: Record<string, unknown>) {
  const row = pickColumns<Ins<"supervisions">>(data, ["home_id", "created_by", ...SUPERVISION_COLS]);
  return unwrap(await sb.from("supervisions").insert(row).select().single());
}

export async function updateSupervision(sb: SB, id: string, data: Record<string, unknown>) {
  const changes = { ...pickColumns<Upd<"supervisions">>(data, SUPERVISION_COLS), updated_at: new Date().toISOString() };
  return unwrap(await sb.from("supervisions").update(changes).eq("id", id).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// DOCUMENTS
// ─────────────────────────────────────────────────────────────────────────────

export async function getDocuments(sb: SB, homeId: string, filters?: {
  category?: string;
  requires_read_sign?: boolean;
}) {
  let query = sb.from("documents").select("*").eq("home_id", homeId);
  if (filters?.category)           query = query.eq("category", filters.category);
  if (filters?.requires_read_sign) query = query.eq("requires_read_sign", true);
  return unwrap(await query.order("title"));
}

export async function createDocument(
  sb: SB,
  data: { home_id: string } & Partial<Ins<"documents">>,
) {
  // Facade contract: callers supply what they have; no-file sentinels ("" / 0),
  // visible placeholders and DB-defaulted fields fill the rest of the strict
  // Insert — before this, a payload missing a NOT NULL column failed the whole
  // insert silently behind an `as never` cast.
  const row: Ins<"documents"> = {
    title: "Untitled document", category: "general",
    description: null, file_url: "", file_name: "", file_size: 0, mime_type: null,
    version: 1, previous_version_id: null, requires_read_sign: false,
    linked_child_id: null, linked_staff_id: null, linked_incident_id: null,
    expiry_date: null, tags: [], created_by: null,
    ...data,
  };
  return unwrap(await sb.from("documents").insert(row).select().single());
}

export async function getDocumentReadReceipts(sb: SB, documentIds: string[]) {
  if (!documentIds.length) return [];
  return unwrap(
    await sb.from("document_read_receipts").select("*").in("document_id", documentIds)
  );
}

/** One signature per person per document, and the first one stands: signing again
 *  must not move the date somebody signed. */
export async function signDocument(sb: SB, documentId: string, staffId: string) {
  const now = new Date().toISOString();
  const receipts = () => sb.from("document_read_receipts");
  unwrap(
    await receipts().upsert(
      { document_id: documentId, staff_id: staffId, read_at: now, signed_at: now },
      { onConflict: "document_id,staff_id", ignoreDuplicates: true },
    ),
  );
  const signature = () => receipts().select("*").eq("document_id", documentId).eq("staff_id", staffId).single();
  const { data: receipt, error } = await signature();
  if (error) throw error;
  if (receipt.signed_at) return receipt;
  unwrap(await receipts().update({ signed_at: now }).eq("id", receipt.id));
  return unwrap(await signature());
}

// ─────────────────────────────────────────────────────────────────────────────
// EXPENSES
// ─────────────────────────────────────────────────────────────────────────────

export async function getExpenses(sb: SB, homeId: string, filters?: {
  status?: string;
  submitted_by?: string;
}) {
  let query = sb.from("expenses").select("*").eq("home_id", homeId);
  if (filters?.status)       query = query.eq("status", filters.status);
  if (filters?.submitted_by) query = query.eq("submitted_by", filters.submitted_by);
  return unwrap(await query.order("date", { ascending: false }));
}

export async function createExpense(sb: SB, data: Database["public"]["Tables"]["expenses"]["Insert"]) {
  return unwrap(await sb.from("expenses").insert(data).select().single());
}

export async function updateExpense(sb: SB, id: string, data: Database["public"]["Tables"]["expenses"]["Update"]) {
  return unwrap(await sb.from("expenses").update(data).eq("id", id).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// CARE FORMS
// ─────────────────────────────────────────────────────────────────────────────

export async function getCareForms(sb: SB, homeId: string, filters?: {
  status?: string;
  form_type?: string;
  linked_child_id?: string;
  priority?: string;
  pending_review?: boolean;
}) {
  let query = sb.from("care_forms").select("*").eq("home_id", homeId);
  if (filters?.status)          query = query.eq("status", filters.status);
  if (filters?.form_type)       query = query.eq("form_type", filters.form_type);
  if (filters?.linked_child_id) query = query.eq("linked_child_id", filters.linked_child_id);
  if (filters?.priority)        query = query.eq("priority", filters.priority);
  if (filters?.pending_review)  query = query.eq("status", "submitted");
  return unwrap(await query.order("created_at", { ascending: false }));
}

export async function getCareFormById(sb: SB, id: string) {
  return unwrap(await sb.from("care_forms").select("*").eq("id", id).maybeSingle());
}

export async function createCareForm(sb: SB, data: Database["public"]["Tables"]["care_forms"]["Insert"]) {
  return unwrap(await sb.from("care_forms").insert(data).select().single());
}

export async function updateCareForm(sb: SB, id: string, data: Database["public"]["Tables"]["care_forms"]["Update"]) {
  return unwrap(await sb.from("care_forms").update(data).eq("id", id).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// QA AUDITS
// ─────────────────────────────────────────────────────────────────────────────

export async function getQaAudits(sb: SB, homeId: string, filters?: {
  status?: string;
  category?: string;
}) {
  let query = sb.from("qa_audits").select("*").eq("home_id", homeId);
  if (filters?.status)   query = query.eq("status", filters.status);
  if (filters?.category) query = query.eq("category", filters.category);
  return unwrap(await query.order("created_at", { ascending: false }));
}

export async function createQaAudit(sb: SB, data: Database["public"]["Tables"]["qa_audits"]["Insert"]) {
  return unwrap(await sb.from("qa_audits").insert(data).select().single());
}

export async function updateQaAudit(sb: SB, id: string, data: Database["public"]["Tables"]["qa_audits"]["Update"]) {
  return unwrap(await sb.from("qa_audits").update(data).eq("id", id).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// BEHAVIOUR SUPPORT PLANS
// ─────────────────────────────────────────────────────────────────────────────

export async function getBehaviourSupportPlans(sb: SB, filters?: { childId?: string }) {
  let query = sb.from("behaviour_support_plans").select("*");
  if (filters?.childId) query = query.eq("child_id", filters.childId);
  return unwrap(await query.order("created_at", { ascending: false }));
}

export async function getBehaviourSupportPlan(sb: SB, id: string) {
  return unwrap(await sb.from("behaviour_support_plans").select("*").eq("id", id).maybeSingle());
}

// ── child_pace_profiles (PACE "what works for this child") ──────────────────────
// Single-home live tenant: no home filter needed (the server reads as
// service_role; every row is this home's). Rows are snake_case; the DAL maps them
// to the camelCase ChildPACEProfile.
export async function getChildPaceProfiles(sb: SB) {
  return unwrap(await sb.from("child_pace_profiles").select("*"));
}

export async function getChildPaceProfile(sb: SB, childId: string) {
  return unwrap(await sb.from("child_pace_profiles").select("*").eq("child_id", childId).maybeSingle());
}

export async function upsertChildPaceProfile(
  sb: SB,
  row: Database["public"]["Tables"]["child_pace_profiles"]["Insert"],
) {
  return unwrap(await sb.from("child_pace_profiles").upsert(row, { onConflict: "child_id" }).select().single());
}

// ── employer_values_profiles (the home's values profile) ────────────────────────
export async function getEmployerValuesProfiles(sb: SB) {
  return unwrap(await sb.from("employer_values_profiles").select("*"));
}

export async function getEmployerValuesProfile(sb: SB, id: string) {
  return unwrap(await sb.from("employer_values_profiles").select("*").eq("id", id).maybeSingle());
}

export async function upsertEmployerValuesProfile(
  sb: SB,
  row: Database["public"]["Tables"]["employer_values_profiles"]["Insert"],
) {
  return unwrap(await sb.from("employer_values_profiles").upsert(row, { onConflict: "id" }).select().single());
}

// ── shift_swaps (staff shift-swap requests) ─────────────────────────────────────
export async function getShiftSwaps(sb: SB) {
  return unwrap(await sb.from("shift_swaps").select("*").order("created_at", { ascending: false }));
}

export async function createShiftSwap(sb: SB, row: Database["public"]["Tables"]["shift_swaps"]["Insert"]) {
  return unwrap(await sb.from("shift_swaps").insert(row).select().single());
}

// ── welfare_check_rounds (night-check rounds) ───────────────────────────────────
export async function getWelfareCheckRounds(sb: SB) {
  return unwrap(await sb.from("welfare_check_rounds").select("*").order("created_at", { ascending: false }));
}

export async function createWelfareCheckRound(sb: SB, row: Database["public"]["Tables"]["welfare_check_rounds"]["Insert"]) {
  return unwrap(await sb.from("welfare_check_rounds").insert(row).select().single());
}

export async function createBehaviourSupportPlan(
  sb: SB,
  data: Database["public"]["Tables"]["behaviour_support_plans"]["Insert"],
) {
  return unwrap(await sb.from("behaviour_support_plans").insert(data).select().single());
}

export async function updateBehaviourSupportPlan(
  sb: SB,
  id: string,
  data: Database["public"]["Tables"]["behaviour_support_plans"]["Update"],
) {
  return unwrap(await sb.from("behaviour_support_plans").update(data).eq("id", id).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// MAINTENANCE
// ─────────────────────────────────────────────────────────────────────────────

export async function getMaintenanceItems(sb: SB, homeId: string, filters?: {
  status?: string;
  priority?: string;
}) {
  let query = sb.from("maintenance_items").select("*").eq("home_id", homeId);
  if (filters?.status)   query = query.eq("status", filters.status);
  if (filters?.priority) query = query.eq("priority", filters.priority);
  return unwrap(await query.order("priority").order("due_date", { nullsFirst: false }));
}

export async function createMaintenanceItem(sb: SB, data: Database["public"]["Tables"]["maintenance_items"]["Insert"]) {
  return unwrap(await sb.from("maintenance_items").insert(data).select().single());
}

export async function getMaintenanceItemById(sb: SB, id: string) {
  return unwrap(await sb.from("maintenance_items").select("*").eq("id", id).maybeSingle());
}

export async function updateMaintenanceItem(sb: SB, id: string, data: Database["public"]["Tables"]["maintenance_items"]["Update"]) {
  return unwrap(await sb.from("maintenance_items").update(data).eq("id", id).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// MISSING EPISODES
// ─────────────────────────────────────────────────────────────────────────────

export async function getMissingEpisodes(sb: SB, homeId: string, filters?: {
  child_id?: string;
  status?: string;
  risk_level?: string;
}) {
  let query = sb.from("missing_episodes").select("*").eq("home_id", homeId);
  if (filters?.child_id)   query = query.eq("child_id", filters.child_id);
  if (filters?.status)     query = query.eq("status", filters.status);
  if (filters?.risk_level) query = query.eq("risk_level", filters.risk_level);
  return unwrap(await query.order("date_missing", { ascending: false }));
}

export async function createMissingEpisode(sb: SB, data: Database["public"]["Tables"]["missing_episodes"]["Insert"]) {
  return unwrap(await sb.from("missing_episodes").insert(data).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// CHRONOLOGY
// ─────────────────────────────────────────────────────────────────────────────

export async function getChronologyEntries(sb: SB, homeId: string, childId?: string) {
  let query = sb.from("chronology_entries").select("*").eq("home_id", homeId);
  if (childId) query = query.eq("child_id", childId);
  return unwrap(await query.order("date", { ascending: false }));
}

export async function createChronologyEntry(sb: SB, data: Database["public"]["Tables"]["chronology_entries"]["Insert"]) {
  return unwrap<Tbl["chronology_entries"]["Row"]>(await sb.from("chronology_entries").insert(data).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// EDUCATION EVENTS (the event log — Phase 3; distinct from cs_education_records)
// ─────────────────────────────────────────────────────────────────────────────

export async function getEducationEvents(sb: SB, homeId: string, childId?: string) {
  let query = sb.from("cs_education_events").select("*").eq("home_id", homeId);
  if (childId) query = query.eq("child_id", childId);
  return unwrap(await query.order("date", { ascending: false }));
}

export async function getEducationEventById(sb: SB, id: string) {
  return unwrap(await sb.from("cs_education_events").select("*").eq("id", id).maybeSingle());
}

const EDUCATION_COLS = [
  "child_id", "record_type", "title", "date", "school", "details", "outcome", "follow_up_date",
  "attendance_status", "linked_pep", "staff_id", "status",
];

export async function createEducationEvent(sb: SB, data: Record<string, unknown>) {
  const row = pickColumns<Ins<"cs_education_events">>(data, ["home_id", ...EDUCATION_COLS]);
  return unwrap(await sb.from("cs_education_events").insert(row).select().single());
}

export async function updateEducationEvent(sb: SB, id: string, data: Database["public"]["Tables"]["cs_education_events"]["Update"]) {
  return unwrap(await sb.from("cs_education_events").update(data).eq("id", id).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// HANDOVERS
// ─────────────────────────────────────────────────────────────────────────────

export async function getHandovers(sb: SB, homeId: string, limit = 10) {
  return unwrap(
    await sb.from("handovers").select("*").eq("home_id", homeId)
      .order("shift_date", { ascending: false }).order("created_at", { ascending: false }).limit(limit)
  );
}

export async function createHandover(sb: SB, data: Database["public"]["Tables"]["handovers"]["Insert"]) {
  return unwrap(await sb.from("handovers").insert(data).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// BUILDINGS & VEHICLES
// ─────────────────────────────────────────────────────────────────────────────

export async function getBuildings(sb: SB, homeId: string) {
  return unwrap(await sb.from("buildings").select("*").eq("home_id", homeId));
}

export async function getBuildingChecks(sb: SB, homeId: string, buildingId?: string) {
  let query = sb.from("building_checks").select("*").eq("home_id", homeId);
  if (buildingId) query = query.eq("building_id", buildingId);
  return unwrap(await query.order("check_date", { ascending: false }));
}

export async function createBuildingCheck(sb: SB, data: Database["public"]["Tables"]["building_checks"]["Insert"]) {
  return unwrap(await sb.from("building_checks").insert(data).select().single());
}

export async function getVehicles(sb: SB, homeId: string) {
  return unwrap(await sb.from("vehicles").select("*").eq("home_id", homeId));
}

export async function getVehicleChecks(sb: SB, homeId: string, vehicleId?: string) {
  let query = sb.from("vehicle_checks").select("*").eq("home_id", homeId);
  if (vehicleId) query = query.eq("vehicle_id", vehicleId);
  return unwrap(await query.order("check_date", { ascending: false }));
}

export async function createVehicleCheck(sb: SB, data: Database["public"]["Tables"]["vehicle_checks"]["Insert"]) {
  return unwrap(await sb.from("vehicle_checks").insert(data).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// RECRUITMENT
// ─────────────────────────────────────────────────────────────────────────────

export async function getVacancies(sb: SB, homeId: string) {
  return unwrap(await sb.from("vacancies").select("*").eq("home_id", homeId).order("created_at", { ascending: false }));
}

export async function getVacancyById(sb: SB, id: string) {
  return unwrap(await sb.from("vacancies").select("*").eq("id", id).maybeSingle());
}

export async function getCandidateProfiles(sb: SB, homeId: string, vacancyId?: string) {
  let query = sb.from("candidate_profiles").select("*").eq("home_id", homeId);
  if (vacancyId) query = query.eq("vacancy_id", vacancyId);
  return unwrap(await query.order("created_at", { ascending: false }));
}

export async function getCandidateById(sb: SB, id: string) {
  return unwrap(await sb.from("candidate_profiles").select("*").eq("id", id).maybeSingle());
}

export async function createCandidateProfile(sb: SB, data: Database["public"]["Tables"]["candidate_profiles"]["Insert"]) {
  return unwrap(await sb.from("candidate_profiles").insert(data).select().single());
}

// These tables have no trigger for updated_at, so whoever changes a row sets it.
// Each update answers null when somebody has removed the record since.

export async function updateCandidateProfile(sb: SB, id: string, data: Database["public"]["Tables"]["candidate_profiles"]["Update"]) {
  return unwrap(await sb.from("candidate_profiles").update({ ...data, updated_at: new Date().toISOString() }).eq("id", id).select().maybeSingle());
}

export async function getCandidateChecks(sb: SB, candidateId: string) {
  return unwrap(await sb.from("candidate_checks").select("*").eq("candidate_id", candidateId));
}

/** Everybody's checks (one home per database). */
export async function getAllCandidateChecks(sb: SB) {
  return everyRow<Database["public"]["Tables"]["candidate_checks"]["Row"]>("candidate_checks", (from, to) =>
    sb.from("candidate_checks").select("*").order("created_at").order("id").range(from, to));
}

export async function createCandidateCheck(sb: SB, data: Database["public"]["Tables"]["candidate_checks"]["Insert"]) {
  return unwrap(await sb.from("candidate_checks").insert(data).select().single());
}

export async function updateCandidateCheck(sb: SB, id: string, data: Database["public"]["Tables"]["candidate_checks"]["Update"]) {
  return unwrap(await sb.from("candidate_checks").update({ ...data, updated_at: new Date().toISOString() }).eq("id", id).select().maybeSingle());
}

export async function getCandidateReferences(sb: SB, candidateId: string) {
  return unwrap(await sb.from("candidate_references").select("*").eq("candidate_id", candidateId));
}

/** Everybody's references (one home per database). */
export async function getAllCandidateReferences(sb: SB) {
  return everyRow<Database["public"]["Tables"]["candidate_references"]["Row"]>("candidate_references", (from, to) =>
    sb.from("candidate_references").select("*").order("created_at").order("id").range(from, to));
}

/** Single reference by id (null when absent). */
export async function getCandidateReferenceById(sb: SB, id: string) {
  return unwrap(await sb.from("candidate_references").select("*").eq("id", id).maybeSingle());
}

export async function createCandidateReference(sb: SB, data: Database["public"]["Tables"]["candidate_references"]["Insert"]) {
  return unwrap(await sb.from("candidate_references").insert(data).select().single());
}

export async function updateCandidateReference(sb: SB, id: string, data: Database["public"]["Tables"]["candidate_references"]["Update"]) {
  return unwrap(await sb.from("candidate_references").update({ ...data, updated_at: new Date().toISOString() }).eq("id", id).select().maybeSingle());
}

// ─────────────────────────────────────────────────────────────────────────────
// NOTIFICATIONS
// ─────────────────────────────────────────────────────────────────────────────

// Recipient-scoped by construction: home_id AND recipient_id are always applied,
// so a caller cannot widen this to another staff member's notifications. Reads go
// through the service-role client (RLS is bypassed), which is why the scoping has
// to live here rather than in a policy.
// unreadOnly defaults to true — the inbox badge's original behaviour; the full
// notifications page passes false to get read ones too.
export async function getNotifications(
  sb: SB,
  homeId: string,
  recipientId: string,
  opts?: { unreadOnly?: boolean },
) {
  let q = sb.from("notifications").select("*")
    .eq("home_id", homeId)
    .eq("recipient_id", recipientId);
  if (opts?.unreadOnly !== false) q = q.eq("read", false);
  return unwrap(await q.order("created_at", { ascending: false }));
}

/** Single notification by id — used to verify ownership before a read-receipt write. */
export async function getNotificationById(sb: SB, id: string) {
  return unwrap(await sb.from("notifications").select("*").eq("id", id).maybeSingle());
}

/** Read-receipt write. Scoped to the recipient so one staff member cannot clear
 *  another's notification, even with a guessed id. */
export async function markNotificationRead(
  sb: SB,
  id: string,
  recipientId: string,
  read: boolean,
  readAt: string | null,
) {
  return unwrap(
    await sb.from("notifications")
      .update({ read, read_at: readAt })
      .eq("id", id)
      .eq("recipient_id", recipientId)
      .select()
      .maybeSingle()
  );
}

export async function createNotification(sb: SB, data: Database["public"]["Tables"]["notifications"]["Insert"]) {
  return unwrap(await sb.from("notifications").insert(data).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// INTELLIGENCE LAYER
// ─────────────────────────────────────────────────────────────────────────────

// ── Child Experience Snapshots ────────────────────────────────────────────────

export async function getChildExperienceSnapshots(sb: SB, childId: string) {
  return unwrap(
    await sb.from("child_experience_snapshots").select("*")
      .eq("child_id", childId)
      .order("period_start", { ascending: false })
  );
}

export async function getLatestChildExperienceSnapshot(sb: SB, childId: string) {
  const result = await sb.from("child_experience_snapshots").select("*")
    .eq("child_id", childId)
    .order("period_start", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (result.error) throw result.error;
  return result.data;
}

export async function createChildExperienceSnapshot(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("child_experience_snapshots").insert(data as never).select().single());
}

// ── Pattern Alerts ────────────────────────────────────────────────────────────

export async function getPatternAlerts(sb: SB, homeId: string, filters?: {
  childId?: string;
  status?: string;
  severity?: string;
}) {
  let query = sb.from("pattern_alerts").select("*").eq("home_id", homeId);
  if (filters?.childId) query = query.eq("child_id", filters.childId);
  if (filters?.status) query = query.eq("status", filters.status);
  if (filters?.severity) query = query.eq("severity", filters.severity);
  return unwrap(await query.order("detected_at", { ascending: false }));
}

export async function createPatternAlert(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("pattern_alerts").insert(data as never).select().single());
}

export async function updatePatternAlert(sb: SB, id: string, data: Record<string, unknown>) {
  return unwrap(await sb.from("pattern_alerts").update(data as never).eq("id", id).select().single());
}

// ── Interventions ─────────────────────────────────────────────────────────────

export async function getInterventions(sb: SB, homeId: string, childId?: string) {
  let query = sb.from("interventions").select("*").eq("home_id", homeId);
  if (childId) query = query.eq("child_id", childId);
  return unwrap(await query.order("started_at", { ascending: false }));
}

export async function createIntervention(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("interventions").insert(data as never).select().single());
}

export async function updateIntervention(sb: SB, id: string, data: Record<string, unknown>) {
  return unwrap(await sb.from("interventions").update(data as never).eq("id", id).select().single());
}

// ── Relational Records ────────────────────────────────────────────────────────

export async function getRelationalRecords(sb: SB, childId: string, recordType?: string) {
  let query = sb.from("relational_records").select("*").eq("child_id", childId);
  if (recordType) query = query.eq("record_type", recordType);
  return unwrap(await query.order("created_at", { ascending: false }));
}

export async function createRelationalRecord(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("relational_records").insert(data as never).select().single());
}

// ── Practice Bank ─────────────────────────────────────────────────────────────

export async function getPracticeBankEntries(sb: SB, childId: string, activeOnly = true) {
  let query = sb.from("practice_bank_entries").select("*").eq("child_id", childId);
  if (activeOnly) query = query.eq("is_active", true);
  return unwrap(await query.order("created_at", { ascending: false }));
}

export async function createPracticeBankEntry(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("practice_bank_entries").insert(data as never).select().single());
}

export async function updatePracticeBankEntry(sb: SB, id: string, data: Record<string, unknown>) {
  return unwrap(await sb.from("practice_bank_entries").update(data as never).eq("id", id).select().single());
}

// ── Voice Records ─────────────────────────────────────────────────────────────

export async function getVoiceRecords(sb: SB, childId: string) {
  return unwrap(
    await sb.from("voice_records").select("*")
      .eq("child_id", childId)
      .order("created_at", { ascending: false })
  );
}

export async function createVoiceRecord(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("voice_records").insert(data as never).select().single());
}

// ── Home Climate Snapshots ────────────────────────────────────────────────────

export async function getHomeClimateSnapshots(sb: SB, homeId: string, limit = 12) {
  return unwrap(
    await sb.from("home_climate_snapshots").select("*")
      .eq("home_id", homeId)
      .order("snapshot_date", { ascending: false })
      .limit(limit)
  );
}

export async function getLatestHomeClimateSnapshot(sb: SB, homeId: string) {
  const result = await sb.from("home_climate_snapshots").select("*")
    .eq("home_id", homeId)
    .order("snapshot_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (result.error) throw result.error;
  return result.data;
}

export async function createHomeClimateSnapshot(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("home_climate_snapshots").insert(data as never).select().single());
}

// ── Document Intelligence Jobs ────────────────────────────────────────────────

export async function getDocumentJobs(sb: SB, homeId: string, status?: string) {
  let query = sb.from("document_intelligence_jobs").select("*").eq("home_id", homeId);
  if (status) query = query.eq("status", status);
  return unwrap(await query.order("created_at", { ascending: false }));
}

export async function getDocumentJobById(sb: SB, id: string) {
  return unwrap(await sb.from("document_intelligence_jobs").select("*").eq("id", id).maybeSingle());
}

export async function createDocumentJob(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("document_intelligence_jobs").insert(data as never).select().single());
}

export async function updateDocumentJob(sb: SB, id: string, data: Record<string, unknown>) {
  return unwrap(await sb.from("document_intelligence_jobs").update(data as never).eq("id", id).select().single());
}

// ── Action Outcomes ───────────────────────────────────────────────────────────

export async function getActionOutcomes(sb: SB, homeId: string, childId?: string) {
  let query = sb.from("action_outcomes").select("*").eq("home_id", homeId);
  if (childId) query = query.eq("child_id", childId);
  return unwrap(await query.order("created_at", { ascending: false }));
}

export async function createActionOutcome(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("action_outcomes").insert(data as never).select().single());
}

export async function updateActionOutcome(sb: SB, id: string, data: Record<string, unknown>) {
  return unwrap(await sb.from("action_outcomes").update(data as never).eq("id", id).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// GENERIC RECORDS (catch-all for extended record types)
// ─────────────────────────────────────────────────────────────────────────────

/** Every record of one type, newest first. */
export async function getGenericRecords(sb: SB, homeId: string, recordType: string, filters?: {
  child_id?: string;
  staff_id?: string;
}) {
  const rows = await everyRow<Tbl["generic_records"]["Row"]>("generic_records", (from, to) => {
    let query = sb.from("generic_records").select("*")
      .eq("home_id", homeId)
      .eq("record_type", recordType);
    if (filters?.child_id) query = query.eq("child_id", filters.child_id);
    if (filters?.staff_id) query = query.eq("staff_id", filters.staff_id);
    return query.order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to);
  });
  return rows.reverse();
}

export async function getGenericRecordById(sb: SB, id: string) {
  return unwrap<Tbl["generic_records"]["Row"] | null>(await sb.from("generic_records").select("*").eq("id", id).maybeSingle());
}

export async function createGenericRecord(sb: SB, data: {
  home_id: string;
  record_type: string;
  data: Record<string, unknown>;
  child_id?: string;
  staff_id?: string;
  created_by?: string;
}) {
  return unwrap<Tbl["generic_records"]["Row"]>(await sb.from("generic_records").insert({
    home_id: data.home_id,
    record_type: data.record_type,
    data: data.data as Json, // JSON-serialised at the wire; boundary cast only
    child_id: data.child_id ?? null,
    staff_id: data.staff_id ?? null,
    created_by: data.created_by ?? null,
    updated_by: null,
  }).select().single());
}

export async function updateGenericRecord(sb: SB, id: string, data: Upd<"generic_records">) {
  return unwrap<Tbl["generic_records"]["Row"]>(await sb.from("generic_records").update({ ...data, updated_at: new Date().toISOString() }).eq("id", id).select().single());
}

// ─────────────────────────────────────────────────────────────────────────────
// CORE ROSTER / ASSET CREATES
// ─────────────────────────────────────────────────────────────────────────────
// Each insert is filtered to the table's real columns. Postgres hard-rejects an
// INSERT naming an unknown column, and client payloads legitimately carry extra
// UI-only fields — that combination is exactly how "admit a child" silently
// failed on the live tenant. Ids are deliberately excluded so the DB mints a
// uuid (store-shaped ids like "yp_x" are not valid uuids).
function pickColumns<T>(data: Record<string, unknown>, cols: readonly string[]): T {
  const out: Record<string, unknown> = {};
  for (const k of cols) if (data[k] !== undefined) out[k] = data[k];
  // The allowlist IS the table's column contract; NOT NULL gaps are filled by
  // callers or PG defaults, so the cast asserts nothing the DB won't enforce.
  return out as T;
}

const YOUNG_PERSON_COLS = [
  "home_id", "first_name", "last_name", "preferred_name", "date_of_birth", "gender",
  "ethnicity", "religion", "placement_start", "placement_end", "placement_type",
  "local_authority", "social_worker_name", "social_worker_phone", "social_worker_email",
  "iro_name", "iro_phone", "key_worker_id", "secondary_worker_id", "legal_status",
  "risk_flags", "dietary_requirements", "allergies", "gp_name", "gp_phone",
  "school_name", "school_contact", "photo_url", "status", "created_by", "updated_by",
] as const;

export async function createYoungPerson(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("young_people").insert(pickColumns<Ins<"young_people">>(data, YOUNG_PERSON_COLS)).select().single());
}

export async function updateYoungPerson(sb: SB, id: string, data: Record<string, unknown>) {
  // Column-allowlisted like the insert: id/home_id and any GET-computed fields
  // (age, key_worker, …) are silently dropped, so only real young_people columns
  // are written.
  return unwrap(await sb.from("young_people").update(pickColumns<Upd<"young_people">>(data, YOUNG_PERSON_COLS)).eq("id", id).select().single());
}

// full_name is a GENERATED column (first + last) — never insert it.
const STAFF_MEMBER_COLS = [
  "home_id", "first_name", "last_name", "email", "phone", "role", "job_title",
  "employment_type", "employment_status", "start_date", "end_date", "probation_end_date",
  "contracted_hours", "hourly_rate", "annual_salary", "payroll_id", "dbs_number",
  "dbs_issue_date", "dbs_update_service", "emergency_contact_name", "emergency_contact_phone",
  "next_supervision_due", "next_appraisal_due", "avatar_url", "is_active",
  "created_by", "updated_by",
  // auth_user_id is deliberately NOT here. It binds a staff record to a login,
  // so accepting it from a request body lets the caller grant themselves — or
  // anyone — an identity. It is set only by the server-side invite path that
  // creates the auth user in the first place, never carried in from a form.
] as const;

/**
 * Bind a staff record to a Supabase auth user — the ONLY place auth_user_id is
 * written. It is deliberately absent from STAFF_MEMBER_COLS so that no request
 * body can reach it; a login is granted by the server that just created the
 * auth user, never by a form. Also records the email the login uses, so the
 * staff record and the auth account agree about who this is.
 */
export async function linkStaffAuthUser(
  sb: SB,
  staffId: string,
  authUserId: string,
  email: string,
) {
  return unwrap(
    await sb
      .from("staff_members")
      .update({ auth_user_id: authUserId, email } as never)
      .eq("id", staffId)
      .select()
      .single(),
  );
}

export async function createStaffMember(sb: SB, data: Record<string, unknown>) {
  const row = pickColumns<Ins<"staff_members">>(data, STAFF_MEMBER_COLS);
  // NOT NULL columns get working defaults so a minimal form can create a seat.
  row.role ??= "residential_care_worker";
  row.job_title ??= "Care Worker";
  row.employment_type ??= "permanent";
  row.employment_status ??= "active";
  row.start_date ??= todayStr();
  row.contracted_hours ??= 0;
  row.dbs_update_service ??= false;
  row.is_active ??= true;
  return unwrap(await sb.from("staff_members").insert(row).select().single());
}

const MEDICATION_COLS = [
  "home_id", "child_id", "name", "type", "dosage", "frequency", "route", "prescriber",
  "pharmacy", "start_date", "end_date", "is_active", "stock_count", "stock_last_checked",
  "side_effects", "special_instructions", "created_by",
] as const;

export async function createMedication(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("medications").insert(pickColumns<Ins<"medications">>(data, MEDICATION_COLS)).select().single());
}

const LEAVE_REQUEST_COLS = [
  "home_id", "staff_id", "leave_type", "start_date", "end_date", "total_days", "reason",
  "status", "approved_by", "approved_at", "return_to_work_required", "return_to_work_completed",
  "return_to_work_date", "return_to_work_by", "return_to_work_notes", "created_by",
] as const;

export async function createLeaveRequest(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("leave_requests").insert(pickColumns<Ins<"leave_requests">>(data, LEAVE_REQUEST_COLS)).select().single());
}

const LEAVE_REQUEST_UPDATE_COLS = [
  "status", "approved_by", "approved_at", "return_to_work_required", "return_to_work_completed",
  "return_to_work_date", "return_to_work_by", "return_to_work_notes", "reason", "start_date", "end_date", "total_days",
] as const;

/** Approve / decline / record the return-to-work interview. home_id and staff_id are not writable here. */
export async function updateLeaveRequest(sb: SB, homeId: string, id: string, data: Record<string, unknown>) {
  return unwrap(
    await sb.from("leave_requests")
      .update(pickColumns<Upd<"leave_requests">>(data, LEAVE_REQUEST_UPDATE_COLS))
      .eq("id", id).eq("home_id", homeId)
      .select().single(),
  );
}

const BUILDING_COLS = [
  "home_id", "name", "type", "address", "areas", "gas_cert_expiry", "electrical_cert_expiry",
  "fire_risk_assessment_date", "epc_rating", "last_full_inspection", "next_inspection_due", "status",
] as const;

export async function createBuilding(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("buildings").insert(pickColumns<Ins<"buildings">>(data, BUILDING_COLS)).select().single());
}

const VEHICLE_COLS = [
  "home_id", "registration", "make", "model", "colour", "year", "seats", "mot_expiry",
  "insurance_expiry", "tax_expiry", "last_service", "next_service_due", "mileage", "status",
  "breakdown_cover", "breakdown_ref", "notes",
] as const;

export async function createVehicle(sb: SB, data: Record<string, unknown>) {
  return unwrap(await sb.from("vehicles").insert(pickColumns<Ins<"vehicles">>(data, VEHICLE_COLS)).select().single());
}
