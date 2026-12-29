// ══════════════════════════════════════════════════════════════════════════════
// CARA — WELFARE CHECKS (night-check rounds + per-child checks + safeguarding meta)
//
// GET  /api/v1/welfare-checks?date=&child_id=  → { data, checks, meta }
// POST /api/v1/welfare-checks                  → create a round
//
// WHY THIS ROUTE EXISTS: `useWelfareChecks` has always declared
// `{ data, checks, meta }` where meta carries total_rounds, today_rounds,
// total_checks, concerns_flagged and consecutive_days — but there was no
// /api/v1/welfare-checks route, so the request fell through to the catch-all
// dispatcher, which answers `{ data, meta: { total } }`. Every one of the five
// stat tiles on the welfare-checks page therefore read undefined and rendered a
// permanent 0 — including "concerns flagged", a safeguarding signal, which on a
// night-checks page is the number a manager most needs to be true.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { childDisplayName } from "@/lib/people/child-display-name";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, readPastDate, requireTime, textOf } from "@/lib/recording/read-input";
import type { JsonRecord } from "@/lib/supabase/recording";
import type { WelfareCheck, WelfareCheckRound } from "@/types/extended";
import { generateId, todayStr } from "@/lib/utils";

export const dynamic = "force-dynamic";


/** A check that needs a manager's eye tonight. */
function isConcern(c: WelfareCheck): boolean {
  return c.status === "concern" || c.status === "not_in_room" || Boolean(c.physical_marks_noted);
}

/**
 * Consecutive days (ending today) on which at least one round was completed —
 * the "unbroken run of night checks" an inspector asks about. Counts back from
 * today and stops at the first day with no round.
 */
function consecutiveDays(rounds: WelfareCheckRound[]): number {
  const days = new Set(rounds.map((r) => r.round_date));
  let streak = 0;
  const cursor = new Date(todayStr() + "T00:00:00Z");
  while (days.has(cursor.toISOString().slice(0, 10))) {
    streak++;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

export const GET = loading("Welfare checks", async (req: NextRequest) => {
  const { searchParams } = new URL(req.url);
  const date = searchParams.get("date");
  const childId = searchParams.get("child_id");
  const today = todayStr();

  const allRounds = await dal.welfareCheckRounds.findAll();

  // Filters narrow what is LISTED; meta always describes the whole picture, so
  // the stat tiles don't silently change meaning when a filter is applied.
  let rounds = allRounds;
  if (date) rounds = rounds.filter((r) => r.round_date === date);
  if (childId) rounds = rounds.filter((r) => (r.checks ?? []).some((c) => c.child_id === childId));

  const sorted = [...rounds].sort((a, b) =>
    `${b.round_date}_${b.round_time}`.localeCompare(`${a.round_date}_${a.round_time}`),
  );

  let checks: WelfareCheck[] = sorted.flatMap((r) => r.checks ?? []);
  if (childId) checks = checks.filter((c) => c.child_id === childId);

  const allChecks = allRounds.flatMap((r) => r.checks ?? []);

  return NextResponse.json({
    data: sorted,
    checks,
    meta: {
      total_rounds: allRounds.length,
      today_rounds: allRounds.filter((r) => r.round_date === today).length,
      total_checks: allChecks.length,
      concerns_flagged: allChecks.filter(isConcern).length,
      consecutive_days: consecutiveDays(allRounds),
    },
  });
});

const STATUSES = ["ok", "concern", "asleep", "awake", "not_in_room", "refused"] as const;

export const POST = saving("This welfare check round", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.CREATE_DAILY_LOG);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as JsonRecord;

  const date = readPastDate(body.round_date);
  const time = requireTime(body.round_time, "The time of the round");
  const now = new Date().toISOString();
  const residents = (await dal.youngPeople.findAll()).filter((c) => c.status === "current");
  const given = Array.isArray(body.children_checks) ? (body.children_checks as JsonRecord[]) : [];
  // Built from who lives here, so a round can't leave somebody out unnoticed.
  const checks = residents.map((child): WelfareCheck => {
    const name = childDisplayName(child);
    const check = given.find((c) => c.child_id === child.id);
    if (!check?.status) throw new InputError(`Please say how ${name} was.`);
    const status = readChoice(check.status, STATUSES, `answer for ${name}`);
    const concern = textOf(check.concern_details);
    if (status === "concern" && !concern) throw new InputError(`Please describe the concern about ${name}.`);
    return {
      id: generateId("wc"),
      child_id: child.id,
      staff_id: auth.userId,
      home_id: child.home_id,
      check_date: date,
      check_time: time,
      status,
      location: "", // the form doesn't ask
      mood: textOf(check.mood) || undefined,
      notes: textOf(check.notes) || undefined,
      concern_details: concern || undefined,
      physical_marks_noted: check.physical_marks_noted === true,
      marks_description: textOf(check.marks_description) || undefined,
      created_at: now,
    };
  });
  if (checks.length === 0) throw new InputError("There are no children on record to check.");

  const round = await dal.welfareCheckRounds.create({
    staff_id: auth.userId,
    round_date: date,
    round_time: time,
    shift_type: "", // the form doesn't ask
    checks,
    all_children_checked: true,
    building_secure: body.building_secure === true,
    fire_exits_clear: body.fire_exits_clear === true,
    external_doors_locked: body.external_doors_locked === true,
    alarm_set: body.alarm_set === true,
    additional_notes: textOf(body.additional_notes) || undefined,
    completed_at: now,
  });
  auditFromRequest(req, { entityType: "welfare_check_round", entityId: round.id, action: "create", performedBy: auth.userId, after: { ...round } });
  return NextResponse.json({ data: round }, { status: 201 });
});
