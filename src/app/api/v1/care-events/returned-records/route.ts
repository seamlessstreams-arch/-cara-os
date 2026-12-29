// ══════════════════════════════════════════════════════════════════════════════
// API — Returned Records Queue  (Milestone 23)
//
// GET ?home_id= → ReturnedRecordsSummary (read-only).
// Permission: cara.view_audit_logs. Re-submission still happens through
// the existing care-event endpoints.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import { loadReturnedRecordsQueue } from "@/lib/care-events/returned-records";
import { homeFor } from "@/lib/supabase/tenant";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const homeId = homeFor(searchParams.get("home_id"));

  const guard = await requireCaraStudioPermission(req, {}, {
    permission: "cara.view_audit_logs",
    homeId,
    intent: "view returned records queue",
  });
  if (!guard.ok) return guard.response;

  return NextResponse.json({ data: loadReturnedRecordsQueue(homeId) });
}
