import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, requireText, textOf } from "@/lib/recording/read-input";
import { referenceView } from "@/lib/recruitment/candidate-view";
import { createRecruitmentAuditRecord } from "@/lib/supabase/recruitment-persist";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { REFERENCE_STATUSES, type CandidateReference } from "@/types/recruitment";

// ── GET /api/v1/recruitment/references?candidate_id= ─────────────────────────

export const GET = loading("References", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;

  const candidateId = req.nextUrl.searchParams.get("candidate_id");
  const references = candidateId
    ? await dal.candidateReferences.findByCandidate(candidateId)
    : await dal.candidateReferences.findAll();
  return NextResponse.json({ data: references.map((r) => referenceView(r, tenantHomeId())) });
});

// ── POST /api/v1/recruitment/references ──────────────────────────────────────

export const POST = saving("This reference", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const candidate = await dal.candidateProfiles.findById(requireText(body.candidate_id, "The candidate"));
  if (!candidate) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });

  const reference = await dal.candidateReferences.create({
    candidate_id: candidate.id,
    referee_name: requireText(body.referee_name, "The referee's name"),
    referee_role: textOf(body.referee_role) || null,
    organisation_name: textOf(body.referee_org),
    email: textOf(body.referee_email) || null,
    phone: textOf(body.referee_phone) || null,
    relationship_to_candidate: requireText(body.relationship, "How they know the candidate"),
    is_most_recent_employer: body.is_most_recent_employer === true,
    verbal_verification_completed: false,
    discrepancy_flag: false,
    status: "not_requested",
  });
  await createRecruitmentAuditRecord({
    candidate_id: candidate.id, actor_id: auth.userId, event_type: "reference_added",
    entity_type: "candidate_reference", entity_id: reference.id, before_state: null, after_state: null,
    notes: `Reference added: ${reference.referee_name}${reference.organisation_name ? ` (${reference.organisation_name})` : ""}`,
  });
  return NextResponse.json({ data: referenceView(reference, tenantHomeId()) }, { status: 201 });
});

// ── PATCH /api/v1/recruitment/references ─────────────────────────────────────

export const PATCH = saving("This reference", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const existing = await dal.candidateReferences.findById(requireText(body.id, "The reference"));
  if (!existing) return NextResponse.json({ error: "Reference not found" }, { status: 404 });

  const status = body.status === undefined ? undefined : readChoice(body.status, REFERENCE_STATUSES, "result of the reference");
  const now = new Date().toISOString();
  // Asking again is chasing it, which is what the reminders count from. The
  // reference is still only "requested" until something comes back.
  const chased = status === "requested" && !!existing.requested_at;

  const said = existing.structured_response;
  const answers: NonNullable<CandidateReference["structured_response"]> = {
    dates_of_employment_confirmed: body.employment_dates_confirmed ?? said?.dates_of_employment_confirmed ?? null,
    role_confirmed: body.role_confirmed ?? said?.role_confirmed ?? null,
    performance_rating: body.performance_rating ?? said?.performance_rating ?? null,
    disciplinary_concerns: said?.disciplinary_concerns ?? null,
    safeguarding_concerns: body.safeguarding_concerns ?? said?.safeguarding_concerns ?? null,
    safeguarding_detail: body.safeguarding_detail ?? said?.safeguarding_detail ?? null,
    would_re_employ: body.would_re_employ ?? said?.would_re_employ ?? null,
    additional_comments: body.would_re_employ_reason ?? said?.additional_comments ?? null,
  };
  const answered = Object.values(answers).some((answer) => answer !== null);

  const updated = await dal.candidateReferences.update(existing.id, {
    ...(status && { status }),
    ...(status === "requested" && (chased ? { chased_at: now } : { requested_at: now })),
    ...(body.received_date !== undefined && { received_at: body.received_date }),
    ...(body.discrepancy_flag !== undefined && { discrepancy_flag: body.discrepancy_flag === true }),
    ...(body.discrepancy_notes !== undefined && { discrepancy_notes: body.discrepancy_notes }),
    ...(answered && { structured_response: answers }),
  });
  if (!updated) return NextResponse.json({ error: "Reference not found" }, { status: 404 });

  await createRecruitmentAuditRecord({
    candidate_id: updated.candidate_id, actor_id: auth.userId,
    event_type: chased ? "reference_chased" : status ? `reference_${status}` : "reference_updated",
    entity_type: "candidate_reference", entity_id: updated.id, before_state: null, after_state: body,
    notes: chased ? `Reference from ${updated.referee_name} chased`
      : status === "satisfactory" ? `Reference from ${updated.referee_name} marked satisfactory`
      : body.discrepancy_flag ? `Discrepancy flagged on reference from ${updated.referee_name}`
      : `Reference from ${updated.referee_name} updated`,
  });
  return NextResponse.json({ data: referenceView(updated, tenantHomeId()) });
});
