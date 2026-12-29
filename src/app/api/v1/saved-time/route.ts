import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { careEventsDb } from "@/lib/db";
import { dal } from "@/lib/db/dal";
import { loading } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { londonDateStr } from "@/lib/utils";
import type { SavedTimeMetric } from "@/types/care-events";

export const dynamic = "force-dynamic";

/** An assumed average staff cost, so the figure on screen is only ever an estimate. */
const POUNDS_PER_HOUR = 14;

function totalsBy(metrics: SavedTimeMetric[], keyOf: (metric: SavedTimeMetric) => string) {
  const totals: Record<string, { minutes: number; count: number }> = {};
  for (const metric of metrics) {
    const total = (totals[keyOf(metric)] ??= { minutes: 0, count: 0 });
    total.minutes += metric.minutes_saved;
    total.count += 1;
  }
  return totals;
}

// GET /api/v1/saved-time?staff_id=&route_type=&from_date=&to_date= → the time care
// events saved by filling in the records that follow from them.
export const GET = loading("Time saved", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_REPORTS);
  if (auth instanceof NextResponse) return auth;
  const params = req.nextUrl.searchParams;
  const staffId = params.get("staff_id");
  const routeType = params.get("route_type");
  const from = params.get("from_date");
  const to = params.get("to_date");

  const [saved, events, staff] = await Promise.all([
    dal.savedTimeMetrics.findAll(), careEventsDb.careEvents.findAll(), dal.staff.findAll(),
  ]);
  const dayOf = (metric: SavedTimeMetric) => londonDateStr(new Date(metric.recorded_at));
  const metrics = saved.filter((m) => (!staffId || m.staff_id === staffId) && (!routeType || m.route_type === routeType)
    && (!from || dayOf(m) >= from) && (!to || dayOf(m) <= to));

  const total_minutes = metrics.reduce((sum, m) => sum + m.minutes_saved, 0);
  const total_hours = Math.round((total_minutes / 60) * 10) / 10;
  const eventById = new Map(events.map((event) => [event.id, event]));
  const nameOf = new Map(staff.map((person) => [person.id, `${person.first_name} ${person.last_name}`]));
  return NextResponse.json({
    metrics: [...metrics].sort((a, b) => b.minutes_saved - a.minutes_saved).slice(0, 50).map((m) => {
      const event = eventById.get(m.care_event_id);
      return {
        ...m,
        care_event: event ? { id: event.id, title: event.title, category: event.category, event_date: event.event_date } : null,
      };
    }),
    meta: {
      total_minutes,
      total_hours,
      total_entries: metrics.length,
      by_route: totalsBy(metrics, (m) => m.route_type),
      by_staff: Object.fromEntries(Object.entries(totalsBy(metrics, (m) => m.staff_id))
        .map(([id, total]) => [id, { ...total, name: nameOf.get(id) ?? id }])),
      daily: Object.entries(totalsBy(metrics, dayOf)).map(([date, { minutes }]) => ({ date, minutes }))
        .sort((a, b) => a.date.localeCompare(b.date)).slice(-30),
      estimated_value_gbp: Math.round(total_hours * POUNDS_PER_HOUR * 100) / 100,
    },
  });
});
