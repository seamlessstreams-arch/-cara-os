// ══════════════════════════════════════════════════════════════════════════════
// CARA — Staffing cover: store → StaffingCoverResult (shared mapper)
//
// Extracted from /api/v1/staffing-cover so the SAME rota-safety read powers the
// API, Ask CARA and any future consumer — one mapper, one answer. Published
// shifts UNION pattern projections (published wins), minus anyone on approved
// leave / sickness, analysed against the home staffing policy.
// ══════════════════════════════════════════════════════════════════════════════

import { expandPatterns, isAbsent, shiftTypeToPeriod } from "@/lib/rota/shift-patterns";
import { analyseStaffingCover, type CoverAssignment, type CoverReasonNote, type StaffingCoverResult } from "@/lib/rota/staffing-cover-engine";
import type { getStore } from "@/lib/db/store";
import { addDays, todayStr } from "@/lib/utils";

/** Compute the forward cover picture from the live store for a date range. */
export function computeStaffingCoverFromStore(store: Pick<ReturnType<typeof getStore>, "leaveRequests" | "shiftCoverNotes" | "shiftPatterns" | "shifts" | "staff" | "staffSicknessRecords" | "staffingPolicy">, from: string, to: string): StaffingCoverResult & { policy: unknown; projected_count: number } {
  const today = todayStr();
  const inRange = (d: string) => d >= from && d <= to;

  // ── Published shifts in range ──
  // Somebody marked absent isn't cover, and their usual pattern must not put them back.
  const realShifts = (store.shifts ?? []).filter((s) => inRange(String(s.date).slice(0, 10)));
  const realKey = new Set(realShifts.map((s) => `${s.staff_id}|${String(s.date).slice(0, 10)}`));
  const assignments: CoverAssignment[] = realShifts.filter((s) => !isAbsent(s)).map((s) => ({
    date: String(s.date).slice(0, 10),
    period: shiftTypeToPeriod(String(s.shift_type)),
    staff_id: String(s.staff_id ?? ""),
    shift_type: String(s.shift_type),
    is_open: !!s.is_open_shift || !s.staff_id,
  }));

  // ── Pattern projections where no shift is published for that staff+date ──
  let projected = 0;
  for (const occ of expandPatterns(store.shiftPatterns ?? [], { from, to })) {
    if (realKey.has(`${occ.staff_id}|${occ.date}`)) continue;
    assignments.push({ date: occ.date, period: shiftTypeToPeriod(occ.shift_type), staff_id: occ.staff_id, shift_type: occ.shift_type, is_open: false });
    projected += 1;
  }

  // ── Unavailable: approved leave + sickness spanning each date ──
  const unavailable = new Set<string>();
  const mark = (staffId: string, start: string, end: string) => {
    if (!staffId || !start) return;
    let d = start < from ? from : start;
    const last = !end || end > to ? to : end;
    while (d <= last) { unavailable.add(`${staffId}|${d}`); d = addDays(d, 1); }
  };
  for (const l of store.leaveRequests ?? []) {
    if (l.status === "approved") mark(String(l.staff_id), String(l.start_date).slice(0, 10), String(l.end_date).slice(0, 10));
  }
  for (const sk of store.staffSicknessRecords ?? []) {
    mark(String(sk.staff_id), sk.date_started ? String(sk.date_started).slice(0, 10) : "", sk.date_ended ? String(sk.date_ended).slice(0, 10) : to);
  }

  const coverNotes: CoverReasonNote[] = (store.shiftCoverNotes ?? []).map((n) => ({
    date: String(n.date).slice(0, 10),
    period: n.period,
    reason: String(n.reason),
    comment: String(n.comment ?? ""),
  }));

  const staffName = new Map<string, string>(
    (store.staff ?? []).map((m) => [String(m.id), m.full_name || `${m.first_name ?? ""} ${m.last_name ?? ""}`.trim() || "Unknown"]),
  );

  const result = analyseStaffingCover({
    today,
    range: { from, to },
    assignments,
    unavailable,
    policy: store.staffingPolicy,
    coverNotes,
    resolveStaff: (id) => staffName.get(id) ?? null,
  });

  return { ...result, policy: store.staffingPolicy, projected_count: projected };
}
