// ══════════════════════════════════════════════════════════════════════════════
// API — Inspection Readiness Score  (Milestone 22)
//
// GET ?home_id= → InspectionReadinessReport
// Permission: cara.view_audit_logs.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import { computeInspectionReadiness } from "@/lib/care-events/inspection-readiness";
import { homeFor } from "@/lib/supabase/tenant";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const homeId = homeFor(searchParams.get("home_id"));

  const guard = await requireCaraStudioPermission(req, {}, {
    permission: "cara.view_audit_logs",
    homeId,
    intent: "view inspection readiness",
  });
  if (!guard.ok) return guard.response;

  return NextResponse.json({ data: computeInspectionReadiness(homeId) });
}
