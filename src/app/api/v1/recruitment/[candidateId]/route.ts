import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice } from "@/lib/recording/read-input";
import { candidateRules, candidateView } from "@/lib/recruitment/candidate-view";
import { loadCandidateFile } from "@/lib/safer-recruitment/command-data";
import { createRecruitmentAuditRecord } from "@/lib/supabase/recruitment-persist";
import { RECRUITMENT_STAGES_V2, RISK_LEVELS } from "@/types/recruitment";

type Params = { params: Promise<{ candidateId: string }> };

export const GET = loading("This candidate", async (req: NextRequest, { params }: Params) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;

  const file = await loadCandidateFile((await params).candidateId);
  if (!file) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });
  return NextResponse.json({ data: candidateView(file) });
});

// PATCH { stage?, risk_level?, notes?, assigned_manager_id? }
export const PATCH = saving("This change", async (req: NextRequest, { params }: Params) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const file = await loadCandidateFile((await params).candidateId);
  if (!file) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });
  const { profile } = file;

  // Moving forward is refused while something required is missing. The list ends
  // with "unsuccessful" and "withdrawn", which are always allowed.
  const stage = body.stage ? readChoice(body.stage, RECRUITMENT_STAGES_V2, "stage") : profile.current_stage;
  const forward = RECRUITMENT_STAGES_V2.indexOf(stage) > RECRUITMENT_STAGES_V2.indexOf(profile.current_stage);
  if (forward && stage !== "unsuccessful" && stage !== "withdrawn") {
    const { blockers } = candidateRules(file, stage);
    if (blockers.length > 0) {
      const reasons = blockers.map((b) => b.message);
      return NextResponse.json({ error: `They can't move on yet: ${reasons.join("; ")}.`, blockers: reasons }, { status: 422 });
    }
  }

  const change = {
    ...(body.stage && { current_stage: stage }),
    ...(body.risk_level && { risk_level: readChoice(body.risk_level, RISK_LEVELS, "risk level") }),
    ...(body.notes !== undefined && { notes: body.notes }),
    ...(body.assigned_manager_id && { assigned_manager_id: body.assigned_manager_id }),
  };
  const updated = await dal.candidateProfiles.update(profile.id, change);
  if (!updated) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });

  await createRecruitmentAuditRecord({
    candidate_id: profile.id, vacancy_id: updated.vacancy_id, actor_id: auth.userId,
    event_type: body.stage ? "stage_changed" : "candidate_updated",
    entity_type: "candidate_profile", entity_id: profile.id, before_state: null, after_state: change,
    notes: body.stage ? `Stage changed to ${stage.replace(/_/g, " ")}` : `Candidate updated: ${Object.keys(change).join(", ")}`,
  });
  return NextResponse.json({ data: updated });
});
