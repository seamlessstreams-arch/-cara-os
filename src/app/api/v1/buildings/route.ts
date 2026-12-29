import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { processBuildingCheckFail } from "@/lib/db/linked-updates";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, readDueDate, readPastDate, requireText, textOf } from "@/lib/recording/read-input";
import { staffName } from "@/lib/staffing/staff-name";
import { formatDate, todayStr } from "@/lib/utils";
import type { BuildingCheck } from "@/types/extended";

export const dynamic = "force-dynamic";

const wasDone = (check: BuildingCheck) => check.status === "completed" || check.status === "failed";

// GET /api/v1/buildings → everything the Building & H&S screen shows.
export const GET = loading("Building checks", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_BUILDINGS);
  if (auth instanceof NextResponse) return auth;

  const [buildings, saved] = await Promise.all([dal.buildings.findAll(), dal.buildingChecks.findAll()]);
  const checks = [...saved].sort((a, b) => (b.check_date ?? "").localeCompare(a.check_date ?? ""));
  // A check stops being owed once a later one of the same kind has been done.
  const owed = (check: BuildingCheck) =>
    !checks.some((later) => later.check_type === check.check_type && wasDone(later) && later.check_date > check.check_date);
  const overdue = checks.filter((c) => c.status === "overdue" && owed(c));
  const due = [...checks.filter((c) => c.status === "due" && owed(c)), ...overdue];
  const failed = checks.filter((c) => c.status === "failed");
  return NextResponse.json({
    data: {
      buildings, checks, due, overdue, failed,
      summary: {
        total_checks: checks.length, due: due.length, overdue: overdue.length, failed: failed.length,
        passed: checks.filter((c) => c.result === "pass").length,
      },
    },
  });
});

// POST /api/v1/buildings → a check somebody has just done. Open to everyone who
// can see the screen: walking round the home is not a manager's job alone.
export const POST = saving("This check", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_BUILDINGS);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const result = readChoice(body.result, ["pass", "fail", "advisory"] as const, "result");
  const problem = result === "pass" ? null : {
    level: readChoice(body.risk_level, ["low", "medium", "high", "critical"] as const, "risk level"),
    action: requireText(body.action_required, "A note of what needs doing"),
  };
  const buildings = await dal.buildings.findAll();
  const check = await dal.buildingChecks.create({
    building_id: (buildings.find((b) => b.id === body.building_id) ?? buildings[0])?.id,
    check_type: requireText(body.check_type, "The type of check") as BuildingCheck["check_type"],
    area: requireText(body.area, "The area"),
    check_date: readPastDate(body.check_date),
    responsible_person: auth.userId,
    // "failed" until somebody has put it right.
    status: result === "fail" ? "failed" : "completed",
    result,
    risk_level: problem?.level ?? null,
    notes: textOf(body.notes) || null,
    action_required: problem?.action ?? null,
    action_due: problem && readDueDate(body.action_due),
    manager_oversight: false,
  });
  auditFromRequest(req, {
    entityType: "building_check", entityId: check.id, action: "create", performedBy: auth.userId,
    metadata: { check_type: check.check_type, result },
  });
  const linked = problem && result !== "pass"
    ? await processBuildingCheckFail(check.id, result, check.check_type, check.area, problem.level, problem.action, auth.userId)
    : null;
  return NextResponse.json({ data: check, linked_updates: linked?.updated ?? [], not_updated: linked?.failed ?? [] }, { status: 201 });
});

// PATCH /api/v1/buildings { check_id, action: "resolve" } → the problem has been put right.
export const PATCH = saving("This change", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_BUILDINGS);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  if (parsed.data.action !== "resolve") throw new InputError("Cara doesn't know what to change about this check.");

  const id = textOf(parsed.data.check_id);
  const check = await dal.buildingChecks.resolve(id, `Marked as put right by ${await staffName(auth.userId)} on ${formatDate(todayStr())}.`);
  if (!check) return NextResponse.json({ error: "This has already been marked as put right, or no longer exists. Please refresh the page." }, { status: 404 });
  auditFromRequest(req, {
    entityType: "building_check", entityId: id, action: "sign_off", performedBy: auth.userId,
    changes: { status: { old: "failed", new: "completed" } },
  });
  return NextResponse.json({ data: check });
});
