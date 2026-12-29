// ══════════════════════════════════════════════════════════════════════════════
// API: /api/hr/process-guardian
//
// POST    /api/hr/process-guardian              — check a draft letter or decision
//                                                 and keep the check
// GET     /api/hr/process-guardian?id=...       — one check, with its history
// GET     /api/hr/process-guardian?staffId=...  — a person's checks, newest first
// GET     /api/hr/process-guardian?caseId=...   — a case's checks, newest first
// PATCH   /api/hr/process-guardian              — approve / edit / reject / ask
//                                                 for a rewrite
//
// Every step is kept in hr_process_guardian_audit_log and hr_audit_log.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { decideDraft, draftDatabase, notKept, run } from "@/lib/cara/draft-review";
import { reviewHrAction, type GuardianActionType, type GuardianInput, type GuardianReview } from "@/lib/cara/hrProcessGuardian";
import { GUARDIAN, readGuardianReview, saveGuardianReview } from "@/lib/hr/guardian-review";
import { ABOUT_YOU, hrActor, logHr, notAllowed, requireEmployee } from "@/lib/hr/request";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { readChoice, requireText, textOf } from "@/lib/recording/read-input";
import { tenantHomeId } from "@/lib/supabase/tenant";

const ACTION_TYPES: GuardianActionType[] = [
  "investigation_invite",
  "witness_invite",
  "disciplinary_invite",
  "grievance_invite",
  "suspension",
  "suspension_review",
  "written_warning",
  "final_written_warning",
  "dismissal",
  "appeal_outcome",
  "probation_outcome",
  "sickness_meeting",
  "capability_meeting",
  "no_further_action",
  "safeguarding_allegation_response",
  "generic_hr_action",
];

const ENTITY = "hr_process_guardian_review";

// ─── POST: check a draft ─────────────────────────────────────────────────────

export const POST = saving("This check", async (req: NextRequest) => {
  const actor = await hrActor(req, "guardian.run");
  if (actor instanceof NextResponse) return actor;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const input: GuardianInput = {
    staffId: await requireEmployee(body.staffId, actor),
    caseId: textOf(body.caseId) || undefined,
    homeId: tenantHomeId(),
    draftSubject: requireText(body.draftSubject, "A subject line"),
    draftActionType: readChoice(body.draftActionType, ACTION_TYPES, "action type"),
    draftBody: requireText(body.draftBody, "The draft wording"),
    caseContext: body.caseContext as GuardianInput["caseContext"],
    enableLlm: body.enableLlm as boolean | undefined,
  };
  let review: GuardianReview;
  try {
    review = await reviewHrAction(input);
  } catch {
    return NextResponse.json({ error: "Cara couldn't check this draft. Please try again." }, { status: 500 });
  }

  const db = draftDatabase();
  if (!db) return NextResponse.json({ data: { review, persisted: false } });
  const saved = await saveGuardianReview(db, actor, input, review);
  const not_updated = [...saved.not_updated, ...(await logHr(db, actor, ENTITY, saved.id, "created", {
    caseId: input.caseId ?? null, staffId: input.staffId, draftActionType: input.draftActionType, fairnessJudgement: review.fairnessJudgement,
  }))];
  return NextResponse.json({ data: { reviewId: saved.id, review, persisted: true }, not_updated });
});

// ─── GET ─────────────────────────────────────────────────────────────────────

export const GET = loading("HR process checks", async (req: NextRequest) => {
  const actor = await hrActor(req, "guardian.read");
  if (actor instanceof NextResponse) return actor;
  const { searchParams } = req.nextUrl;
  const id = searchParams.get("id");
  const staffId = searchParams.get("staffId");
  const caseId = searchParams.get("caseId");
  const db = draftDatabase();

  if (id) {
    if (!db) return notKept("HR process checks");
    const [[row], history] = await Promise.all([
      run(db.from(GUARDIAN.table).select("*").eq("id", id)),
      run(db.from(GUARDIAN.history).select("*").eq(GUARDIAN.key, id).order("created_at")),
    ]);
    if (!row) return NextResponse.json({ error: "Not found." }, { status: 404 });
    if (row.staff_id === actor.userId) return notAllowed(ABOUT_YOU);
    return NextResponse.json({ data: { reviewId: row.id, review: readGuardianReview(row), draft: row, history, persisted: true } });
  }
  if (!staffId && !caseId) return NextResponse.json({ error: "Provide ?id, ?staffId or ?caseId" }, { status: 400 });
  if (staffId === actor.userId) return notAllowed(ABOUT_YOU);
  if (!db) return NextResponse.json({ data: [], kept: false });
  const [column, about] = staffId ? ["staff_id", staffId] : ["case_id", caseId];
  const checks = await run(
    db.from(GUARDIAN.table).select("*").eq(column, about).neq("staff_id", actor.userId).order("created_at", { ascending: false }),
  );
  return NextResponse.json({ data: checks, kept: true });
});

// ─── PATCH: a manager's decision ─────────────────────────────────────────────

export const PATCH = saving("This decision", async (req: NextRequest) => {
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;
  const decision = textOf(body.decision);
  const decided = decision === "approve" ? "approved" : decision === "reject" ? "rejected" : null;
  const actor = await hrActor(req, decided === "approved" ? "guardian.approve" : decided ? "guardian.reject" : "guardian.run");
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("HR process checks");

  const id = textOf(body.reviewId);
  const [check] = await run(db.from(GUARDIAN.table).select("staff_id").eq("id", id));
  if (check?.staff_id === actor.userId) return notAllowed(ABOUT_YOU);
  const reply = await decideDraft(db, GUARDIAN, id, actor, body);
  // The check's own history already has the decision, so this entry is best effort.
  if (reply.ok) await logHr(db, actor, ENTITY, id, decided ?? "edited", { decision });
  return reply;
});
