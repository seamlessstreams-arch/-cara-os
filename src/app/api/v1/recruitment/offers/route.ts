import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { requireText } from "@/lib/recording/read-input";
import { candidateRules } from "@/lib/recruitment/candidate-view";
import { CHECK_TYPE_LABELS } from "@/lib/recruitment-rules";
import { loadCandidateFile } from "@/lib/safer-recruitment/command-data";
import { createRecruitmentAuditRecord } from "@/lib/supabase/recruitment-persist";
import type { CheckStatus } from "@/types/recruitment";

const DONE = new Set<CheckStatus>(["verified", "override_approved", "not_required"]);

// PATCH /api/v1/recruitment/offers { candidate_id, action: "grant_final_clearance" }
export const PATCH = saving("This clearance", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  if (parsed.data.action !== "grant_final_clearance") return NextResponse.json({ error: "Unknown action" }, { status: 400 });

  const file = await loadCandidateFile(requireText(parsed.data.candidate_id, "The candidate"));
  if (!file) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });
  if (!file.offer) return NextResponse.json({ error: "No offer found for this candidate" }, { status: 404 });

  // Judged as if they were already at final clearance, so nothing is let through
  // because their stage hasn't been moved on yet. The checklist says every one of
  // these checks is done, so each has to be recorded as done. (The rules already
  // cover right to work.)
  const notDone = file.checks.filter((c) => c.required && c.check_type !== "right_to_work" && !DONE.has(c.status));
  const reasons = [
    ...candidateRules(file, "final_clearance").blockers.map((b) => b.message),
    ...(notDone.length > 0 ? [`Not recorded as verified: ${notDone.map((c) => CHECK_TYPE_LABELS[c.check_type]).join(", ")}`] : []),
  ];
  if (reasons.length > 0) {
    return NextResponse.json({ error: `Final clearance can't be given yet: ${reasons.join("; ")}.`, blockers: reasons }, { status: 422 });
  }

  const cleared = { final_clearance_completed_at: new Date().toISOString(), final_clearance_by: auth.userId, status: "final_accepted" as const };
  const updated = await dal.conditionalOffers.update(file.offer.id, cleared);
  await createRecruitmentAuditRecord({
    candidate_id: file.profile.id, actor_id: auth.userId, event_type: "final_clearance_granted",
    entity_type: "conditional_offer", entity_id: file.offer.id, before_state: null, after_state: cleared,
    notes: "Final clearance granted",
  });
  return NextResponse.json({ data: updated });
});
