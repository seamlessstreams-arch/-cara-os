import { readJsonBody } from "@/lib/http/read-json";
import { homeFor } from "@/lib/supabase/tenant";
import { loading, saving } from "@/lib/http/storage-error";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { readAppraisal } from "@/lib/recording/workforce";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
export const GET = loading("Appraisals", async (req: NextRequest) => {
  const { searchParams } = new URL(req.url);
  const staffId = searchParams.get("staff_id");
  const status = searchParams.get("status");

  let results = await dal.appraisals.findAll();
  if (staffId) results = await dal.appraisals.findByStaff(staffId);
  if (status) results = results.filter((a) => a.status === status);

  const sorted = results.sort((a, b) => (b.appraisal_date ?? "").localeCompare(a.appraisal_date ?? ""));

  const completed = results.filter((a) => a.status === "completed");
  const overdue   = results.filter((a) => a.status === "overdue");
  const scheduled = results.filter((a) => a.status === "scheduled");

  // Rating distribution (completed only)
  const ratingCounts: Record<string, number> = { outstanding: 0, good: 0, requires_improvement: 0, inadequate: 0 };
  completed.forEach((a) => {
    if (a.overall_rating) ratingCounts[a.overall_rating] = (ratingCounts[a.overall_rating] ?? 0) + 1;
  });

  // Team average competency scores
  const domainTotals: Record<string, { sum: number; count: number }> = {};
  completed.forEach((a) => {
    Object.entries(a.competency_scores ?? {}).forEach(([domain, score]) => {
      if (typeof score === "number" && score > 0) {
        if (!domainTotals[domain]) domainTotals[domain] = { sum: 0, count: 0 };
        domainTotals[domain].sum += score;
        domainTotals[domain].count++;
      }
    });
  });
  const teamAvgScores: Record<string, number> = {};
  Object.entries(domainTotals).forEach(([domain, { sum, count }]) => {
    teamAvgScores[domain] = Math.round((sum / count) * 10) / 10;
  });

  // Per-staff summary
  const staffIds = [...new Set(results.map((a) => a.staff_id))];
  const perStaff = staffIds.map((sid) => {
    const staffAppraisals = results.filter((a) => a.staff_id === sid);
    const lastCompleted = staffAppraisals.find((a) => a.status === "completed");
    const nextScheduled = staffAppraisals.find((a) => a.status === "scheduled");
    const hasOverdue    = staffAppraisals.some((a) => a.status === "overdue");
    return {
      staff_id: sid,
      total: staffAppraisals.length,
      last_completed_date: lastCompleted?.appraisal_date ?? null,
      last_rating: lastCompleted?.overall_rating ?? null,
      next_scheduled: nextScheduled?.appraisal_date ?? null,
      next_review_date: lastCompleted?.next_review_date ?? null,
      has_overdue: hasOverdue,
    };
  });

  return NextResponse.json({
    data: sorted,
    meta: {
      total: results.length,
      overdue: overdue.length,
      completed: completed.length,
      scheduled: scheduled.length,
      in_progress: results.filter((a) => a.status === "in_progress").length,
      rating_counts: ratingCounts,
      team_avg_scores: teamAvgScores,
      per_staff: perStaff,
    },
  });
});

export const POST = saving("This appraisal", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_SUPERVISION);
  if (auth instanceof NextResponse) return auth;
  const sent = await readJsonBody(req);
  if (!sent.ok) return sent.response;
  const appraisal = await dal.appraisals.create({
    ...(await readAppraisal(sent.data, auth.userId)),
    home_id: homeFor(sent.data.home_id),
  });
  auditFromRequest(req, { entityType: "appraisal", entityId: appraisal.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: appraisal }, { status: 201 });
});
