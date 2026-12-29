// ══════════════════════════════════════════════════════════════════════════════
// API: /api/hr/letters
//
// POST   /api/hr/letters              — write a letter from its template, have the
//                                       HR Process Guardian check it, and keep it
//                                       as Cara's draft
// GET    /api/hr/letters?id=...       — one letter, with the Guardian's check
// GET    /api/hr/letters?staffId=...  — a person's letters, newest first
// GET    /api/hr/letters?caseId=...   — a case's letters, newest first
// PATCH  /api/hr/letters              — edit / approve / mark as sent / withdraw
//
// While the Guardian says not to approve a letter yet, only the Responsible
// Individual can, and only with a written reason, which is kept.
//
// Cara doesn't send letters. "Sent" records that somebody has.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { draftDatabase, notKept, run } from "@/lib/cara/draft-review";
import { reviewHrAction, type GuardianActionType, type GuardianInput, type GuardianReview } from "@/lib/cara/hrProcessGuardian";
import { GUARDIAN, readGuardianReview, saveGuardianReview } from "@/lib/hr/guardian-review";
import { renderLetterTemplate, type LetterContext } from "@/lib/hr/letterTemplates";
import { can } from "@/lib/hr/permissions";
import { ABOUT_YOU, addHrEntry, hrActor, logHr, notAllowed, requireEmployee } from "@/lib/hr/request";
import type { HrLetterType } from "@/lib/hr/types";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { readChoice, requireText, textOf } from "@/lib/recording/read-input";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { generateId } from "@/lib/utils";

// The Guardian doesn't have an entry for every letter type, so each one is checked
// as the closest thing it knows.
const LETTER_TO_GUARDIAN: Record<HrLetterType, GuardianActionType> = {
  investigation_invite: "investigation_invite",
  witness_invite: "witness_invite",
  disciplinary_invite: "disciplinary_invite",
  grievance_invite: "grievance_invite",
  suspension: "suspension",
  suspension_review: "suspension_review",
  no_further_action: "no_further_action",
  informal_concern: "generic_hr_action",
  written_warning: "written_warning",
  final_written_warning: "final_written_warning",
  dismissal: "dismissal",
  appeal_invite: "generic_hr_action",
  appeal_outcome: "appeal_outcome",
  probation_review: "generic_hr_action",
  probation_extension: "probation_outcome",
  probation_confirmation: "probation_outcome",
  failed_probation: "probation_outcome",
  sickness_meeting: "sickness_meeting",
  welfare_meeting: "sickness_meeting",
  occupational_health_referral: "generic_hr_action",
  return_to_work_outcome: "generic_hr_action",
  capability_meeting: "capability_meeting",
  performance_improvement_plan: "generic_hr_action",
  mediation_invite: "generic_hr_action",
  whistleblowing_acknowledgement: "generic_hr_action",
  safeguarding_allegation_holding: "safeguarding_allegation_response",
};

const LETTER_TYPES = Object.keys(LETTER_TO_GUARDIAN) as HrLetterType[];

// ─── POST: write and check ───────────────────────────────────────────────────

export const POST = saving("This letter", async (req: NextRequest) => {
  const actor = await hrActor(req, "letter.draft");
  if (actor instanceof NextResponse) return actor;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const staffId = await requireEmployee(body.staffId, actor);
  const letterType = readChoice(body.letterType, LETTER_TYPES, "letter type");
  const caseId = textOf(body.caseId) || undefined;
  const draftBody = renderLetterTemplate(letterType, (body.letterContext as LetterContext | undefined) ?? { recipientName: "" });

  const check: GuardianInput = {
    caseId,
    staffId,
    homeId: tenantHomeId(),
    draftSubject: `Letter: ${letterType.replace(/_/g, " ")}`,
    draftActionType: LETTER_TO_GUARDIAN[letterType],
    draftBody,
    enableLlm: true,
  };
  let guardianReview: GuardianReview;
  try {
    guardianReview = await reviewHrAction(check);
  } catch {
    return NextResponse.json({ error: "Cara couldn't check this letter. Please try again." }, { status: 500 });
  }

  const db = draftDatabase();
  if (!db) {
    const letter = { letter_type: letterType, status: "cara_draft", draft_body: draftBody };
    return NextResponse.json({ data: { letter, guardianReview, persisted: false } });
  }

  const review = await saveGuardianReview(db, actor, check, guardianReview, { triggeredBy: "letter_generator", letterType });
  const [letter] = await run(db.from("hr_letters").insert({
    id: generateId("hrl"),
    case_id: caseId ?? null,
    staff_id: staffId,
    letter_type: letterType,
    status: "cara_draft",
    draft_body: draftBody,
    guardian_review_id: review.id,
  }).select());

  const not_updated = [...review.not_updated, ...(await logHr(db, actor, "hr_letter", String(letter.id), "created", {
    letterType, caseId: caseId ?? null, staffId, guardianReviewId: review.id, guardianJudgement: guardianReview.fairnessJudgement,
  }))];
  return NextResponse.json({ data: { letter, guardianReview, persisted: true }, not_updated });
});

// ─── GET ─────────────────────────────────────────────────────────────────────

export const GET = loading("HR letters", async (req: NextRequest) => {
  const actor = await hrActor(req, "case.read");
  if (actor instanceof NextResponse) return actor;
  const { searchParams } = req.nextUrl;
  const id = searchParams.get("id");
  const staffId = searchParams.get("staffId");
  const caseId = searchParams.get("caseId");
  const db = draftDatabase();

  if (id) {
    if (!db) return notKept("HR letters");
    const [letter] = await run(db.from("hr_letters").select("*").eq("id", id));
    if (!letter) return NextResponse.json({ error: "Not found." }, { status: 404 });
    if (letter.staff_id === actor.userId) return notAllowed(ABOUT_YOU);
    const [review] = letter.guardian_review_id
      ? await run(db.from(GUARDIAN.table).select("*").eq("id", letter.guardian_review_id))
      : [];
    return NextResponse.json({ data: { letter, guardianReview: review ? readGuardianReview(review) : undefined, persisted: true } });
  }
  if (!staffId && !caseId) return NextResponse.json({ error: "Provide ?id, ?staffId or ?caseId" }, { status: 400 });
  if (staffId === actor.userId) return notAllowed(ABOUT_YOU);
  if (!db) return NextResponse.json({ data: [], kept: false });
  const [column, about] = staffId ? ["staff_id", staffId] : ["case_id", caseId];
  const letters = await run(
    db.from("hr_letters").select("*").eq(column, about).neq("staff_id", actor.userId).order("created_at", { ascending: false }),
  );
  return NextResponse.json({ data: letters, kept: true });
});

// ─── PATCH: what happens to a letter ─────────────────────────────────────────

const OPEN = ["cara_draft", "manager_review"];

/** Who can take each step, the letters it can be taken on, and what they become. */
const STEPS = {
  edit: { needs: "letter.draft", from: OPEN, to: "manager_review", event: "edited" },
  approve: { needs: "letter.approve", from: OPEN, to: "approved", event: "approved" },
  send: { needs: "letter.send", from: ["approved"], to: "sent", event: "sent" },
  withdraw: { needs: "letter.draft", from: [...OPEN, "approved"], to: "withdrawn", event: "withdrawn" },
} as const;
const DECISIONS = Object.keys(STEPS) as (keyof typeof STEPS)[];

const AS_IT_STANDS: Record<string, string> = {
  cara_draft: "This letter hasn't been approved yet.",
  manager_review: "This letter hasn't been approved yet.",
  approved: "This letter has already been approved. To change it, withdraw it and write a new one.",
  sent: "This letter has already been marked as sent.",
  withdrawn: "This letter has been withdrawn.",
};

export const PATCH = saving("This decision", async (req: NextRequest) => {
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;
  const decision = readChoice(body.decision, DECISIONS, "decision");
  const step = STEPS[decision];
  const actor = await hrActor(req, step.needs);
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("HR letters");

  const [letter] = await run(db.from("hr_letters").select("*").eq("id", textOf(body.letterId)));
  if (!letter) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (letter.staff_id === actor.userId) return notAllowed(ABOUT_YOU);
  const id = String(letter.id);
  const wording = decision === "edit" ? requireText(body.editedBody, "The letter's wording") : textOf(body.editedBody);
  const now = new Date().toISOString();
  let changes: Record<string, unknown> = {};

  if (decision === "edit") changes = { draft_body: wording };
  if (decision === "send") changes = { sent_at: now };
  if (decision === "withdraw" && letter.status === "approved" && !can(actor.role, "letter.approve")) {
    return notAllowed("An approved letter can only be withdrawn by the Registered Manager or Responsible Individual.");
  }
  if (decision === "approve") {
    const [review] = letter.guardian_review_id
      ? await run(db.from(GUARDIAN.table).select("fairness_judgement").eq("id", letter.guardian_review_id))
      : [];
    if (review?.fairness_judgement === "do_not_approve_yet" && OPEN.includes(String(letter.status))) {
      const reason = textOf(body.seniorRiskAcceptance);
      if (actor.role !== "ri" || reason.length < 30) {
        return NextResponse.json({
          error: "The Process Guardian says not to approve this letter yet. Only the Responsible Individual can approve it as it stands, with a written reason of at least 30 characters.",
        }, { status: 409 });
      }
      // Kept first: without the reason there is no approval.
      await addHrEntry(db, actor, "hr_letter", id, "senior_risk_acceptance", { reason });
    }
    changes = { approved_at: now, approved_by: actor.userId, approved_body: wording || letter.draft_body };
  }

  const [updated] = await run(
    db.from("hr_letters").update({ ...changes, status: step.to, updated_at: now }).eq("id", id).in("status", step.from).select(),
  );
  if (!updated) {
    const [current] = await run(db.from("hr_letters").select("status").eq("id", id));
    return NextResponse.json({ error: AS_IT_STANDS[String(current?.status)] ?? "This letter has changed. Please open it again." }, { status: 409 });
  }

  const not_updated = await logHr(db, actor, "hr_letter", id, step.event, { decision });
  return NextResponse.json({ data: { letter: updated, decision }, not_updated });
});
