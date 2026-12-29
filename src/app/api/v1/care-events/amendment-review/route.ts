// ══════════════════════════════════════════════════════════════════════════════
// API — Amendment Review Queue  (Milestone 19)
//
// GET ?home_id= → AmendmentReviewSummary
//
// Read-only oversight queue. Permission: cara.view_audit_logs. Re-verification
// is performed via the existing care-event verify endpoint.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import { loadAmendmentReviewQueue } from "@/lib/care-events/amendment-review";
import { homeFor } from "@/lib/supabase/tenant";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const homeId = homeFor(searchParams.get("home_id"));

  const guard = await requireCaraStudioPermission(req, {}, {
    permission: "cara.view_audit_logs",
    homeId,
    intent: "view amendment review queue",
  });
  if (!guard.ok) return guard.response;

  return NextResponse.json({ data: loadAmendmentReviewQueue(homeId) });
}
