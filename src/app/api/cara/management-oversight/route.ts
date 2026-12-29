// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/management-oversight
//
// POST    /api/cara/management-oversight             — analyse a record, persist
//                                                       a draft oversight review
// GET     /api/cara/management-oversight?id=...      — fetch a single review
// GET     /api/cara/management-oversight?recordId=.. — fetch reviews for a record
// PATCH   /api/cara/management-oversight             — manager edit / approve /
//                                                       reject / request rewrite
//
// All approvals, edits, rejections and rewrite requests are written to
// oversight_audit_log.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { safeList } from "@/lib/api/safe-list";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { rejectFutureDates } from "@/lib/http/retrospective-dates";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { textOf } from "@/lib/recording/read-input";
import type { RawClient } from "@/lib/supabase/loose-client";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { generateId } from "@/lib/utils";
import {
  analyseRecord,
  type OversightInput,
  type OversightReview,
  type RecordType,
  ENGINE_VERSION,
} from "@/lib/cara/managementOversightEngine";
import { decideDraft, draftDatabase, logDraftEvent, notKept, run, type DraftKind, type DraftRow } from "@/lib/cara/draft-review";
import { getChildTwin } from "@/lib/cpie/get-child-twin";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";

const REVIEW: DraftKind = {
  table: "oversight_reviews",
  history: "oversight_audit_log",
  key: "review_id",
  wording: { editedOversight: "oversight_draft", editedSummary: "ofsted_summary" },
};

const VALID_RECORD_TYPES: RecordType[] = [
  "daily_log",
  "shift_debrief",
  "incident_report",
  "missing_from_care",
  "disclosure",
  "safeguarding",
  "medication",
  "key_work",
  "education",
  "health",
  "complaint",
  "consequence_restorative",
  "room_search",
  "family_time",
];

// ─── POST: analyse a record ──────────────────────────────────────────────────

export const POST = saving("This review", async (req: NextRequest) => {
  const actor = await requirePermissionAsync(req, PERMISSIONS.ADD_OVERSIGHT);
  if (actor instanceof NextResponse) return actor;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const __fd = rejectFutureDates(body, ["recordDate"]);
  if (__fd) return __fd;

  const {
    recordId,
    recordType,
    recordText,
    recordDate,
    childId,
    childPseudonym,
    homeId,
    authorRole,
    authorName,
    knownChildContext,
    enableLlm,
    persist = true,
  } = body as Partial<OversightInput> & { persist?: boolean };

  if (!recordId || typeof recordId !== "string") {
    return NextResponse.json({ error: "recordId is required" }, { status: 400 });
  }
  if (!recordType || !VALID_RECORD_TYPES.includes(recordType as RecordType)) {
    return NextResponse.json(
      { error: `recordType must be one of: ${VALID_RECORD_TYPES.join(", ")}` },
      { status: 400 },
    );
  }
  if (!recordText || typeof recordText !== "string" || recordText.trim().length === 0) {
    return NextResponse.json(
      { error: "recordText is required and must be non-empty" },
      { status: 400 },
    );
  }

  // Full practice-intelligence lens: the child's Digital Twin (via the CPIE
  // chokepoint — never raw records) + training rows for the record's author.
  const twin = childId ? getChildTwin(childId) : null;
  const [allStaff, allTraining] = await Promise.all([
    safeList(dal.staff.findAll()),
    safeList(dal.training.findAll()),
  ]);
  const author = authorName
    ? allStaff.find(
        (st) => (st.full_name ?? `${st.first_name ?? ""} ${st.last_name ?? ""}`.trim()) === authorName || st.id === authorName,
      )
    : undefined;
  const staffTraining = author
    ? allTraining
        .filter((t) => t.staff_id === author.id)
        .map((t) => ({
          staffName: author.full_name ?? authorName ?? author.id,
          course: t.course_name ?? "Training",
          status: t.status ?? "unknown",
          mandatory: !!t.is_mandatory,
        }))
    : [];

  const input: OversightInput = {
    recordId,
    recordType: recordType as RecordType,
    recordText,
    recordDate,
    childId,
    childPseudonym,
    homeId,
    authorRole,
    authorName,
    knownChildContext,
    enableLlm,
    practiceLensContext: {
      childTriggers: twin?.emotional.data.triggers,
      childWhatHelps: twin?.emotional.data.whatHelps,
      childPhrasesThatEscalate: twin?.emotional.data.phrasesThatEscalate,
      childStrengths: twin?.strengths.data.strengths,
      staffTraining,
    },
  };

  let review: OversightReview;
  try {
    review = await analyseRecord(input);
  } catch (_err) {
    return NextResponse.json(
      { error: "Cara couldn't review this record. Please try again." },
      { status: 500 },
    );
  }

  const db = persist ? draftDatabase() : null;
  if (!db) return NextResponse.json({ data: { review, persisted: false, caraLabel: review.caraLabel } });

  const reviewId = generateId("mor");
  await run(db.from("oversight_reviews").insert({
    id: reviewId,
    record_id: review.recordId,
    record_type: review.recordType,
    child_id: input.childId ?? null,
    home_id: tenantHomeId(),
    status: "draft",
    oversight_draft: review.oversightDraft,
    ofsted_summary: review.ofstedSummary,
    quality_score: review.qualityScore,
    risk_level: review.riskLevel,
    practice_judgement: review.practiceJudgement,
    child_voice_visible: review.childVoiceVisible,
    plan_links_visible: review.planLinksVisible,
    plan_links: review.planLinks,
    requires_manager_escalation: review.requiresManagerEscalation,
    escalation_reason: review.escalationReason ?? null,
    missing_evidence: review.missingEvidence,
    strengths: review.strengths,
    regulatory_links: review.regulatoryLinks,
    aria_confidence: review.caraConfidence, // the column has kept Cara's old name
    llm_used: review.llmUsed,
    engine_version: review.engineVersion,
    generated_at: review.generatedAt,
  }));

  // Persist suggested actions (manager can later promote them to real tasks).
  if (review.suggestedActions.length > 0) {
    await run(db.from("oversight_actions").insert(
      review.suggestedActions.map((a, idx) => ({
        id: `moa_${reviewId}_${idx}`,
        review_id: reviewId,
        title: a.title,
        description: a.description,
        priority: a.priority,
        due_days: a.dueDays,
        assigned_role: a.assignedRole,
        approved: false,
      })),
    ));
  }

  await logDraftEvent(db, REVIEW, reviewId, actor, "draft_generated", {
    engineVersion: ENGINE_VERSION,
    llmUsed: review.llmUsed,
    qualityScore: review.qualityScore,
    riskLevel: review.riskLevel,
  });

  return NextResponse.json({ data: { reviewId, review, persisted: true, caraLabel: review.caraLabel } });
});

// ─── GET: fetch reviews ──────────────────────────────────────────────────────

/** Reviews with the actions Cara suggested and everything done to them, oldest first. */
async function withHistory(db: RawClient, reviews: DraftRow[]) {
  const ids = reviews.map((review) => review.id);
  if (ids.length === 0) return [];
  const [actions, history] = await Promise.all([
    run(db.from("oversight_actions").select("*").in("review_id", ids).order("id")),
    run(db.from("oversight_audit_log").select("*").in("review_id", ids).order("created_at")),
  ]);
  return reviews.map((review) => ({
    ...review,
    oversight_actions: actions.filter((row) => row.review_id === review.id),
    oversight_audit_log: history.filter((row) => row.review_id === review.id),
  }));
}

export const GET = loading("This oversight review", async (req: NextRequest) => {
  const actor = await requirePermissionAsync(req, PERMISSIONS.ADD_OVERSIGHT);
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("Oversight reviews");

  const id = req.nextUrl.searchParams.get("id");
  const recordId = req.nextUrl.searchParams.get("recordId");
  if (id) {
    const [review] = await withHistory(db, await run(db.from("oversight_reviews").select("*").eq("id", id)));
    return review ? NextResponse.json({ data: review }) : NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (recordId) {
    const found = await run(
      db.from("oversight_reviews").select("*").eq("record_id", recordId).order("generated_at", { ascending: false }),
    );
    return NextResponse.json({ data: await withHistory(db, found) });
  }
  return NextResponse.json({ error: "Provide ?id or ?recordId" }, { status: 400 });
});

// ─── PATCH: manager decision (approve / edit / reject / request_rewrite) ─────

export const PATCH = saving("This decision", async (req: NextRequest) => {
  const actor = await requirePermissionAsync(req, PERMISSIONS.ADD_OVERSIGHT);
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("Oversight reviews");
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;
  return decideDraft(db, REVIEW, textOf(body.reviewId), actor, body);
});
