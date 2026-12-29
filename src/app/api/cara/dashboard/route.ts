// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/dashboard
//
// GET   — How Cara's reports stand at this home: how many, what is waiting for a
//         manager, high-risk periods, open actions, evidence gaps and Reg 45 items.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { reportActor } from "@/lib/cara/reports/report-actor";
import { loading } from "@/lib/http/storage-error";
import { createServerClient } from "@/lib/supabase/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { daysFromNow, localMonthKey } from "@/lib/utils";
import type { DashboardSummary } from "@/types/cara-reports";

const DEMO: DashboardSummary = {
  reportsThisWeek: 3, reportsPendingReview: 1, highRiskFlags: 0, childrenNeedingOversight: 2,
  reg45ItemsThisMonth: 8, outstandingActions: 4, evidenceGaps: 3, weakRecords: 1,
};

/** A figure that couldn't be counted is an error. Shown as 0, it would say that
 *  nothing is waiting. */
async function counted(query: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

export const GET = loading("The report figures", async (req: NextRequest) => {
  const who = await reportActor(req, "read");
  if (who instanceof NextResponse) return who;
  const sb = createServerClient();
  if (!sb) return NextResponse.json({ ok: true, data: DEMO });

  const home = tenantHomeId();
  const count = { count: "exact", head: true } as const;
  const reports = () => sb.from("child_reports").select("id", count).eq("home_id", home);
  const unfinished = await sb.from("child_reports").select("child_id").eq("home_id", home).in("status", ["draft", "pending_review"]);
  if (unfinished.error) throw unfinished.error;

  const [
    reportsThisWeek, reportsPendingReview, highRiskFlags, reg45ItemsThisMonth, outstandingActions, evidenceGaps, weakRecords,
  ] = await Promise.all([
    counted(reports().gte("created_at", daysFromNow(-7))),
    counted(reports().eq("status", "pending_review")),
    counted(reports().eq("risk_tier", "high").in("status", ["draft", "pending_review"])),
    counted(sb.from("regulation45_evidence_items").select("id", count).eq("home_id", home).gte("created_at", `${localMonthKey()}-01`)),
    counted(sb.from("child_report_actions").select("id", count).in("status", ["suggested", "accepted", "in_progress"])),
    counted(sb.from("child_report_sections").select("id", count).eq("evidence_status", "not_enough_evidence")),
    counted(sb.from("child_report_sections").select("id", count).eq("evidence_status", "partial_evidence").lt("confidence_score", 40)),
  ]);

  const data: DashboardSummary = {
    reportsThisWeek, reportsPendingReview, highRiskFlags, reg45ItemsThisMonth, outstandingActions, evidenceGaps, weakRecords,
    childrenNeedingOversight: new Set(unfinished.data.map((r) => r.child_id)).size,
  };
  return NextResponse.json({ ok: true, data });
});
