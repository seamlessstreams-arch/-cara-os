// CARA — POST /api/v1/rota/generate
//   { from?, to?, mode?: "preview" | "publish" }
// Generate shifts in advance from staff patterns. "preview" (default) proposes
// the rota without writing; "publish" persists the proposal as real scheduled
// shifts. Already-published dates and staff on approved leave / sickness are
// skipped so the published rota reflects who is genuinely rostered.
import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db";
import { saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { planShiftGeneration } from "@/lib/rota/shift-generation";
import type { ShiftType } from "@/lib/constants";
import { readJsonBody } from "@/lib/http/read-json";
import { addDays, todayStr } from "@/lib/utils";

export const dynamic = "force-dynamic";

export const POST = saving("This rota", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_ROTA);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const { data: body } = parsed;

  const today = todayStr();
  const from = typeof body.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.from) ? body.from : today;
  const to = typeof body.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.to) ? body.to : addDays(from, 13);
  const mode = body.mode === "publish" ? "publish" : "preview";

  const [leaveRequestsList, shiftPatternsList, shiftsList, staffList, staffSicknessRecordsList] = await Promise.all([
    dal.leave.findAll(),
    dal.shiftPatterns.findAll(),
    dal.shifts.findBetween(from, to),
    dal.staff.findAll(),
    dal.staffSicknessRecords.findAll(),
  ]);

  // Days somebody is already on the rota. That includes a shift they were marked
  // absent from: their pattern must not put them back on it.
  const existingKeys = new Set(shiftsList.filter((s) => s.staff_id).map((s) => `${s.staff_id}|${s.date}`));

  // Unavailable: approved leave + sickness spanning each date (same rule as the cover view).
  const unavailable = new Set<string>();
  const mark = (staffId: string, start: string, end: string) => {
    if (!staffId || !start) return;
    let d = start < from ? from : start;
    const last = !end || end > to ? to : end;
    while (d <= last) { unavailable.add(`${staffId}|${d}`); d = addDays(d, 1); }
  };
  for (const l of leaveRequestsList ?? []) {
    if (l.status === "approved") mark(String(l.staff_id), String(l.start_date).slice(0, 10), String(l.end_date).slice(0, 10));
  }
  for (const sk of staffSicknessRecordsList ?? []) {
    mark(String(sk.staff_id), sk.date_started ? String(sk.date_started).slice(0, 10) : "", sk.date_ended ? String(sk.date_ended).slice(0, 10) : to);
  }

  const plan = planShiftGeneration({ patterns: shiftPatternsList ?? [], range: { from, to }, existingKeys, unavailable });

  const staffName = new Map<string, string>(
    (staffList ?? []).map((m) => [String(m.id), m.full_name || `${m.first_name ?? ""} ${m.last_name ?? ""}`.trim() || "Unknown"]),
  );
  const withNames = plan.candidates.map((c) => ({ ...c, staff_name: staffName.get(c.staff_id) ?? c.staff_id }));
  const byStaff = plan.by_staff.map((s) => ({ ...s, staff_name: staffName.get(s.staff_id) ?? s.staff_id })).sort((a, b) => a.staff_name.localeCompare(b.staff_name));

  let published = 0;
  if (mode === "publish") {
    const shifts = await dal.shifts.create(plan.candidates.map((c) => ({
      staff_id: c.staff_id, date: c.date, shift_type: c.shift_type as ShiftType, start_time: c.start_time, end_time: c.end_time,
      notes: "Generated from shift pattern", created_by: auth.userId,
    })));
    for (const shift of shifts) {
      auditFromRequest(req, { entityType: "shift", entityId: shift.id, action: "create", after: { ...shift }, performedBy: auth.userId });
    }
    published = shifts.length;
  }

  return NextResponse.json({
    data: {
      mode,
      range: { from, to },
      candidates: withNames,
      total: plan.total,
      published,
      skipped_existing: plan.skipped_existing,
      skipped_unavailable: plan.skipped_unavailable,
      by_staff: byStaff,
      by_date: plan.by_date,
    },
  });
});
