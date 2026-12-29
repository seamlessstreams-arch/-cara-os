import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, readDueDate, readPastDate, requireText, textOf } from "@/lib/recording/read-input";
import { checkView } from "@/lib/recruitment/candidate-view";
import { CHECK_TYPE_LABELS, newCheck } from "@/lib/recruitment-rules";
import { createRecruitmentAuditRecord } from "@/lib/supabase/recruitment-persist";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { CHECK_STATUSES, CHECK_TYPES, type CandidateCheck } from "@/types/recruitment";
import { todayStr } from "@/lib/utils";

// ── GET /api/v1/recruitment/checks?candidate_id= ──────────────────────────────

export const GET = loading("Recruitment checks", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;

  const candidateId = req.nextUrl.searchParams.get("candidate_id");
  const checks = candidateId ? await dal.candidateChecks.findByCandidate(candidateId) : await dal.candidateChecks.findAll();
  return NextResponse.json({ data: checks.map((c) => checkView(c, tenantHomeId())) });
});

// ── PATCH /api/v1/recruitment/checks ─────────────────────────────────────────
// Which check: its `id`, or a `candidate_id` and `check_type` (made if nobody has
// started one). Who verified or overrode it, and when, is whoever is signed in.

export const PATCH = saving("This check", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const status = body.status === undefined ? undefined : readChoice(body.status, CHECK_STATUSES, "result of the check");
  const now = new Date().toISOString();
  const change: Partial<CandidateCheck> = {
    ...(status && { status }),
    ...(body.owner !== undefined && { owner_id: body.owner }),
    ...(body.requested_date !== undefined && { requested_at: body.requested_date }),
    ...(body.received_date !== undefined && { received_at: body.received_date }),
    ...(body.certificate_number !== undefined && { certificate_number: textOf(body.certificate_number) || null }),
    ...(body.document_type !== undefined && { document_type: textOf(body.document_type) || null }),
    ...(body.expiry_date !== undefined && { document_expiry: readDueDate(body.expiry_date, "The expiry date") }),
    ...(body.concern_flag !== undefined && { concern_flag: body.concern_flag === true }),
    ...(body.concern_notes !== undefined && { concern_summary: textOf(body.concern_notes) || null }),
    ...(body.risk_mitigation !== undefined && { risk_mitigation: body.risk_mitigation }),
    ...(body.notes !== undefined && { notes: body.notes }),
  };
  if (status === "verified") {
    if (change.document_expiry && change.document_expiry < todayStr()) {
      throw new InputError("That document has already expired, so it can't be used for this check.");
    }
    const day = readPastDate(body.verified_date);
    Object.assign(change, { verified_by: auth.userId, verified_at: day === todayStr() ? now : day });
  }
  if (status === "concern_flagged") {
    Object.assign(change, { concern_flag: true, concern_summary: requireText(body.concern_notes, "A note of the concern") });
  }
  if (status === "override_approved") {
    Object.assign(change, {
      override_used: true, override_reason: requireText(body.override_reason, "The reason for the override"),
      overridden_by: auth.userId, overridden_at: now,
    });
  }

  let id = textOf(body.id);
  if (!id) {
    const candidate = await dal.candidateProfiles.findById(requireText(body.candidate_id, "The candidate"));
    if (!candidate) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });
    const type = readChoice(body.check_type, CHECK_TYPES, "check");
    const existing = (await dal.candidateChecks.findByCandidate(candidate.id)).find((c) => c.check_type === type);
    id = (existing ?? (await dal.candidateChecks.create(newCheck(candidate.id, type)))).id;
  }
  const updated = await dal.candidateChecks.update(id, change);
  if (!updated) return NextResponse.json({ error: "Check not found" }, { status: 404 });

  const name = CHECK_TYPE_LABELS[updated.check_type] ?? "Check";
  await createRecruitmentAuditRecord({
    candidate_id: updated.candidate_id, actor_id: auth.userId, event_type: `check_${status ?? "updated"}`,
    entity_type: "candidate_check", entity_id: id, before_state: null, after_state: { ...change },
    notes: status === "verified" ? `${name} verified`
      : status === "concern_flagged" ? `Concern flagged on ${name}: ${change.concern_summary}`
      : status === "override_approved" ? `${name} overridden: ${change.override_reason}`
      : `${name} updated`,
  });
  return NextResponse.json({ data: checkView(updated, tenantHomeId()) });
});
