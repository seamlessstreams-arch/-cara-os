// ══════════════════════════════════════════════════════════════════════════════
// API: /api/hr/safer-recruitment
//
// GET    /api/hr/safer-recruitment?staffId=...  — somebody's vetting file, with
//                                                 what the gate says about it
// PATCH  /api/hr/safer-recruitment              — start a file, or update checks
// POST   /api/hr/safer-recruitment              — the manager's sign-off, or the
//                                                 RI accepting outstanding checks
//
// After every change their clearance to work unsupervised is set to what the gate
// says now, so it is taken back if a check stops being satisfied.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { draftDatabase, notKept, run, type DraftRow } from "@/lib/cara/draft-review";
import { ABOUT_YOU, hrActor, logHr, notAllowed, requireEmployee, type HrActor } from "@/lib/hr/request";
import { evaluateSaferRecruitmentGate, type SaferRecruitmentRecord } from "@/lib/hr/saferRecruitmentGate";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { readChoice, readDueDate, textOf } from "@/lib/recording/read-input";
import type { RawClient } from "@/lib/supabase/loose-client";
import { logRecordingFailure } from "@/lib/supabase/recording";
import { tenantHomeId } from "@/lib/supabase/tenant";

const TABLE = "hr_safer_recruitment";

const yes = (value: unknown) => value === true;
const text = (value: unknown) => textOf(value) || null;
const count = (value: unknown) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new InputError("The number of references needs to be a whole number.");
  return value;
};
const check = (value: unknown) => readChoice(value, ["pending", "complete", "failed", "expired", "not_required"], "result");
const dbs = (value: unknown) => readChoice(value, ["pending", "submitted", "clear", "flagged", "expired"], "DBS result");
const progress = (value: unknown) => readChoice(value, ["in_progress", "complete", "blocked", "withdrawn"], "status");

type Part = keyof SaferRecruitmentRecord;

/** Each part of a file that can be changed: its column, how it is read, and what
 *  it is before anybody has answered. */
const CHECKS: Partial<Record<Part, [column: string, read: (value: unknown) => unknown, unanswered?: unknown]>> = {
  applicationFormComplete: ["application_form_complete", yes, false],
  employmentHistoryFull: ["employment_history_full", yes, false],
  gapsExplored: ["gaps_explored", yes, false],
  gapsExplanation: ["gaps_explanation", text],
  identityCheckStatus: ["identity_check_status", check, "pending"],
  rightToWorkStatus: ["right_to_work_status", check, "pending"],
  enhancedDbsStatus: ["enhanced_dbs_status", dbs, "pending"],
  enhancedDbsNumber: ["enhanced_dbs_number", text],
  enhancedDbsIssued: ["enhanced_dbs_issued", (value) => readDueDate(value, "The DBS issue date")],
  enhancedDbsRenewalDue: ["enhanced_dbs_renewal_due", (value) => readDueDate(value, "The DBS renewal date")],
  barredListCheckStatus: ["barred_list_check_status", check, "pending"],
  referencesReceivedCount: ["references_received_count", count, 0],
  referencesVerifiedCount: ["references_verified_count", count, 0],
  interviewNotesPresent: ["interview_notes_present", yes, false],
  valuesBasedInterviewDone: ["values_based_interview_done", yes, false],
  qualificationCheckDone: ["qualification_check_done", yes, false],
  healthDeclarationComplete: ["health_declaration_complete", yes, false],
  recruitmentRiskAssessment: ["recruitment_risk_assessment", text],
  inductionPlanPresent: ["induction_plan_present", yes, false],
  status: ["status", progress, "in_progress"],
};

/** The rest of a file. Sign-offs are only ever set by POST. */
const FIXED: Partial<Record<Part, [column: string, unanswered?: unknown]>> = {
  id: ["id"],
  staffId: ["staff_id"],
  homeId: ["home_id"],
  managerSignOff: ["manager_sign_off", false],
  managerSignedOffBy: ["manager_signed_off_by"],
  managerSignedOffAt: ["manager_signed_off_at"],
  seniorRiskAcceptance: ["senior_risk_acceptance", false],
  seniorRiskAcceptanceText: ["senior_risk_acceptance_text"],
  seniorRiskAcceptanceBy: ["senior_risk_acceptance_by"],
  seniorRiskAcceptanceAt: ["senior_risk_acceptance_at"],
};

/** The table fills in none of these itself. */
const UNANSWERED = Object.fromEntries([
  ...Object.values(CHECKS).map(([column, , unanswered]) => [column, unanswered ?? null]),
  ...Object.values(FIXED).filter(([, unanswered]) => unanswered !== undefined),
]);

function readFile(row: DraftRow) {
  const record = Object.fromEntries([
    ...Object.entries(CHECKS).map(([part, [column, , unanswered]]) => [part, row[column] ?? unanswered]),
    ...Object.entries(FIXED).map(([part, [column, unanswered]]) => [part, row[column] ?? unanswered]),
  ]) as unknown as SaferRecruitmentRecord;
  return { record, evaluation: evaluateSaferRecruitmentGate(record) };
}

async function fileFor(db: RawClient, staffId: string): Promise<DraftRow | undefined> {
  const [row] = await run(db.from(TABLE).select("*").eq("staff_id", staffId).order("created_at", { ascending: false }).limit(1));
  return row;
}

/** Sets somebody's clearance to what the gate says, in the name of whoever signed the file. */
async function keepClearance(db: RawClient, { record, evaluation }: ReturnType<typeof readFile>): Promise<string[]> {
  const cleared = evaluation.approvedForUnsupervised;
  try {
    const [profile] = await run(db.from("hr_staff_profiles").select("approved_for_unsupervised").eq("staff_id", record.staffId));
    if (Boolean(profile?.approved_for_unsupervised) === cleared) return [];
    const accepted = evaluation.outcome === "approved_with_senior_risk_acceptance";
    const now = new Date().toISOString();
    await run(db.from("hr_staff_profiles").upsert({
      staff_id: record.staffId,
      home_id: tenantHomeId(),
      approved_for_unsupervised: cleared,
      approved_at: cleared ? now : null,
      approved_by: cleared ? (accepted ? record.seniorRiskAcceptanceBy : record.managerSignedOffBy) : null,
      approval_notes: !cleared
        ? "Taken back: the safer recruitment checks are no longer satisfied."
        : accepted
          ? "Approved via senior risk acceptance. Outstanding checks remain to be closed."
          : "Approved on satisfaction of all mandatory safer recruitment checks.",
      updated_at: now,
    }, { onConflict: "staff_id" }));
    return [];
  } catch (err) {
    logRecordingFailure("Clearance to work unsupervised", err);
    return ["Their clearance to work unsupervised could not be updated to match."];
  }
}

async function answer(db: RawClient, actor: HrActor, row: DraftRow, event: "edited" | "signed_off", detail: DraftRow) {
  const file = readFile(row);
  const not_updated = [
    ...(await keepClearance(db, file)),
    ...(await logHr(db, actor, TABLE, file.record.id, event, { ...detail, outcome: file.evaluation.outcome })),
  ];
  return NextResponse.json({ data: file, not_updated });
}

// ─── GET ─────────────────────────────────────────────────────────────────────

export const GET = loading("This vetting file", async (req: NextRequest) => {
  const actor = await hrActor(req, "safer_recruitment.read");
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("Vetting files");
  const staffId = req.nextUrl.searchParams.get("staffId");
  if (!staffId) return NextResponse.json({ error: "Please choose a member of staff." }, { status: 400 });

  const row = await fileFor(db, staffId);
  if (!row) return NextResponse.json({ data: { exists: false, record: null, evaluation: null } });
  const file = readFile(row);
  await logHr(db, actor, TABLE, file.record.id, "viewed", { outcome: file.evaluation.outcome });
  return NextResponse.json({ data: { exists: true, ...file } });
});

// ─── PATCH: start a file, or update checks ───────────────────────────────────

export const PATCH = saving("This check", async (req: NextRequest) => {
  const actor = await hrActor(req, "safer_recruitment.update");
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("Vetting files");
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const staffId = await requireEmployee(body.staffId, actor);
  const changes: DraftRow = {};
  for (const [part, [column, read]] of Object.entries(CHECKS)) {
    if (body[part] !== undefined) changes[column] = read(body[part]);
  }

  let file = await fileFor(db, staffId);
  if (!file) {
    // One file each, however many people start it at once.
    await run(db.from(TABLE).upsert(
      { ...UNANSWERED, id: `hsr_${staffId}`, staff_id: staffId, home_id: tenantHomeId() }, { onConflict: "id", ignoreDuplicates: true },
    ));
    file = await fileFor(db, staffId);
  }
  const [updated] = await run(
    db.from(TABLE).update({ ...changes, updated_at: new Date().toISOString() }).eq("id", file?.id).select(),
  );
  return answer(db, actor, updated, "edited", { fields: Object.keys(changes) });
});

// ─── POST: sign-off, or accepting what is outstanding ────────────────────────

export const POST = saving("This sign-off", async (req: NextRequest) => {
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;
  const action = readChoice(body.action, ["manager_sign_off", "senior_risk_acceptance"], "sign-off");
  const signing = action === "manager_sign_off";
  const actor = await hrActor(req, signing ? "safer_recruitment.sign_off" : "safer_recruitment.senior_risk_acceptance");
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("Vetting files");

  const [row] = await run(db.from(TABLE).select("*").eq("id", textOf(body.recordId)));
  if (!row) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (row.staff_id === actor.userId) return notAllowed(ABOUT_YOU);

  const now = new Date().toISOString();
  let changes: DraftRow;
  if (signing) {
    const outstanding = readFile(row).evaluation.unmetChecks.filter((unmet) => unmet.key !== "manager_sign_off");
    if (outstanding.length > 0) {
      return NextResponse.json({
        error: `This can be signed off once every check is complete. Still outstanding: ${outstanding.map((unmet) => unmet.label).join(", ")}.`,
      }, { status: 409 });
    }
    changes = { manager_sign_off: true, manager_signed_off_by: actor.userId, manager_signed_off_at: now };
  } else {
    const reason = textOf(body.text);
    if (reason.length < 30) throw new InputError("Please write at least 30 characters on why the outstanding checks can be accepted.");
    changes = {
      senior_risk_acceptance: true, senior_risk_acceptance_text: reason,
      senior_risk_acceptance_by: actor.userId, senior_risk_acceptance_at: now,
    };
  }
  const [updated] = await run(db.from(TABLE).update({ ...changes, updated_at: now }).eq("id", row.id).select());
  return answer(db, actor, updated, "signed_off", { action });
});
