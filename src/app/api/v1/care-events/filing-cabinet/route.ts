// ══════════════════════════════════════════════════════════════════════════════
// API — Filing Cabinet Live Index  (Milestone 25)
//
// GET ?home_id= → FilingCabinetIndex
// Permission: cara.view_audit_logs.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import { loadFilingCabinetIndex } from "@/lib/care-events/filing-cabinet-index";
import { homeFor } from "@/lib/supabase/tenant";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const homeId = homeFor(searchParams.get("home_id"));

  const guard = await requireCaraStudioPermission(req, {}, {
    permission: "cara.view_audit_logs",
    homeId,
    intent: "view filing cabinet index",
  });
  if (!guard.ok) return guard.response;

  return NextResponse.json({ data: await loadFilingCabinetIndex(homeId) });
}
