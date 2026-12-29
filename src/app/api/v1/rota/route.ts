// ══════════════════════════════════════════════════════════════════════════════
// CARA — ROTA (weekly shifts + leave + staffing meta)
//
// GET   /api/v1/rota?week_start=YYYY-MM-DD  → { shifts, leave, meta }
// POST  /api/v1/rota                        → add a shift (open when nobody is chosen)
// PATCH /api/v1/rota   { id, staff_id }          put somebody on an open shift
//                      { id, absence, notes? }   mark somebody absent
//                      { publish_week: date }    confirm that week's scheduled shifts
//
// Anybody can read the rota; changing it needs MANAGE_ROTA. Everything goes
// through the dual-mode dal: the shifts and leave_requests tables on a live home,
// the in-memory store in demo.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { computeLatenessMinutes } from "@/lib/attendance/sign-in-service";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { SHIFT_TYPES } from "@/lib/constants";
import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { saving, storageFailure } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, readStaff, requireDate, requireTime, textOf } from "@/lib/recording/read-input";
import { isAbsent } from "@/lib/rota/shift-patterns";
import type { ShiftChange } from "@/lib/supabase/recording";
import { addDays, todayStr } from "@/lib/utils";
import type { LeaveRequest, Shift } from "@/types";

export const dynamic = "force-dynamic";

const GONE = "That shift is no longer on the rota. Please refresh the page.";

/** Monday of the week containing `date` — the grid is Monday-first. */
function mondayOf(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(date, weekday === 0 ? -6 : 1 - weekday);
}

const isOpen = (s: Shift) => s.is_open_shift || !s.staff_id;

export async function GET(req: NextRequest) {
  const today = todayStr();
  let weekStart: string, shifts: Shift[], leave: LeaveRequest[];
  try {
    weekStart = mondayOf(new URL(req.url).searchParams.get("week_start") || today);
    [shifts, leave] = await Promise.all([dal.shifts.findBetween(weekStart, addDays(weekStart, 6)), dal.leave.findAll()]);
  } catch (err) {
    return storageFailure("The rota", err as Error);
  }

  const working = shifts.filter((s) => !isAbsent(s));
  const workingToday = working.filter((s) => s.date === today);
  const openShifts = working.filter(isOpen);

  return NextResponse.json({
    shifts,
    leave,
    meta: {
      week_start: weekStart,
      week_end: addDays(weekStart, 6),
      on_shift_today: workingToday.filter((s) => !isOpen(s)).length,
      sleep_ins_tonight: workingToday.filter((s) => s.shift_type === "sleep_in").length,
      open_shifts: openShifts.length,
      on_leave_today: leave.filter((l) => l.status === "approved" && l.start_date <= today && l.end_date >= today).length,
      late_arrivals: workingToday.filter((s) => s.clock_in_at && computeLatenessMinutes(s.date, s.start_time, s.clock_in_at) > 0).length,
      open_shift_dates: openShifts.map((s) => ({ id: s.id, date: s.date, start: s.start_time, end: s.end_time, type: s.shift_type })),
    },
  });
}

export const POST = saving("This shift", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_ROTA);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const { data: body } = parsed;

  const [shift] = await dal.shifts.create([{
    staff_id: await readStaff(body.staff_id),
    date: requireDate(body.date ?? body.shift_date, "The date"),
    shift_type: readChoice(body.shift_type, SHIFT_TYPES, "shift type"),
    start_time: requireTime(body.start_time, "The start time"),
    end_time: requireTime(body.end_time, "The end time"),
    notes: textOf(body.notes) || null,
    created_by: auth.userId,
  }]);
  auditFromRequest(req, { entityType: "shift", entityId: shift.id, action: "create", after: { ...shift }, performedBy: auth.userId });
  return NextResponse.json({ data: shift }, { status: 201 });
});

export const PATCH = saving("This change to the rota", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_ROTA);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const { data: body } = parsed;

  if (body.publish_week) {
    const monday = mondayOf(requireDate(body.publish_week, "The week"));
    const published = await dal.shifts.publish(monday, addDays(monday, 6));
    for (const shift of published) {
      auditFromRequest(req, {
        entityType: "shift", entityId: shift.id, action: "update", performedBy: auth.userId,
        changes: { status: { old: "scheduled", new: shift.status } },
      });
    }
    return NextResponse.json({ data: { published: published.length } });
  }

  const found = await dal.shifts.findById(textOf(body.id));
  if (!found) return NextResponse.json({ error: GONE }, { status: 404 });
  const before = { ...found };
  const updated = await dal.shifts.update(before.id, body.absence ? absence(before, body) : await assignment(before, body));
  if (!updated) return NextResponse.json({ error: GONE }, { status: 404 });
  auditFromRequest(req, { entityType: "shift", entityId: before.id, action: "update", before, after: { ...updated }, performedBy: auth.userId });
  return NextResponse.json({ data: updated });
});

async function assignment(shift: Shift, body: Record<string, unknown>): Promise<ShiftChange> {
  const staffId = await readStaff(body.staff_id);
  if (!staffId) throw new InputError("Please choose the member of staff.");
  if (shift.staff_id && shift.staff_id !== staffId) throw new InputError("Somebody is already on that shift. Please refresh the page.");
  // Putting somebody on a shift does not publish it. "confirmed" is what Publish
  // sets, and the rota page reads it as "already published".
  const status = readChoice(body.status, ["scheduled", "confirmed"], "status", "scheduled");
  return { staff_id: staffId, is_open_shift: false, status };
}

const ABSENCE_REASON = { sick: "sick", emergency: "emergency", "no-show": "did not come", other: "other reason" };

function absence(shift: Shift, body: Record<string, unknown>): ShiftChange {
  if (isAbsent(shift)) throw new InputError("They are already marked as absent. Please refresh the page.");
  if (shift.clock_in_at) throw new InputError("They have clocked in to this shift, so it can't be marked as an absence.");
  const reason = readChoice(body.absence, Object.keys(ABSENCE_REASON) as (keyof typeof ABSENCE_REASON)[], "reason");
  const note = [`Absent (${ABSENCE_REASON[reason]}).`, textOf(body.notes)].filter(Boolean).join(" ");
  return { status: reason === "no-show" ? "no_show" : "cancelled", notes: [shift.notes, note].filter(Boolean).join("\n") };
}
