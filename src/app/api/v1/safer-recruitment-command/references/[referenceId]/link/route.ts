// ══════════════════════════════════════════════════════════════════════════════
// CARA — ISSUE SECURE REFERENCE LINK  (manager-side)
//
// Mints a one-time, 7-day token for the referee form and returns the link
// ONCE for the manager to share. Only the SHA-256 hash is stored. Nothing is
// ever sent externally by the system — sharing the link is the manager's act.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db";
import { saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { createRecruitmentAuditRecord } from "@/lib/supabase/recruitment-persist";
import { issueToken } from "@/lib/safer-recruitment/reference-link-service";

export const dynamic = "force-dynamic";

export const POST = saving("This link", async (req: NextRequest, ctx: { params: Promise<{ referenceId: string }> }) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;
  const { referenceId } = await ctx.params;
  const reference = await dal.candidateReferences.findById(referenceId);
  if (!reference) {
    return NextResponse.json({ error: "Reference not found" }, { status: 404 });
  }
  if (reference.received_at) {
    return NextResponse.json({ error: "This reference has already been received" }, { status: 409 });
  }

  const now = new Date().toISOString();
  const issued = issueToken(now);

  // Stored before the link is shown: one that isn't stored would be refused when
  // the referee opens it.
  await dal.candidateReferences.update(referenceId, {
    secure_token_hash: issued.secure_token_hash,
    token_expires_at: issued.token_expires_at,
    token_used_at: null,
    requested_at: reference.requested_at ?? now,
    status: reference.status === "not_requested" ? "requested" : reference.status,
  });

  await createRecruitmentAuditRecord({
    candidate_id: reference.candidate_id,
    actor_id: auth.userId,
    event_type: "reference_link_issued",
    entity_type: "candidate_reference",
    entity_id: referenceId,
    before_state: null,
    after_state: { token_expires_at: issued.token_expires_at },
    notes: `Secure one-time reference link issued for ${reference.referee_name} (${reference.organisation_name}). Token stored hashed; link shown once to the manager.`,
  });

  // Prefer the request's own origin/host; fall back to Vercel's auto-injected
  // production domain so a changed deploy alias never silently breaks the link.
  const origin = req.headers.get("origin") ?? `https://${req.headers.get("host") ?? process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "cara-careos-fresh.vercel.app"}`;
  return NextResponse.json({
    data: {
      link: `${origin}/reference/${issued.token}`,
      expires_at: issued.token_expires_at,
      referee_name: reference.referee_name,
      note: "Share this link with the referee yourself — it is shown once and is valid for 7 days, single use.",
    },
  });
});
