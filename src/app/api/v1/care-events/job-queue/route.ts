// ══════════════════════════════════════════════════════════════════════════════
// API — Background Job Queue Status  (Milestone 26)
//
// GET ?home_id= → JobQueueStatus
// Permission: cara.view_audit_logs.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import { loadJobQueueStatus } from "@/lib/care-events/job-queue-status";
import { homeFor } from "@/lib/supabase/tenant";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const homeId = homeFor(searchParams.get("home_id"));

  const guard = await requireCaraStudioPermission(req, {}, {
    permission: "cara.view_audit_logs",
    homeId,
    intent: "view background job queue status",
  });
  if (!guard.ok) return guard.response;

  return NextResponse.json({ data: loadJobQueueStatus(homeId) });
}
