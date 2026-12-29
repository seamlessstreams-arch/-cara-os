// ══════════════════════════════════════════════════════════════════════════════
// What says "saved" is stored: one entry through each form, on a LIVE home.
//
// For every form below, against storage that refuses what the real one refuses:
//   • the reply says yes, and the record is there, for this home;
//   • it is under the person signed in, whoever the page says they are;
//   • if storage turns it down, the reply is not a yes;
//   • nobody signed in, or somebody whose job doesn't include it, stores nothing.
//
// A new form belongs in this list. That is the whole cost of making sure it saves.
// ══════════════════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_CARA_MODE = "live";
  process.env.SUPABASE_HOME_ID = "11111111-1111-4111-8111-111111111111";
});
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/test-utils/strict-supabase")).strictSupabase());
vi.mock("@/lib/supabase/auth", async () => {
  const { signedIn } = await import("@/lib/test-utils/live-home");
  return { resolveStaffSession: async () => signedIn.current };
});

import { CARER, CHILD, HOME, MANAGER, openHome, send, signedIn, signIn } from "@/lib/test-utils/live-home";
import { storage } from "@/lib/test-utils/strict-supabase";
import { daysFromNow, todayStr } from "@/lib/utils";

interface Form {
  route: () => Promise<unknown>;
  body: object;
  /** Where it has to end up. */
  table: string;
  /** Where it says who did it: a column, or a field of the stored data ("data.set_by"). */
  by: string | null;
  managersOnly?: boolean;
  slug?: string;
  /** For the one form that is one per child: PUT, to an address with the child in it. */
  put?: Record<string, string>;
}

const somebodyElse = { created_by: "somebody_else", actorUserId: "somebody_else", actorRole: "ri", home_id: "another_home", homeId: "another_home" };
const anyList = () => import("@/app/api/v1/[...slug]/route");

const FORMS: Record<string, Form> = {
  "daily log": { route: anyList, slug: "daily-log", body: { child_id: CHILD, content: "Neutral words." }, table: "daily_log_entries", by: "staff_id" },
  "incident": { route: anyList, slug: "incidents", body: { child_id: CHILD, type: "other", severity: "low", date: todayStr(), description: "Neutral words.", immediate_action: "Neutral." }, table: "incidents", by: "reported_by" },
  "missing from care": { route: anyList, slug: "missing-episodes", body: { child_id: CHILD, date_missing: todayStr() }, table: "missing_episodes", by: "created_by" },
  "task": { route: anyList, slug: "tasks", body: { title: "Neutral task", category: "admin" }, table: "tasks", by: "created_by" },
  "repair": { route: anyList, slug: "maintenance", body: { title: "Neutral repair", description: "Neutral words.", category: "general", priority: "low" }, table: "maintenance_items", by: "created_by" },
  "expense": { route: anyList, slug: "expenses", body: { description: "Neutral claim", category: "transport", amount: 5, date: todayStr() }, table: "expenses", by: "submitted_by" },
  "notifiable event": { route: anyList, slug: "notifiable-events", body: { child_id: CHILD, event_type: "serious_incident", date: todayStr(), summary: "Neutral words.", detail: "Neutral words." }, table: "cs_notifiable_events", by: "created_by" },
  "any other list": { route: anyList, slug: "visitors", body: { name: "Test Visitor" }, table: "generic_records", by: "created_by" },
  "record anything": { route: () => import("@/app/api/v1/records/route"), body: { record_type: "daily_log", child_id: CHILD, description: "A neutral account of the evening.", staff_signature: true }, table: "care_events", by: "staff_id" },
  "handover": { route: () => import("@/app/api/v1/handover/route"), body: { shift_from: "day", shift_to: "waking_night", general_notes: "Neutral words.", incoming_staff: [CARER] }, table: "handovers", by: "created_by" },
  "leave": { route: () => import("@/app/api/v1/leave/route"), body: { staff_id: CARER, leave_type: "annual_leave", start_date: daysFromNow(10), end_date: daysFromNow(12) }, table: "leave_requests", by: "staff_id" },
  "training": { route: () => import("@/app/api/v1/training/route"), body: { staff_id: CARER, course_name: "First aid", category: "first_aid", completed_date: todayStr() }, table: "training_records", by: null, managersOnly: true },
  "outcome target": { route: () => import("@/app/api/v1/outcomes/route"), body: { child_id: CHILD, domain: "health", target_description: "Swim a length", baseline_rating: 2, target_rating: 4, review_date: daysFromNow(20) }, table: "generic_records", by: "data.set_by" },
  "welfare check": { route: () => import("@/app/api/v1/welfare-checks/route"), body: { round_date: todayStr(), round_time: "00:01", children_checks: [{ child_id: CHILD, status: "asleep" }], building_secure: true }, table: "welfare_check_rounds", by: "staff_id" },
  "care form": { route: () => import("@/app/api/v1/forms/route"), body: { title: "Neutral form", form_type: "daily_check" }, table: "care_forms", by: "created_by" },
  "document": { route: () => import("@/app/api/v1/documents/route"), body: { title: "Neutral policy", category: "policy", file_url: "data:text/plain;base64,eA==", file_name: "x.txt", file_size: 1, mime_type: "text/plain" }, table: "documents", by: "created_by" },
  "supervision": { route: () => import("@/app/api/v1/supervision/route"), body: { staff_id: CARER, type: "formal", scheduled_date: daysFromNow(7) }, table: "supervisions", by: "created_by", managersOnly: true },
  "audit": { route: () => import("@/app/api/v1/audits/route"), body: { title: "Neutral audit", category: "health_safety", date: daysFromNow(7) }, table: "qa_audits", by: "created_by", managersOnly: true },
  "new member of staff": { route: () => import("@/app/api/v1/staff/route"), body: { first_name: "Test", last_name: "Starter", role: "residential_care_worker", job_title: "n/a", start_date: todayStr() }, table: "staff_members", by: "created_by", managersOnly: true },
  "shift": { route: () => import("@/app/api/v1/rota/route"), body: { staff_id: CARER, date: daysFromNow(3), shift_type: "day", start_time: "09:00", end_time: "17:00" }, table: "shifts", by: "created_by", managersOnly: true },
  "candidate": { route: () => import("@/app/api/v1/recruitment/route"), body: { first_name: "Test", last_name: "Applicant", email: "test@example.com", role_applied: "Support worker" }, table: "candidate_profiles", by: null, managersOnly: true },
  "calendar event": { route: () => import("@/app/api/v1/calendar/route"), body: { title: "Neutral meeting", event_type: "meeting", start: `${daysFromNow(2)}T10:00:00.000Z` }, table: "calendar_events", by: "organiser_id" },
  "complaint": { route: () => import("@/app/api/v1/complaints/route"), body: { summary: "Neutral complaint", child_id: CHILD, complainant_type: "child", date_received: todayStr() }, table: "generic_records", by: null, managersOnly: true },
  "family contact": { route: () => import("@/app/api/v1/contact-logs/route"), body: { child_id: CHILD, contact_date: todayStr(), contact_type: "phone", outcome: "mixed", concerns_identified: false, safeguarding_concern: false }, table: "generic_records", by: null, managersOnly: true },
  "event capture": { route: () => import("@/app/api/v1/event-capture/route"), body: { draft: { eventType: "daily_log", childId: CHILD, summary: "Neutral account of a quiet afternoon in the garden." } }, table: "care_events", by: "staff_id" },
  "inspection": { route: () => import("@/app/api/v1/inspection-history/route"), body: { inspection_date: daysFromNow(-20), inspection_type: "Full inspection", grade: "Good" }, table: "inspection_history", by: null, managersOnly: true },
  "attention item": { route: () => import("@/app/api/intelligence/attention-items/route"), body: { title: "Neutral item", category: "incident_oversight", sourceRecordType: "incident", urgency: "high", childId: CHILD }, table: "manager_attention_items", by: "created_by", managersOnly: true },
  "Reg 45 review": { route: () => import("@/app/api/intelligence/reg45/route"), body: { periodStart: daysFromNow(-183), periodEnd: todayStr() }, table: "reg45_reviews", by: "generated_by", managersOnly: true },
  "oversight review": { route: () => import("@/app/api/cara/management-oversight/route"), body: { recordId: "local_1", recordType: "incident_report", recordText: "A neutral account that is long enough to be reviewed. The child said they felt calmer after talking with staff.", enableLlm: false }, table: "oversight_reviews", by: null, managersOnly: true },
  "HR letter": { route: () => import("@/app/api/hr/letters/route"), body: { staffId: CARER, letterType: "probation_review", letterContext: { recipientName: "Test Carer" } }, table: "hr_letters", by: null, managersOnly: true },
  "HR process check": { route: () => import("@/app/api/hr/process-guardian/route"), body: { staffId: CARER, draftSubject: "Neutral", draftActionType: "investigation_invite", draftBody: "You are invited to a meeting to talk about what happened." }, table: "hr_process_guardian_reviews", by: null, managersOnly: true },
  "Cara Studio draft": { route: () => import("@/app/api/cara/session-plan/route"), body: { childId: CHILD, theme: "Neutral friendship", aim: "Neutral aim for the session" }, table: "cara_studio_outputs", by: "created_by" },
  "Cara library resource": { route: () => import("@/app/api/cara/library/route"), body: { title: "Neutral cards", resource_type: "scenario_cards", domain: "Friendship", age_range: "10-17", content: "Neutral words, long enough.", source: "Staff" }, table: "generic_records", by: "data.created_by" },
  "child's learning profile": { route: () => import("@/app/api/cara/profile/[childId]/route"), put: { childId: CHILD }, body: { trusted_adults: "Neutral", learning_style: { visual: true, audio: false, practical: false, movement_based: false, conversation_based: false, creative: false, low_literacy: false, short_bursts: false } }, table: "generic_records", by: "data.created_by" },
  "HR case": { route: () => import("@/app/api/hr/cases/route"), body: { staffId: CARER, caseType: "conduct", concernSummary: "Neutral concern, long enough." }, table: "hr_cases", by: "case_owner", managersOnly: true },
  "child's experience scores": { route: () => import("@/app/api/v1/intelligence/child-experience/route"), body: { child_id: CHILD, period_start: todayStr(), period_end: todayStr(), overall_score: 60, narrative: "Neutral words." }, table: "generic_records", by: null },
  "home climate scores": { route: () => import("@/app/api/v1/intelligence/home-climate/route"), body: { period_start: todayStr(), period_end: todayStr(), overall_climate_score: 60, narrative: "Neutral words." }, table: "generic_records", by: null },
};

async function fill(form: Form, over: object = {}) {
  const { POST, PUT } = (await form.route()) as Record<"POST" | "PUT", Parameters<typeof send>[0]>;
  return send(form.put ? PUT : POST, form.put ? "PUT" : "POST", `/api/${form.slug ?? "x"}`, { ...form.body, ...over }, form.put ?? (form.slug ? { slug: [form.slug] } : {}));
}
const everything = (table: string) => storage.rows(table).length;

beforeEach(openHome);

describe.each(Object.entries(FORMS))("%s", (_name, form) => {
  it("is stored for this home, under the person signed in", async () => {
    signIn(form.managersOnly ? MANAGER : CARER);
    const before = everything(form.table);
    const { status, body } = await fill(form, somebodyElse);

    expect([200, 201], JSON.stringify(body)).toContain(status);
    expect(body.not_updated ?? []).toEqual([]);
    const rows = storage.rows(form.table);
    expect(rows).toHaveLength(before + 1);
    const row = rows.at(-1)!;
    if ("home_id" in row) expect(row.home_id).toBe(HOME);
    if (body.data?.home_id) expect(body.data.home_id).toBe(HOME);
    if (form.by) expect(form.by.split(".").reduce<unknown>((value, key) => (value as Record<string, unknown>)[key], row)).toBe(form.managersOnly ? MANAGER : CARER);
  });

  it("is never called saved when storage turns it down", async () => {
    signIn(form.managersOnly ? MANAGER : CARER);
    const before = everything(form.table);
    storage.refuse.add(form.table);
    const { status, body } = await fill(form);
    expect(status, JSON.stringify(body)).toBe(503);
    expect(body.error).toMatch(/not (been )?saved/);
    expect(everything(form.table)).toBe(before);
  });

  it("stores nothing for somebody who isn't signed in, or whose job doesn't include it", async () => {
    const before = everything(form.table);
    signedIn.current = null;
    expect((await fill(form)).status).toBe(401);
    if (form.managersOnly) {
      signIn(CARER);
      expect((await fill(form, { actorRole: "ri", role: "registered_manager" })).status).toBe(403);
    }
    expect(everything(form.table)).toBe(before);
  });
});

describe("scores", () => {
  // These used to be stored as 50 for a child, and 70 to 90 for the home.
  it.each([
    ["child-experience", () => import("@/app/api/v1/intelligence/child-experience/route"), { child_id: CHILD, overall_score: 60, safety_score: 60 }, "safety_score", "health_score"],
    ["home-climate", () => import("@/app/api/v1/intelligence/home-climate/route"), { overall_climate_score: 60, safeguarding_score: 60 }, "safeguarding_score", "training_compliance_score"],
  ])("%s: an area nobody scored is stored as not scored", async (_name, route, scores, given, left) => {
    signIn(MANAGER);
    const { POST } = (await route()) as { POST: Parameters<typeof send>[0] };
    const { status, body } = await send(POST, "POST", "/api/v1/intelligence", { period_start: todayStr(), period_end: todayStr(), narrative: "Neutral words.", ...scores });
    expect(status, JSON.stringify(body)).toBe(201);
    const kept = storage.rows("generic_records").at(-1)!.data as Record<string, unknown>;
    expect(kept[given]).toBe(60);
    expect(kept[left]).toBeNull();
  });
});
