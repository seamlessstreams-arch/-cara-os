// CARA — Staffing cover API
//   GET  /api/v1/staffing-cover?from&to → forward cover picture
//   POST /api/v1/staffing-cover { date, period, reason, comment } → log a reason
//        for extra cover (over the norm), flipping it from "explain" to "logged"
// Published shifts UNION pattern projections (published wins), minus anyone on
// approved leave / sickness, analysed against the home staffing policy.
import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { dal } from "@/lib/db";
import { addDays, generateId, todayStr } from "@/lib/utils";
import { computeStaffingCoverFromStore } from "@/lib/rota/compute-cover";
import type { ShiftCoverNote } from "@/lib/rota/rota-seeds";
import { readJsonBody } from "@/lib/http/read-json";
import { saving, storageFailure } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const COVER_REASONS = new Set(["shadow_shift", "induction", "training", "child_plan_adjustment", "extra_support", "higher_ratio", "other"]);

/** The cover picture as it stands now, a fortnight unless told otherwise. The
 *  store→cover mapping lives in @/lib/rota/compute-cover so Ask CARA and this API
 *  share ONE rota-safety read. */
async function cover(askedFrom: unknown, askedTo: unknown): Promise<NextResponse> {
  const from = String(askedFrom || todayStr());
  const to = String(askedTo || addDays(from, 13));
  try {
    const [leaveRequests, shiftCoverNotes, shiftPatterns, shifts, staff, staffSicknessRecords, staffingPolicy] = await Promise.all([
      dal.leave.findAll(), dal.shiftCoverNotes.findAll(), dal.shiftPatterns.findAll(),
      dal.shifts.findBetween(from, to), dal.staff.findAll(), dal.staffSicknessRecords.findAll(), dal.staffingPolicy.get(),
    ]);
    const shape = { leaveRequests, shiftCoverNotes, shiftPatterns, shifts, staff, staffSicknessRecords, staffingPolicy };
    return NextResponse.json({ data: computeStaffingCoverFromStore(shape, from, to) });
  } catch (err) {
    return storageFailure("Staffing cover", err as Error);
  }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  return cover(searchParams.get("from"), searchParams.get("to"));
}

export const POST = saving("This reason", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_ROTA);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const { data: body } = parsed;

  const date = String(body.date ?? "").slice(0, 10);
  const period = body.period === "night" ? "night" : "day";
  const reason = String(body.reason ?? "");
  const comment = String(body.comment ?? "").slice(0, 500);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "A valid date (YYYY-MM-DD) is required." }, { status: 400 });
  }
  if (!COVER_REASONS.has(reason)) {
    return NextResponse.json({ error: "A recognised reason is required." }, { status: 400 });
  }

  const note: ShiftCoverNote = {
    id: generateId("covernote"),
    date,
    period,
    reason,
    comment,
    recorded_by: auth.userId,
    created_at: new Date().toISOString(),
    home_id: tenantHomeId(),
  };

  await dal.shiftCoverNotes.save(note);
  return cover(body.from, body.to);
});

// PATCH /api/v1/staffing-cover { min_day, min_night, expected_day, expected_night,
// waking_night_required, from?, to? } — update the home staffing policy
// ("updatable for need / risk") and recompute the forward picture.
export const PATCH = saving("The staffing policy", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_ROTA);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const { data: body } = parsed;

  const cur = (((await dal.staffingPolicy.get()) ?? {}));
  const intOr = (v: unknown, fallback: number) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(20, Math.max(0, n)) : fallback;
  };
  const next = {
    min_day: intOr(body.min_day, cur.min_day ?? 2),
    min_night: intOr(body.min_night, cur.min_night ?? 1),
    // The norm can't sensibly sit below the minimum — clamp up to it.
    expected_day: Math.max(intOr(body.expected_day, cur.expected_day ?? 2), intOr(body.min_day, cur.min_day ?? 2)),
    expected_night: Math.max(intOr(body.expected_night, cur.expected_night ?? 1), intOr(body.min_night, cur.min_night ?? 1)),
    waking_night_required: typeof body.waking_night_required === "boolean" ? body.waking_night_required : !!cur.waking_night_required,
  };
  await dal.staffingPolicy.set(next);
  return cover(body.from, body.to);
});
