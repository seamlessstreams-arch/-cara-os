import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { careEventsDb } from "@/lib/db";
import { dal } from "@/lib/db/dal";
import { loading } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import type { ChildDailySummary } from "@/types/care-events";

export const dynamic = "force-dynamic";

// GET /api/v1/child-daily-summaries?child_id=&date=&from_date=&to_date= → newest day
// first, each with the child and the care events it was written from.
export const GET = loading("Child daily summaries", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_DAILY_LOG);
  if (auth instanceof NextResponse) return auth;
  const params = req.nextUrl.searchParams;
  const childId = params.get("child_id");
  const date = params.get("date");
  const from = date ?? params.get("from_date");
  const to = date ?? params.get("to_date");

  const [saved, events, children] = await Promise.all([
    childId ? careEventsDb.childDailySummaries.findByChild(childId) : careEventsDb.childDailySummaries.findAll(),
    careEventsDb.careEvents.findCurrent(), dal.youngPeople.findAll(),
  ]);
  const childById = new Map(children.map((child) => [child.id, child]));
  const summaries = saved
    .filter((s) => (!from || s.summary_date >= from) && (!to || s.summary_date <= to))
    .sort((a, b) => b.summary_date.localeCompare(a.summary_date))
    .map((summary) => {
      const child = childById.get(summary.child_id);
      return {
        ...summary,
        child: child ? { id: child.id, name: `${child.first_name} ${child.last_name}`, date_of_birth: child.date_of_birth } : null,
        care_events: events
          .filter((event) => event.child_id === summary.child_id && event.event_date === summary.summary_date)
          .map(({ id, title, category, status, mood_score, is_significant, event_time }) =>
            ({ id, title, category, status, mood_score, is_significant, event_time })),
      };
    });

  const total = (field: "event_count" | "significant_count") => summaries.reduce((sum, s: ChildDailySummary) => sum + s[field], 0);
  return NextResponse.json({
    summaries,
    meta: {
      total: summaries.length,
      children_count: new Set(summaries.map((s) => s.child_id)).size,
      dates_count: new Set(summaries.map((s) => s.summary_date)).size,
      significant_events: total("significant_count"),
      total_events: total("event_count"),
      require_followup: summaries.filter((s) => s.requires_followup).length,
    },
  });
});
