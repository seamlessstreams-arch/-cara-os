// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/reports/list
//
// GET   — This home's reports, newest first. Optional childId, status, reportType
//         and limit.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { demoReportList } from "@/lib/cara/reports/demo-reports";
import { reportActor } from "@/lib/cara/reports/report-actor";
import { loading } from "@/lib/http/storage-error";
import { createServerClient } from "@/lib/supabase/server";
import { tenantHomeId } from "@/lib/supabase/tenant";

export const GET = loading("The reports", async (req: NextRequest) => {
  const who = await reportActor(req, "read");
  if (who instanceof NextResponse) return who;

  const params = req.nextUrl.searchParams;
  const childId = params.get("childId");
  const status = params.get("status");
  const reportType = params.get("reportType");
  const limit = Math.min(Math.max(parseInt(params.get("limit") ?? "", 10) || 200, 1), 500);

  const sb = createServerClient();
  if (!sb) {
    const reports = demoReportList().filter((r) =>
      (!childId || r.child_id === childId) && (!status || r.status === status) && (!reportType || r.report_type === reportType));
    return NextResponse.json({ ok: true, data: reports.slice(0, limit) });
  }

  let query = sb.from("child_reports").select("*").eq("home_id", tenantHomeId());
  if (childId) query = query.eq("child_id", childId);
  if (status) query = query.eq("status", status);
  if (reportType) query = query.eq("report_type", reportType);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(limit);
  if (error) throw error;
  return NextResponse.json({ ok: true, data });
});
