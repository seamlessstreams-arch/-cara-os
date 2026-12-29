/**
 * Supabase data layer for the Care Events pipeline.
 *
 * Mirrors the in-memory db.careEvents / db.careEventRoutes / etc. API
 * so API routes can swap backends with a single config flag.
 *
 * ONLY import this from server-side code (API routes / Server Components).
 * Never expose service-role operations to the client.
 */

import { createServerClient } from "./server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import type {
  CareEvent,
  CareEventRoute,
  CareEventJob,
  CareEventAuditLog,
  Reg45EvidenceItem,
  AnnexAEvidenceItem,
  ChildDailySummary,
  EvidencePrompt,
} from "@/types/care-events";
import type { AppNotification } from "@/types";
import { generateId, londonDateStr, todayStr } from "@/lib/utils";
import { isSafeguardingCategory } from "@/lib/care-events/routing-engine";

// ── helpers ───────────────────────────────────────────────────────────────────

import type { Database, Json } from "./types";

/** Generated table rows — typing the mappers against these lets the compiler
 *  adjudicate every legacy-name fallback limb. */
type Tables = Database["public"]["Tables"];
function supabase() {
  const client = createServerClient();
  if (!client) throw new Error("Supabase not configured — check NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  // Every table this module touches is in the generated Database type — the
  // client runs fully typed since the promotions un-broke the schema.
  return client;
}


/** Amendments create a successor pointing back via previous_version_id — a
 *  row is current when no other row in the result supersedes it. The old
 *  `.eq("is_current_version", true)` filter named a column the live table
 *  does not have, which 400s the WHOLE read — these lists always fell to
 *  their error paths on live. */
function currentVersions(rows: Tables["care_events"]["Row"][]): Tables["care_events"]["Row"][] {
  const superseded = new Set(rows.map((r) => r.previous_version_id).filter(Boolean));
  return rows.filter((r) => !superseded.has(r.id));
}

/** Evidence questions and the answers staff gave, as stored (jsonb). */
function promptsToJson(prompts: EvidencePrompt[]): Json {
  return prompts.map((p) => ({
    id: p.id, question: p.question, required: p.required, completed: p.completed, answer: p.answer ?? null,
  }));
}

function jsonToPrompts(stored: Json | null): EvidencePrompt[] {
  if (!Array.isArray(stored)) return []; // recorded before the questions were stored
  return stored.flatMap((p) => {
    if (p === null || typeof p !== "object" || Array.isArray(p)) return [];
    if (typeof p.id !== "string" || typeof p.question !== "string") return [];
    return [{
      id: p.id,
      question: p.question,
      required: p.required === true,
      completed: p.completed === true,
      answer: typeof p.answer === "string" ? p.answer : undefined,
    }];
  });
}

/** Map a DB row to the CareEvent domain type. */
function rowToCareEvent(row: Tables["care_events"]["Row"]): CareEvent {
  return {
    id: row.id,
    home_id: row.home_id,
    // The table stores child_ids (jsonb array); the domain is single-child.
    child_id: row.child_ids?.[0] ?? null,
    shift_id: row.shift_id ?? null,
    staff_id: row.staff_id,
    verified_by: row.verified_by ?? null,
    returned_by: row.returned_by ?? null,
    locked_by: row.locked_by ?? null,
    category: row.category as CareEvent["category"],
    title: row.title,
    content: row.body ?? "",
    mood_score: row.mood_score ?? null,
    is_significant: row.is_significant ?? false,
    status: row.status as CareEvent["status"],
    // Entries made before event_date was stored fall back to the day they were typed.
    event_date: row.event_date ?? (row.created_at ? londonDateStr(new Date(row.created_at)) : todayStr()),
    event_time: row.event_time?.slice(0, 5) ?? null, // Postgres returns HH:MM:SS
    requires_manager_review: row.requires_manager_review ?? false,
    requires_reg40_triage: row.requires_reg40_triage ?? false,
    contributes_to_reg45: row.contributes_to_reg45 ?? false,
    contributes_to_annex_a: row.contributes_to_annex_a ?? false,
    is_safeguarding: isSafeguardingCategory(row.category as CareEvent["category"]),
    evidence_prompts: jsonToPrompts(row.evidence_prompts),
    evidence_prompts_completed: row.evidence_prompts_completed ?? false,
    staff_signature: row.staff_signature ?? false,
    staff_signed_at: row.staff_signed_at ?? null,
    manager_id: row.manager_review_by ?? null,
    manager_review_note: row.manager_review_notes ?? null,
    manager_review_at: row.manager_review_at ?? null,
    // A recorded review timestamp is the completion evidence.
    manager_review_completed: row.manager_review_at != null,
    manager_signature: row.manager_signature ?? false,
    manager_notes: row.manager_notes ?? null,
    reg40_decision: (row.reg40_decision as CareEvent["reg40_decision"]) ?? null,
    reg40_decision_note: row.reg40_decision_note ?? null,
    reg40_decided_by: row.reg40_decided_by ?? null,
    reg40_decided_at: row.reg40_decided_at ?? null,
    return_reason: row.return_reason ?? null,
    returned_at: row.returned_at ?? null,
    submitted_at: row.submitted_at ?? null,
    submitted_by: row.submitted_by ?? null,
    verified_at: row.verified_at ?? null,
    locked_at: row.locked_at ?? null,
    version: row.version ?? 1,
    previous_version_id: row.previous_version_id ?? null,
    amendment_reason: row.amendment_reason ?? null,
    amended_by: row.amended_by ?? null,
    amended_at: row.amended_at ?? null,
    // No stored flag: a row nothing supersedes is current (amendments create
    // successors that point back via previous_version_id).
    is_current_version: true,
    cara_suggested_summary: row.cara_suggested_summary ?? null,
    cara_suggested_category: (row.cara_suggested_category as CareEvent["cara_suggested_category"]) ?? null,
    cara_suggested_routing: (row.cara_suggested_routes as CareEvent["cara_suggested_routing"]) ?? null,
    cara_suggested_reg45: null,
    cara_suggested_annex_a: null,
    cara_suggestions_reviewed: false,
    routing_summary: (row.routing_preview as unknown as CareEvent["routing_summary"]) ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** Map CareEvent domain fields to the DB insert/update shape. */
function careEventToRow(data: Partial<CareEvent>): Tables["care_events"]["Update"] {
  // Typed, not Record<string, unknown>: a column the table does not have must
  // fail to compile, because the database refuses the whole write over it.
  const row: Tables["care_events"]["Update"] = {};
  if (data.home_id !== undefined) row.home_id = data.home_id;
  if (data.child_id !== undefined) row.child_ids = data.child_id ? [data.child_id] : [];
  if (data.shift_id !== undefined) row.shift_id = data.shift_id;
  if (data.staff_id !== undefined) row.staff_id = data.staff_id;
  if (data.category !== undefined) row.category = data.category;
  if (data.status !== undefined) row.status = data.status;
  if (data.title !== undefined) row.title = data.title;
  if (data.content !== undefined) row.body = data.content;
  if (data.event_date !== undefined) row.event_date = data.event_date;
  if (data.event_time !== undefined) row.event_time = data.event_time;
  if (data.mood_score !== undefined) row.mood_score = data.mood_score;
  if (data.is_significant !== undefined) row.is_significant = data.is_significant;
  if (data.evidence_prompts !== undefined) row.evidence_prompts = promptsToJson(data.evidence_prompts);
  if (data.staff_signature !== undefined) row.staff_signature = data.staff_signature;
  if (data.staff_signed_at !== undefined) row.staff_signed_at = data.staff_signed_at;
  if (data.submitted_by !== undefined) row.submitted_by = data.submitted_by;
  if (data.manager_signature !== undefined) row.manager_signature = data.manager_signature;
  if (data.manager_notes !== undefined) row.manager_notes = data.manager_notes;
  if (data.reg40_decision !== undefined) row.reg40_decision = data.reg40_decision;
  if (data.reg40_decision_note !== undefined) row.reg40_decision_note = data.reg40_decision_note;
  if (data.reg40_decided_by !== undefined) row.reg40_decided_by = data.reg40_decided_by;
  if (data.reg40_decided_at !== undefined) row.reg40_decided_at = data.reg40_decided_at;
  if (data.evidence_prompts_completed !== undefined) row.evidence_prompts_completed = data.evidence_prompts_completed;
  if (data.requires_manager_review !== undefined) row.requires_manager_review = data.requires_manager_review;
  if (data.requires_reg40_triage !== undefined) row.requires_reg40_triage = data.requires_reg40_triage;
  if (data.contributes_to_reg45 !== undefined) row.contributes_to_reg45 = data.contributes_to_reg45;
  if (data.contributes_to_annex_a !== undefined) row.contributes_to_annex_a = data.contributes_to_annex_a;
  if (data.verified_at !== undefined) row.verified_at = data.verified_at;
  if (data.verified_by !== undefined) row.verified_by = data.verified_by;
  if (data.locked_at !== undefined) row.locked_at = data.locked_at;
  if (data.locked_by !== undefined) row.locked_by = data.locked_by;
  if (data.returned_at !== undefined) row.returned_at = data.returned_at;
  if (data.returned_by !== undefined) row.returned_by = data.returned_by;
  if (data.return_reason !== undefined) row.return_reason = data.return_reason;
  if (data.submitted_at !== undefined) row.submitted_at = data.submitted_at;
  if (data.version !== undefined) row.version = data.version;
  if (data.previous_version_id !== undefined) row.previous_version_id = data.previous_version_id;
  if (data.amendment_reason !== undefined) row.amendment_reason = data.amendment_reason;
  if (data.amended_at !== undefined) row.amended_at = data.amended_at;
  if (data.amended_by !== undefined) row.amended_by = data.amended_by;
  if (data.manager_id !== undefined) row.manager_review_by = data.manager_id;
  if (data.manager_review_note !== undefined) row.manager_review_notes = data.manager_review_note;
  if (data.manager_review_at !== undefined) row.manager_review_at = data.manager_review_at;
  if (data.routing_summary !== undefined) row.routing_preview = data.routing_summary ? { ...data.routing_summary } : null;
  if (data.cara_suggested_summary !== undefined) row.cara_suggested_summary = data.cara_suggested_summary;
  if (data.cara_suggested_category !== undefined) row.cara_suggested_category = data.cara_suggested_category;
  if (data.cara_suggested_routing !== undefined) row.cara_suggested_routes = data.cara_suggested_routing;
  return row;
}

// ── Care Events ───────────────────────────────────────────────────────────────

export const sbCareEvents = {
  async findAll(): Promise<CareEvent[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_events")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToCareEvent);
  },

  async findById(id: string): Promise<CareEvent | null> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_events")
      .select("*")
      .eq("id", id)
      .single();
    if (error) {
      if (error.code === "PGRST116") return null; // row not found
      throw error;
    }
    return data ? rowToCareEvent(data) : null;
  },

  async findCurrent(): Promise<CareEvent[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_events")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return currentVersions(data ?? []).map(rowToCareEvent);
  },

  async findByChild(childId: string): Promise<CareEvent[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_events")
      .select("*")
      // child_ids is jsonb, so the value has to be sent as JSON: a plain array
      // goes over the wire as a Postgres array literal, which jsonb refuses.
      .contains("child_ids", JSON.stringify([childId]))
      .order("created_at", { ascending: false });
    if (error) throw error;
    return currentVersions(data ?? []).map(rowToCareEvent);
  },

  /** Everything submitted about one child for one day, current versions only.
   *  Drafts are left out BEFORE superseded versions are: a half-finished
   *  amendment must not hide the entry it has not yet replaced. */
  async findSubmittedForChildOn(childId: string, date: string): Promise<CareEvent[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_events")
      .select("*")
      .contains("child_ids", JSON.stringify([childId]))
      .neq("status", "draft")
      .or(`event_date.eq.${date},event_date.is.null`);
    if (error) throw error;
    return currentVersions(data ?? []).map(rowToCareEvent).filter((e) => e.event_date === date);
  },

  /** Change an event only if it is still in one of the expected states. Null
   *  means it was not — two clicks on Submit, or two people, got there first. */
  async transition(id: string, from: CareEvent["status"][], data: Partial<CareEvent>): Promise<CareEvent | null> {
    const sb = supabase();
    const { data: rows, error } = await sb
      .from("care_events")
      .update({ ...careEventToRow(data), updated_at: new Date().toISOString() })
      .eq("id", id)
      .in("status", from)
      .select();
    if (error) throw error;
    return rows?.[0] ? rowToCareEvent(rows[0]) : null;
  },

  async findByStatus(status: CareEvent["status"]): Promise<CareEvent[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_events")
      .select("*")
      .eq("status", status)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return currentVersions(data ?? []).map(rowToCareEvent);
  },

  async findNeedingManagerReview(): Promise<CareEvent[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_events")
      .select("*")
      .eq("requires_manager_review", true)
      .eq("status", "manager_review_required")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToCareEvent);
  },

  async findForReg40(): Promise<CareEvent[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_events")
      .select("*")
      .eq("requires_reg40_triage", true)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return currentVersions(data ?? []).map(rowToCareEvent);
  },

  async create(data: Partial<CareEvent>): Promise<CareEvent> {
    const sb = supabase();
    const now = new Date().toISOString();
    const id = data.id ?? generateId("ce");
    const row: Tables["care_events"]["Insert"] = {
      id,
      home_id: data.home_id ?? tenantHomeId(),
      child_ids: data.child_id ? [data.child_id] : [],
      shift_id: data.shift_id ?? null,
      staff_id: data.staff_id ?? "",
      category: data.category ?? "general",
      status: data.status ?? "draft",
      title: data.title ?? "",
      body: data.content ?? "",
      event_date: data.event_date ?? todayStr(),
      event_time: data.event_time ?? null,
      mood_score: data.mood_score ?? null,
      is_significant: data.is_significant ?? false,
      evidence_prompts: promptsToJson(data.evidence_prompts ?? []),
      evidence_prompts_completed: data.evidence_prompts_completed ?? false,
      requires_manager_review: data.requires_manager_review ?? false,
      requires_reg40_triage: data.requires_reg40_triage ?? false,
      contributes_to_reg45: data.contributes_to_reg45 ?? false,
      contributes_to_annex_a: data.contributes_to_annex_a ?? false,
      version: data.version ?? 1,
      previous_version_id: data.previous_version_id ?? null,
      amendment_reason: data.amendment_reason ?? null,
      amended_at: data.amended_at ?? null,
      amended_by: data.amended_by ?? null,
      return_reason: data.return_reason ?? null,
      returned_at: data.returned_at ?? null,
      submitted_at: data.submitted_at ?? null,
      submitted_by: data.submitted_by ?? null,
      staff_signature: data.staff_signature ?? false,
      staff_signed_at: data.staff_signed_at ?? null,
      verified_at: data.verified_at ?? null,
      verified_by: data.verified_by ?? null,
      locked_at: data.locked_at ?? null,
      locked_by: data.locked_by ?? null,
      cara_suggested_summary: data.cara_suggested_summary ?? null,
      cara_suggested_category: data.cara_suggested_category ?? null,
      cara_suggested_routes: data.cara_suggested_routing ?? null,
      routing_preview: data.routing_summary ? { ...data.routing_summary } : null,
      created_at: now,
      updated_at: now,
    };
    const { data: inserted, error } = await sb
      .from("care_events")
      .insert(row)
      .select()
      .single();
    if (error) throw error;
    return rowToCareEvent(inserted);
  },

  async patch(id: string, data: Partial<CareEvent>): Promise<CareEvent | null> {
    const sb = supabase();
    const row = { ...careEventToRow(data), updated_at: new Date().toISOString() };
    const { data: updated, error } = await sb
      .from("care_events")
      .update(row)
      .eq("id", id)
      .select()
      .single();
    if (error) {
      if (error.code === "PGRST116") return null;
      throw error;
    }
    return updated ? rowToCareEvent(updated) : null;
  },
};

// ── Care Event Routes ─────────────────────────────────────────────────────────

function rowToRoute(row: Tables["care_event_routes"]["Row"]): CareEventRoute {
  return {
    id: row.id,
    care_event_id: row.care_event_id,
    home_id: row.home_id,
    route_type: row.route_type as CareEventRoute["route_type"],
    status: row.status as CareEventRoute["status"],
    linked_record_id: row.linked_record_id ?? null,
    linked_record_table: row.linked_record_type ?? null,
    processing_notes: row.processing_notes ?? null,
    error_message: row.error_message ?? null,
    retry_count: row.retry_count ?? 0,
    last_retried_at: row.last_attempted_at ?? null,
    time_saved_minutes: row.time_saved_minutes ?? 0,
    created_at: row.created_at,
    updated_at: row.updated_at ?? row.last_attempted_at ?? row.created_at,
  };
}

export const sbCareEventRoutes = {
  async findByCareEvent(careEventId: string): Promise<CareEventRoute[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_event_routes")
      .select("*")
      .eq("care_event_id", careEventId);
    if (error) throw error;
    return (data ?? []).map(rowToRoute);
  },

  async findFailed(): Promise<CareEventRoute[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_event_routes")
      .select("*")
      .in("status", ["failed", "retry_required"]);
    if (error) throw error;
    return (data ?? []).map(rowToRoute);
  },

  async upsert(data: Omit<CareEventRoute, "id" | "created_at" | "updated_at">): Promise<CareEventRoute> {
    const sb = supabase();
    const now = new Date().toISOString();
    const row: Tables["care_event_routes"]["Insert"] = {
      care_event_id: data.care_event_id,
      home_id: data.home_id,
      route_type: data.route_type,
      status: data.status,
      linked_record_id: data.linked_record_id,
      linked_record_type: data.linked_record_table,
      processing_notes: data.processing_notes,
      error_message: data.error_message,
      retry_count: data.retry_count ?? 0,
      last_attempted_at: data.last_retried_at,
      time_saved_minutes: data.time_saved_minutes,
      completed_at: data.status === "completed" ? now : null,
      updated_at: now,
    };
    const { data: upserted, error } = await sb
      .from("care_event_routes")
      .upsert(row, { onConflict: "care_event_id,route_type" })
      .select()
      .single();
    if (error) throw error;
    return rowToRoute(upserted);
  },

  async patch(id: string, data: Partial<CareEventRoute>): Promise<CareEventRoute | null> {
    const sb = supabase();
    const row: Tables["care_event_routes"]["Update"] = { updated_at: new Date().toISOString() };
    if (data.status !== undefined) row.status = data.status;
    if (data.linked_record_id !== undefined) row.linked_record_id = data.linked_record_id;
    if (data.linked_record_table !== undefined) row.linked_record_type = data.linked_record_table;
    if (data.processing_notes !== undefined) row.processing_notes = data.processing_notes;
    if (data.error_message !== undefined) row.error_message = data.error_message;
    if (data.retry_count !== undefined) row.retry_count = data.retry_count;
    if (data.last_retried_at !== undefined) row.last_attempted_at = data.last_retried_at;
    const { data: updated, error } = await sb
      .from("care_event_routes")
      .update(row)
      .eq("id", id)
      .select()
      .single();
    if (error) {
      if (error.code === "PGRST116") return null;
      throw error;
    }
    return updated ? rowToRoute(updated) : null;
  },
};

// ── Care Event Audit Log ──────────────────────────────────────────────────────

function rowToAuditLog(row: Tables["care_event_audit_log"]["Row"]): CareEventAuditLog {
  return {
    id: row.id,
    care_event_id: row.care_event_id,
    home_id: row.home_id,
    action: row.action as CareEventAuditLog["action"],
    actor_staff_id: row.actor_id ?? null,
    actor_role: null, // not stored — actor_id identifies the actor
    detail: (row.detail as Record<string, unknown>) ?? {},
    ip_address: null,
    created_at: row.performed_at,
  };
}

// ── Care event jobs (Phase 6) ────────────────────────────────────────────────
// The care_event_jobs table exists but careEventsDb never wired it — the whole
// queue lived in memDb. The table's columns differ from the CareEventJob type
// (attempts/max_attempts/run_after vs retry_count/max_retries/scheduled_at), so
// this layer maps both ways. upsert is a manual find-then-insert/update keyed by
// (care_event_id, job_type) — no ON CONFLICT, so it needs no unique constraint.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToCareEventJob(row: any): CareEventJob {
  return {
    id: row.id,
    care_event_id: row.care_event_id,
    home_id: row.home_id,
    job_type: row.job_type,
    status: row.status,
    payload: row.payload ?? {},
    result: row.result ?? null,
    error_message: row.error_message ?? null,
    retry_count: Number(row.attempts ?? 0),
    max_retries: Number(row.max_attempts ?? 3),
    scheduled_at: row.run_after ?? row.created_at,
    started_at: row.started_at ?? null,
    completed_at: row.completed_at ?? null,
    last_retried_at: null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function careEventJobToRow(data: Partial<CareEventJob>): Tables["care_event_jobs"]["Update"] {
  const row: Tables["care_event_jobs"]["Update"] = { updated_at: new Date().toISOString() };
  if (data.care_event_id !== undefined) row.care_event_id = data.care_event_id;
  if (data.home_id !== undefined) row.home_id = data.home_id;
  if (data.job_type !== undefined) row.job_type = data.job_type;
  if (data.status !== undefined) row.status = data.status;
  if (data.payload !== undefined) row.payload = data.payload as Json; // plain JSON by construction
  if (data.result !== undefined) row.result = data.result as Json;
  if (data.error_message !== undefined) row.error_message = data.error_message;
  if (data.retry_count !== undefined) row.attempts = data.retry_count;
  if (data.max_retries !== undefined) row.max_attempts = data.max_retries;
  if (data.scheduled_at !== undefined) row.run_after = data.scheduled_at;
  if (data.started_at !== undefined) row.started_at = data.started_at;
  if (data.completed_at !== undefined) row.completed_at = data.completed_at;
  return row;
}

export const sbCareEventJobs = {
  async findAll(): Promise<CareEventJob[]> {
    const sb = supabase();
    const { data, error } = await sb.from("care_event_jobs").select("*").order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToCareEventJob);
  },
  async findPending(): Promise<CareEventJob[]> {
    const sb = supabase();
    const { data, error } = await sb.from("care_event_jobs").select("*").eq("status", "pending");
    if (error) throw error;
    return (data ?? []).map(rowToCareEventJob);
  },
  async findFailed(): Promise<CareEventJob[]> {
    const sb = supabase();
    const { data, error } = await sb.from("care_event_jobs").select("*").in("status", ["failed", "retry_required"]);
    if (error) throw error;
    return (data ?? []).map(rowToCareEventJob);
  },
  async upsert(data: Omit<CareEventJob, "id" | "created_at" | "updated_at">): Promise<CareEventJob> {
    const sb = supabase();
    const { data: existing } = await sb
      .from("care_event_jobs").select("id")
      .eq("care_event_id", data.care_event_id).eq("job_type", data.job_type).limit(1);
    if (existing && existing.length > 0) {
      const { data: up, error } = await sb
        .from("care_event_jobs").update(careEventJobToRow(data)).eq("id", existing[0].id).select().single();
      if (error) throw error;
      return rowToCareEventJob(up);
    }
    const { data: ins, error } = await sb
      .from("care_event_jobs").insert(careEventJobToRow(data)).select().single();
    if (error) throw error;
    return rowToCareEventJob(ins);
  },
  /** Queue background jobs for an event. One of each kind per event: a job
   *  already queued — or already finished — is left exactly as it is. */
  async enqueue(event: { id: string; home_id: string; category: string }, types: CareEventJob["job_type"][]): Promise<void> {
    if (types.length === 0) return;
    const now = new Date().toISOString();
    const rows: Tables["care_event_jobs"]["Insert"][] = types.map((job_type) => ({
      care_event_id: event.id,
      home_id: event.home_id,
      job_type,
      status: "pending",
      payload: { care_event_id: event.id, category: event.category },
      attempts: 0,
      max_attempts: 3,
      run_after: now,
    }));
    const { error } = await supabase()
      .from("care_event_jobs")
      .upsert(rows, { onConflict: "care_event_id,job_type", ignoreDuplicates: true });
    if (error) throw error;
  },
  async patch(id: string, data: Partial<CareEventJob>): Promise<CareEventJob | null> {
    const sb = supabase();
    const { data: up, error } = await sb
      .from("care_event_jobs").update(careEventJobToRow(data)).eq("id", id).select().single();
    if (error) throw error;
    return up ? rowToCareEventJob(up) : null;
  },
};

export const sbCareEventAuditLog = {
  async findAll(): Promise<CareEventAuditLog[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_event_audit_log")
      .select("*")
      .order("performed_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToAuditLog);
  },

  /** The newest entries for a new Care Event, for the list of what was recorded. */
  async findCreated(limit: number): Promise<CareEventAuditLog[]> {
    const { data, error } = await supabase()
      .from("care_event_audit_log")
      .select("*")
      .eq("action", "care_event_created")
      .order("performed_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data ?? []).map(rowToAuditLog);
  },

  async findByCareEvent(careEventId: string): Promise<CareEventAuditLog[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("care_event_audit_log")
      .select("*")
      .eq("care_event_id", careEventId)
      .order("performed_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToAuditLog);
  },

  async append(data: Omit<CareEventAuditLog, "id" | "created_at">): Promise<CareEventAuditLog> {
    const sb = supabase();
    const { data: inserted, error } = await sb
      .from("care_event_audit_log")
      .insert({
        care_event_id: data.care_event_id,
        home_id: data.home_id,
        action: data.action,
        actor_id: data.actor_staff_id,
        detail: (data.detail ?? {}) as Json,
        // The column has no default: without this the entry has no time at all.
        performed_at: new Date().toISOString(),
      })
      .select()
      .single();
    if (error) throw error;
    return rowToAuditLog(inserted);
  },
};

// ── Reg 45 Evidence Queue ─────────────────────────────────────────────────────

function rowToReg45Evidence(row: Tables["reg45_evidence_queue"]["Row"]): Reg45EvidenceItem {
  return {
    id: row.id,
    care_event_id: row.care_event_id,
    home_id: row.home_id,
    suggested_text: row.suggested_text,
    suggested_theme: row.suggested_section ?? null,
    suggested_section: row.suggested_section ?? null,
    manager_decision: row.status === "approved" ? "approved"
      : row.status === "rejected" ? "rejected"
      : row.status === "deferred" ? "deferred"
      : "pending",
    manager_approved_text: row.approved_text ?? null,
    reviewed_by: row.manager_id ?? null,
    reviewed_at: row.decided_at ?? null,
    review_notes: row.manager_notes ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export const sbReg45EvidenceQueue = {
  async findAll(): Promise<Reg45EvidenceItem[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("reg45_evidence_queue")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToReg45Evidence);
  },

  async findByHome(): Promise<Reg45EvidenceItem[]> {
    return sbReg45EvidenceQueue.findAll();
  },

  async findPending(): Promise<Reg45EvidenceItem[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("reg45_evidence_queue")
      .select("*")
      .eq("status", "pending")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToReg45Evidence);
  },

  /** Add a suggestion for the manager to decide on. If this event already has
   *  one it is returned untouched — a re-run must never reopen a decision. */
  async suggest(data: { care_event_id: string; home_id: string; suggested_section: string; suggested_text: string }): Promise<{ item: Reg45EvidenceItem; created: boolean }> {
    const sb = supabase();
    const row: Tables["reg45_evidence_queue"]["Insert"] = { ...data, status: "pending" };
    const { data: added, error } = await sb
      .from("reg45_evidence_queue")
      .upsert(row, { onConflict: "care_event_id", ignoreDuplicates: true })
      .select();
    if (error) throw error;
    if (added?.[0]) return { item: rowToReg45Evidence(added[0]), created: true };
    const { data: existing, error: readError } = await sb
      .from("reg45_evidence_queue").select("*").eq("care_event_id", data.care_event_id).single();
    if (readError) throw readError;
    return { item: rowToReg45Evidence(existing), created: false };
  },

  async upsert(data: Omit<Reg45EvidenceItem, "id" | "created_at" | "updated_at">): Promise<Reg45EvidenceItem> {
    const sb = supabase();
    const now = new Date().toISOString();
    const row: Tables["reg45_evidence_queue"]["Insert"] = {
      care_event_id: data.care_event_id,
      home_id: data.home_id,
      suggested_section: data.suggested_section ?? data.suggested_theme,
      suggested_text: data.suggested_text,
      status: data.manager_decision === "approved" ? "approved"
        : data.manager_decision === "rejected" ? "rejected"
        : data.manager_decision === "deferred" ? "deferred"
        : "pending",
      manager_notes: data.review_notes,
      manager_id: data.reviewed_by,
      decided_at: data.reviewed_at,
      approved_text: data.manager_approved_text,
      updated_at: now,
    };
    const { data: upserted, error } = await sb
      .from("reg45_evidence_queue")
      .upsert(row, { onConflict: "care_event_id" })
      .select()
      .single();
    if (error) throw error;
    return rowToReg45Evidence(upserted);
  },

  async patch(id: string, data: Partial<Reg45EvidenceItem>): Promise<Reg45EvidenceItem | null> {
    const sb = supabase();
    const row: Tables["reg45_evidence_queue"]["Update"] = { updated_at: new Date().toISOString() };
    if (data.manager_decision !== undefined) {
      row.status = data.manager_decision;
    }
    if (data.manager_approved_text !== undefined) row.approved_text = data.manager_approved_text;
    if (data.review_notes !== undefined) row.manager_notes = data.review_notes;
    if (data.reviewed_by !== undefined) row.manager_id = data.reviewed_by;
    if (data.reviewed_at !== undefined) row.decided_at = data.reviewed_at;
    const { data: updated, error } = await sb
      .from("reg45_evidence_queue")
      .update(row)
      .eq("id", id)
      .select()
      .single();
    if (error) {
      if (error.code === "PGRST116") return null;
      throw error;
    }
    return updated ? rowToReg45Evidence(updated) : null;
  },
};

// ── Annex A Evidence Queue ────────────────────────────────────────────────────

function rowToAnnexAEvidence(row: Tables["annex_a_evidence_queue"]["Row"]): AnnexAEvidenceItem {
  return {
    id: row.id,
    care_event_id: row.care_event_id,
    home_id: row.home_id,
    annex_section: row.annex_a_section,
    suggested_text: row.suggested_text,
    manager_decision: row.status === "approved" ? "approved"
      : row.status === "rejected" ? "rejected"
      : row.status === "deferred" ? "deferred"
      : "pending",
    manager_approved_text: row.approved_text ?? null,
    reviewed_by: row.manager_id ?? null,
    reviewed_at: row.decided_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export const sbAnnexAEvidenceQueue = {
  async findAll(): Promise<AnnexAEvidenceItem[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("annex_a_evidence_queue")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToAnnexAEvidence);
  },

  async findPending(): Promise<AnnexAEvidenceItem[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("annex_a_evidence_queue")
      .select("*")
      .eq("status", "pending")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToAnnexAEvidence);
  },

  /** As for Reg 45: add once, never reopen a decision. */
  async suggest(data: { care_event_id: string; home_id: string; annex_a_section: string; suggested_text: string }): Promise<{ item: AnnexAEvidenceItem; created: boolean }> {
    const sb = supabase();
    const row: Tables["annex_a_evidence_queue"]["Insert"] = { ...data, status: "pending" };
    const { data: added, error } = await sb
      .from("annex_a_evidence_queue")
      .upsert(row, { onConflict: "care_event_id,annex_a_section", ignoreDuplicates: true })
      .select();
    if (error) throw error;
    if (added?.[0]) return { item: rowToAnnexAEvidence(added[0]), created: true };
    const { data: existing, error: readError } = await sb
      .from("annex_a_evidence_queue").select("*")
      .eq("care_event_id", data.care_event_id).eq("annex_a_section", data.annex_a_section).single();
    if (readError) throw readError;
    return { item: rowToAnnexAEvidence(existing), created: false };
  },

  async upsert(data: Omit<AnnexAEvidenceItem, "id" | "created_at" | "updated_at">): Promise<AnnexAEvidenceItem> {
    const sb = supabase();
    const now = new Date().toISOString();
    const row: Tables["annex_a_evidence_queue"]["Insert"] = {
      care_event_id: data.care_event_id,
      home_id: data.home_id,
      annex_a_section: data.annex_section,
      suggested_text: data.suggested_text,
      status: data.manager_decision === "approved" ? "approved"
        : data.manager_decision === "rejected" ? "rejected"
        : data.manager_decision === "deferred" ? "deferred"
        : "pending",
      manager_id: data.reviewed_by,
      decided_at: data.reviewed_at,
      approved_text: data.manager_approved_text,
      updated_at: now,
    };
    const { data: upserted, error } = await sb
      .from("annex_a_evidence_queue")
      .upsert(row, { onConflict: "care_event_id,annex_a_section" })
      .select()
      .single();
    if (error) throw error;
    return rowToAnnexAEvidence(upserted);
  },

  async patch(id: string, data: Partial<AnnexAEvidenceItem>): Promise<AnnexAEvidenceItem | null> {
    const sb = supabase();
    const row: Tables["annex_a_evidence_queue"]["Update"] = { updated_at: new Date().toISOString() };
    if (data.manager_decision !== undefined) row.status = data.manager_decision;
    if (data.manager_approved_text !== undefined) row.approved_text = data.manager_approved_text;
    if (data.reviewed_by !== undefined) row.manager_id = data.reviewed_by;
    if (data.reviewed_at !== undefined) row.decided_at = data.reviewed_at;
    const { data: updated, error } = await sb
      .from("annex_a_evidence_queue")
      .update(row)
      .eq("id", id)
      .select()
      .single();
    if (error) {
      if (error.code === "PGRST116") return null;
      throw error;
    }
    return updated ? rowToAnnexAEvidence(updated) : null;
  },
};

// ── Child Daily Summaries ─────────────────────────────────────────────────────

function rowToChildDailySummary(row: Tables["child_daily_summaries"]["Row"]): ChildDailySummary {
  return {
    id: row.id,
    home_id: row.home_id,
    child_id: row.child_id,
    summary_date: row.summary_date,
    event_count: row.event_count ?? row.care_event_ids?.length ?? 0,
    significant_count: row.significant_count ?? 0,
    avg_mood_score: row.avg_mood_score ?? null,
    categories: (row.categories as ChildDailySummary["categories"] | null) ?? [],
    summary_text: row.key_events ?? null,
    requires_followup: row.review_required ?? false,
    generated_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export const sbChildDailySummaries = {
  async findAll(): Promise<ChildDailySummary[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("child_daily_summaries")
      .select("*")
      .order("summary_date", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToChildDailySummary);
  },

  async findByChild(childId: string): Promise<ChildDailySummary[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("child_daily_summaries")
      .select("*")
      .eq("child_id", childId)
      .order("summary_date", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToChildDailySummary);
  },

  async findByDate(date: string): Promise<ChildDailySummary[]> {
    const sb = supabase();
    const { data, error } = await sb
      .from("child_daily_summaries")
      .select("*")
      .eq("summary_date", date);
    if (error) throw error;
    return (data ?? []).map(rowToChildDailySummary);
  },

  /** Writes only what Cara counts. `positives`, `concerns` and `staff_notes`
   *  belong to staff: naming them here would blank them on every new entry. */
  async upsert(
    data: Omit<ChildDailySummary, "id" | "generated_at" | "updated_at"> & { care_event_ids?: string[] },
  ): Promise<ChildDailySummary> {
    const sb = supabase();
    const row: Tables["child_daily_summaries"]["Insert"] = {
      home_id: data.home_id,
      child_id: data.child_id,
      summary_date: data.summary_date,
      key_events: data.summary_text ?? "",
      review_required: data.requires_followup,
      event_count: data.event_count,
      significant_count: data.significant_count,
      avg_mood_score: data.avg_mood_score,
      categories: data.categories,
      updated_at: new Date().toISOString(),
    };
    if (data.care_event_ids) row.care_event_ids = data.care_event_ids;
    const { data: upserted, error } = await sb
      .from("child_daily_summaries")
      .upsert(row, { onConflict: "home_id,child_id,summary_date" })
      .select()
      .single();
    if (error) throw error;
    return rowToChildDailySummary(upserted);
  },
};

// ── Notifications ─────────────────────────────────────────────────────────────

function rowToNotification(row: Tables["notifications"]["Row"]): AppNotification {
  return {
    id: row.id,
    home_id: row.home_id,
    recipient_id: row.recipient_id,
    title: row.title,
    body: row.body,
    type: (row.type as AppNotification["type"]) ?? "system",
    priority: (row.priority as AppNotification["priority"]) ?? "normal",
    read: row.read ?? false,
    read_at: row.read_at ?? null,
    action_url: row.action_url ?? null,
    entity_type: row.entity_type ?? null,
    entity_id: row.entity_id ?? null,
    created_at: row.created_at,
  };
}

export const sbNotifications = {
  async findByRecipient(recipientId: string, unreadOnly = false): Promise<AppNotification[]> {
    const sb = supabase();
    let query = sb
      .from("notifications")
      .select("*")
      .eq("recipient_id", recipientId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (unreadOnly) {
      query = query.eq("read", false);
    }
    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []).map(rowToNotification);
  },

  async create(data: Omit<AppNotification, "id" | "created_at">): Promise<AppNotification> {
    const sb = supabase();
    const { data: inserted, error } = await sb
      .from("notifications")
      .insert({
        home_id: data.home_id,
        recipient_id: data.recipient_id,
        title: data.title,
        body: data.body,
        type: data.type,
        priority: data.priority ?? "normal",
        read: false,
        action_url: data.action_url ?? null,
        entity_type: data.entity_type ?? null,
        entity_id: data.entity_id ?? null,
        read_at: null,
      })
      .select()
      .single();
    if (error) throw error;
    return rowToNotification(inserted);
  },

  async markRead(id: string): Promise<void> {
    const sb = supabase();
    const { error } = await sb
      .from("notifications")
      .update({ read: true, read_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw error;
  },

  async markAllRead(recipientId: string): Promise<void> {
    const sb = supabase();
    const { error } = await sb
      .from("notifications")
      .update({ read: true, read_at: new Date().toISOString() })
      .eq("recipient_id", recipientId)
      .eq("read", false);
    if (error) throw error;
  },
};
