/**
 * The HR Process Guardian's check of a draft letter or decision, kept for a
 * manager to decide on. Server only.
 */

import { logDraftEvent, run, type DraftKind, type DraftRow } from "@/lib/cara/draft-review";
import type { GuardianInput, GuardianReview } from "@/lib/cara/hrProcessGuardian";
import type { HrActor } from "@/lib/hr/request";
import type { RawClient } from "@/lib/supabase/loose-client";
import { logRecordingFailure } from "@/lib/supabase/recording";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { generateId } from "@/lib/utils";

export const GUARDIAN: DraftKind = {
  table: "hr_process_guardian_reviews",
  history: "hr_process_guardian_audit_log",
  key: "review_id",
  wording: { editedSaferWording: "suggested_safer_wording" },
};

/** Each part of a check, and the column it is kept in. */
const COLUMNS: Partial<Record<keyof GuardianReview, string>> = {
  generatedAt: "generated_at",
  status: "status",
  fairnessScore: "fairness_score",
  fairnessJudgement: "fairness_judgement",
  acasAlignment: "acas_alignment",
  safeguardingAlignment: "safeguarding_alignment",
  discriminationRisk: "discrimination_risk",
  proportionality: "proportionality",
  rightsCheck: "rights_check",
  evidenceQuality: "evidence_quality",
  wordingRisk: "wording_risk",
  prejudgmentSignals: "prejudgment_signals",
  flags: "flags",
  suggestedSaferWording: "suggested_safer_wording",
  suggestedActions: "suggested_actions",
  regulatoryLinks: "regulatory_links",
  caraConfidence: "cara_confidence",
  llmUsed: "llm_used",
  engineVersion: "engine_version",
};

/** A stored check, in the shape the screens show. */
export const readGuardianReview = (row: DraftRow) => ({
  caraLabel: "Cara suggested draft",
  ...Object.fromEntries(Object.entries(COLUMNS).map(([part, column]) => [part, row[column]])),
});

/** Stores a check. `not_updated` says so if its history couldn't be started. */
export async function saveGuardianReview(
  db: RawClient, actor: HrActor, input: GuardianInput, review: GuardianReview, detail: DraftRow = {},
): Promise<{ id: string; not_updated: string[] }> {
  const id = generateId("hpg");
  await run(db.from(GUARDIAN.table).insert({
    id,
    case_id: input.caseId ?? null,
    staff_id: input.staffId ?? null,
    home_id: tenantHomeId(),
    draft_subject: input.draftSubject,
    draft_action_type: input.draftActionType,
    draft_body: input.draftBody,
    ...Object.fromEntries(Object.entries(COLUMNS).map(([part, column]) => [column, review[part as keyof GuardianReview] ?? null])),
  }));
  try {
    await logDraftEvent(db, GUARDIAN, id, actor, "draft_generated", {
      engineVersion: review.engineVersion,
      llmUsed: review.llmUsed,
      fairnessScore: review.fairnessScore,
      fairnessJudgement: review.fairnessJudgement,
      flagsBlocking: review.flags.filter((flag) => flag.severity === "block").length,
      ...detail,
    });
    return { id, not_updated: [] };
  } catch (err) {
    logRecordingFailure("HR process check history", err);
    return { id, not_updated: ["The check could not be added to its history."] };
  }
}
