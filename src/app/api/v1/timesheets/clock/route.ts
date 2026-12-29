// ══════════════════════════════════════════════════════════════════════════════
// CARA — CLOCK TIMES ENTERED BY HAND
//
// PATCH /api/v1/timesheets/clock { shift_id, clock_in, clock_out?, break_minutes?, reason }
//
// For somebody who forgot to clock in or out, or couldn't. The times are London's.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { computeOvertimeMinutes } from "@/lib/attendance/sign-in-service";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readTime, requireText, requireTime, textOf } from "@/lib/recording/read-input";
import { addDays, londonTimestamp } from "@/lib/utils";

const HALF_A_DAY = 12 * 3_600_000;

export const PATCH = saving("This clock entry", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.APPROVE_TIMESHEETS);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const { data: body } = parsed;

  const found = await dal.shifts.findById(requireText(body.shift_id, "The shift"));
  if (!found) return NextResponse.json({ error: "That shift is no longer on the rota. Please refresh the page." }, { status: 404 });
  const before = { ...found };
  if (!before.staff_id) throw new InputError("Nobody is down to work that shift. Put them on it in the Rota first.");

  const inTime = requireTime(body.clock_in, "The time they clocked in");
  const outTime = readTime(body.clock_out);
  const reason = requireText(body.reason, "The reason for entering this by hand");
  const breakMinutes = textOf(body.break_minutes) ? Number(body.break_minutes) : before.break_minutes;
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 480) throw new InputError("The break needs to be a number of minutes.");

  // Only the time of day is typed. On a night shift it may be the next morning's,
  // so take the first time the clock showed it from a given moment.
  const next = (time: string, from: number) =>
    [-1, 0, 1, 2].map((n) => Date.parse(londonTimestamp(addDays(before.date, n), time))).find((t) => t >= from) ?? NaN;
  const started = next(inTime, Date.parse(londonTimestamp(before.date, before.start_time)) - HALF_A_DAY);
  const ended = outTime ? next(outTime, started + 60_000) : null;
  if ((ended ?? started) > Date.now()) throw new InputError("Those times haven't happened yet. Please check them.");

  const clock_out_at = ended ? new Date(ended).toISOString() : null;
  const change = {
    clock_in_at: new Date(started).toISOString(), clock_out_at,
    actual_start: inTime, actual_end: outTime,
    break_minutes: breakMinutes,
    overtime_minutes: clock_out_at ? computeOvertimeMinutes(before.date, before.start_time, before.end_time, clock_out_at) : 0,
    status: ended ? "completed" as const : "in_progress" as const,
    notes: [before.notes, `Clock times entered by hand: ${reason}`].filter(Boolean).join("\n"),
  };
  const updated = await dal.shifts.update(before.id, change);
  auditFromRequest(req, { entityType: "shift", entityId: before.id, action: "update", before, after: { ...before, ...change }, performedBy: auth.userId });
  return NextResponse.json({ data: updated });
});
