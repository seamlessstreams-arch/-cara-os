// ══════════════════════════════════════════════════════════════════════════════
// API — Export History  (Milestone 36)
//
// GET ?home_id= → ExportHistorySummary (list of every recorded export of a
// persisted artifact for this home, newest-first, with by-kind/by-user
// counters). Permission: cara.view_audit_logs.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import { loadExportHistory } from "@/lib/care-events/export-history";
import { homeFor } from "@/lib/supabase/tenant";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const homeId = homeFor(searchParams.get("home_id"));

  const guard = await requireCaraStudioPermission(req, {}, {
    permission: "cara.view_audit_logs",
    homeId,
    intent: "view export history",
  });
  if (!guard.ok) return guard.response;

  return NextResponse.json({ data: loadExportHistory(homeId) });
}
