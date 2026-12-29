// What a manager typed about a colleague's development, checked. Who observed, who
// is appraising and who wrote it come from the sign-in, never from here. What the
// form didn't ask, or was left blank, stays empty.

import { readChoice, readDueDate, readPastDate, readStaff, readTexts, requireDate, requireStaff, requireText, textOf } from "@/lib/recording/read-input";
import {
  ALL_COMPETENCY_DOMAINS, PATHWAY_STAGE_ORDER,
  type AppraisalRecord, type AppraisalType, type DevelopmentPlan, type InductionRecord,
  type ObservationOutcome, type PracticeObservation, type QualificationRecord, type QualificationStatus,
} from "@/types/extended";

type Typed = Record<string, unknown>;

const OUTCOMES: readonly ObservationOutcome[] = ["outstanding", "meets_standard", "developing", "requires_support"];
const APPRAISAL_TYPES: readonly AppraisalType[] = ["annual_appraisal", "mid_year", "probation_review", "pip"];
const QUALIFICATION_STATUSES: readonly QualificationStatus[] = ["not_started", "in_progress", "completed", "expired", "exempt"];

/** Kept only when something was typed, so a blank box is "not recorded". */
const ifGiven = <K extends string>(field: K, value: string | null) => (value ? { [field]: value } as Record<K, string> : {});

export async function readObservation(body: Typed, observerId: string): Promise<Partial<PracticeObservation>> {
  return {
    staff_id: await requireStaff(body.staff_id),
    observer_id: observerId,
    observation_date: readPastDate(body.observation_date),
    outcome: readChoice(body.outcome, OUTCOMES, "outcome"),
    narrative: requireText(body.narrative, "What you observed"),
    context: textOf(body.context),
    domains_observed: readTexts(body.domains_observed).map((domain) => readChoice(domain, ALL_COMPETENCY_DOMAINS, "area of practice")),
    strengths_noted: readTexts(body.strengths_noted),
    areas_for_development: readTexts(body.areas_for_development),
    score_adjustments: [],
    signed_off_by_staff: false,
  };
}

/** Booking an appraisal: the rating and the scores belong to the conversation itself. */
export async function readAppraisal(body: Typed, appraiserId: string): Promise<Partial<AppraisalRecord>> {
  return {
    staff_id: await requireStaff(body.staff_id),
    appraiser_id: appraiserId,
    appraisal_type: readChoice(body.appraisal_type, APPRAISAL_TYPES, "type of appraisal"),
    appraisal_date: requireDate(body.appraisal_date, "The appraisal date"),
    status: "scheduled",
    competency_scores: {},
    signed_by_staff: false,
    ...ifGiven("next_review_date", readDueDate(body.next_review_date, "The next review date")),
    ...ifGiven("objectives_next_period", textOf(body.objectives_next_period)),
  };
}

export async function readInduction(body: Typed): Promise<Partial<InductionRecord>> {
  const start = requireDate(body.start_date, "The start date");
  return {
    staff_id: await requireStaff(body.staff_id),
    start_date: start,
    target_completion_date: requireDate(body.target_completion_date, "The target completion date"),
    line_manager_id: await requireStaff(body.line_manager_id),
    items: [],
    overall_status: "not_started",
    ...ifGiven("buddy_id", await readStaff(body.buddy_id)),
    ...ifGiven("notes", textOf(body.notes)),
  };
}

export async function readQualification(body: Typed): Promise<Partial<QualificationRecord>> {
  return {
    staff_id: await requireStaff(body.staff_id),
    qualification_name: requireText(body.qualification_name, "The qualification"),
    status: readChoice(body.status, QUALIFICATION_STATUSES, "status"),
    mandatory: body.mandatory === true,
    ...ifGiven("awarding_body", textOf(body.awarding_body)),
    ...ifGiven("level", textOf(body.level)),
    ...ifGiven("completed_at", textOf(body.completed_at) ? readPastDate(body.completed_at) : null),
    ...ifGiven("expiry_date", readDueDate(body.expiry_date, "The expiry date")),
    ...ifGiven("notes", textOf(body.notes)),
  };
}

export async function readDevelopmentPlan(body: Typed): Promise<Partial<DevelopmentPlan>> {
  return {
    staff_id: await requireStaff(body.staff_id),
    title: requireText(body.title, "The plan title"),
    from_stage: readChoice(body.from_stage, PATHWAY_STAGE_ORDER, "stage they are at now"),
    to_stage: readChoice(body.to_stage, PATHWAY_STAGE_ORDER, "stage they are working towards"),
    status: "draft",
    cara_generated: false,
    actions: [],
    ...ifGiven("review_date", readDueDate(body.review_date, "The review date")),
  };
}
