// ══════════════════════════════════════════════════════════════════════════════
// CARA — CLOCKING IN AND OUT (server only)
//
// On a live home the shifts table is the record of who is on shift. The checks
// that ask "is this person on shift?" are synchronous and look in memory, which
// is empty each time the app restarts, so a request that depends on the answer
// first copies the current shifts in from the table. The demo has no table: its
// shifts are the ones in memory.
// ══════════════════════════════════════════════════════════════════════════════

import {
  clockIn, clockOut, type ClockInOptions, type ClockInResult, type ClockOutResult,
} from "@/lib/attendance/sign-in-service";
import { getStore } from "@/lib/db/store";
import { writeAuditLog } from "@/lib/supabase/audit";
import { logRecordingFailure, readShifts, saveClocking } from "@/lib/supabase/recording";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { persistSignInVerification } from "@/lib/supabase/workforce";
import { daysFromNow, todayStr } from "@/lib/utils";
import type { Shift } from "@/types";

/** Yesterday's too, because a night shift is filed under the day it began.
 *  Throws when they can't be read: that is not the same as nobody being here. */
export async function loadCurrentShifts(): Promise<void> {
  if (!isSupabaseEnabled()) return;
  getStore().shifts = await readShifts(daysFromNow(-1), todayStr());
}

export async function recordClockIn(staffId: string, now: string, options: ClockInOptions): Promise<ClockInResult> {
  return inTurn(staffId, async () => {
    await loadCurrentShifts();
    const result = clockIn(staffId, now, options);
    if (result.already_on_shift) return result;
    await store(result.shift, result.created_adhoc);
    if (result.verification) {
      const { error } = await persistSignInVerification(result.verification);
      if (error) logRecordingFailure("how a clock-in was verified", error);
    }
    audit(result.shift, {
      event: "clock_in", clock_in_at: now, late_minutes: result.late_minutes, adhoc: result.created_adhoc,
      ...(result.presence && { presence_method: result.presence.method, presence_verified: result.presence.verified }),
    });
    return result;
  });
}

export async function recordClockOut(staffId: string, now: string, options: { note?: string }): Promise<ClockOutResult> {
  return inTurn(staffId, async () => {
    await loadCurrentShifts();
    const result = clockOut(staffId, now, options);
    if (!result.shift) return result;
    await store(result.shift, false);
    audit(result.shift, {
      event: "clock_out", clock_out_at: now, duration_minutes: result.duration_minutes, overtime_minutes: result.overtime_minutes,
    });
    return result;
  });
}

async function store(shift: Shift, isNew: boolean): Promise<void> {
  if (!isSupabaseEnabled()) return;
  try {
    await saveClocking(shift, isNew);
  } catch (err) {
    // Memory must not say they are on shift when the record says they aren't.
    getStore().shifts = getStore().shifts.filter((s) => s.id !== shift.id);
    throw err;
  }
}

function audit(shift: Shift, changes: Record<string, unknown>): void {
  void writeAuditLog({
    home_id: tenantHomeId(), entity_type: "attendance.shift_sign_in", entity_id: shift.id,
    action: "update", changes, performed_by: shift.staff_id,
  });
}

/** One at a time for each person, so a double tap can't start two shifts. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(staffId: string, act: () => Promise<T>): Promise<T> {
  const mine = (turns.get(staffId) ?? Promise.resolve()).then(act);
  turns.set(staffId, mine.catch(() => undefined));
  return mine;
}
