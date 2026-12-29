// ══════════════════════════════════════════════════════════════════════════════
// CARA — Safe Staffing service (Phase 7)
//
// Reads the live store (Phase 3 clock-ins + on-call rota) and produces a real-time
// safe-staffing status. Pure assessment is delegated to safe-staffing.ts.
// ══════════════════════════════════════════════════════════════════════════════

import { isShiftCurrent } from "@/lib/attendance/sign-in-service";
import { db } from "@/lib/db/store";
import type { StaffMember } from "@/types";
import {
  assessStaffing, currentPeriod, getStaffingConfig,
  type StaffOnShiftLite, type SafeStaffingAssessment,
} from "./safe-staffing";

const DEFAULT_HOME = "home_oak";

export interface OnCallContact {
  name: string;
  role: string | null;
  contact_number: string | null;
  backup: string | null;
}

export interface SafeStaffingStatus {
  home_id: string;
  generated_at: string;
  assessment: SafeStaffingAssessment;
  on_shift: StaffOnShiftLite[];
  on_call: OnCallContact | null;
}

/** Active on-call contact for the moment (from the on-call rota), if any. */
function activeOnCall(_homeId: string, nowIso: string): OnCallContact | null {
  const today = nowIso.slice(0, 10);
  const shifts = (db.onCallShifts?.findAll?.() ?? []) as Array<{
    date_from?: string; date_to?: string; on_call_staff?: string; backup_staff?: string;
    contact_number?: string; role?: string;
  }>;
  const active = shifts.find(
    (s) => (s.date_from ?? "") <= today && today <= (s.date_to ?? ""),
  );
  if (!active) return null;
  return {
    name: active.on_call_staff ?? "On-call manager",
    role: active.role ?? null,
    contact_number: active.contact_number ?? null,
    backup: active.backup_staff ?? null,
  };
}

/** Build the real-time safe-staffing status for a home. `people` is who works
 *  here; a live home's in-memory staff list is empty. */
export function buildSafeStaffingStatus(
  homeId: string, nowIso: string, people: Pick<StaffMember, "id" | "full_name" | "first_name">[] = db.staff.findAll(),
): SafeStaffingStatus {
  const names = new Map(people.map((p) => [p.id, p.full_name || p.first_name]));
  const onShift: StaffOnShiftLite[] = db.shifts.findAll()
    .filter((s) => isShiftCurrent(s, nowIso) && (s.home_id ?? DEFAULT_HOME) === homeId)
    .map((s) => ({ staff_id: s.staff_id, name: names.get(s.staff_id) || "Unknown staff member", shift_type: s.shift_type }));

  const period = currentPeriod(nowIso);
  const assessment = assessStaffing(onShift, period, getStaffingConfig(homeId));

  return {
    home_id: homeId,
    generated_at: nowIso,
    assessment,
    on_shift: onShift,
    on_call: activeOnCall(homeId, nowIso),
  };
}
