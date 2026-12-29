// ══════════════════════════════════════════════════════════════════════════════
// API — Export Abuse Detection  (Milestone 40)
//
// GET ?home_id= → ExportAbuseReport
// Permission: cara.view_audit_logs (read-only oversight signal).
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import { detectExportAbuse } from "@/lib/care-events/export-abuse";
import { homeFor } from "@/lib/supabase/tenant";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const homeId = homeFor(searchParams.get("home_id"));

  const guard = await requireCaraStudioPermission(req, {}, {
    permission: "cara.view_audit_logs",
    homeId,
    intent: "view export abuse report",
  });
  if (!guard.ok) return guard.response;

  return NextResponse.json({ data: detectExportAbuse(homeId) });
}
