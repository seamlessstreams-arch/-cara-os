// ══════════════════════════════════════════════════════════════════════════════
// API — Saved-Time Live Dashboard  (Milestone 28)
//
// GET ?home_id= → SavedTimeDashboard
// Permission: cara.view_audit_logs.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import { loadSavedTimeDashboard } from "@/lib/care-events/saved-time-dashboard";
import { homeFor } from "@/lib/supabase/tenant";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const homeId = homeFor(searchParams.get("home_id"));

  const guard = await requireCaraStudioPermission(req, {}, {
    permission: "cara.view_audit_logs",
    homeId,
    intent: "view saved-time dashboard",
  });
  if (!guard.ok) return guard.response;

  return NextResponse.json({ data: await loadSavedTimeDashboard(homeId) });
}
