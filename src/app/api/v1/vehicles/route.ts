import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { processVehicleDefect } from "@/lib/db/linked-updates";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, readPastDate, requireText, textOf } from "@/lib/recording/read-input";
import { addDays, formatDate, todayStr } from "@/lib/utils";
import type { Vehicle } from "@/types/extended";

export const dynamic = "force-dynamic";

const CHECKED = ["tyres", "lights", "brakes", "mirrors", "fluids", "wipers", "cleanliness"] as const;
const RESULTS = ["pass", "advisory", "fail"] as const; // least serious first

function complianceAlerts(vehicles: Vehicle[]): string[] {
  const today = todayStr();
  const soon = addDays(today, 30);
  return vehicles.flatMap(({ registration, mot_expiry, insurance_expiry, tax_expiry }) =>
    ([["MOT", mot_expiry], ["Insurance", insurance_expiry], ["Road tax", tax_expiry]] as const).flatMap(([what, expires]) => {
      if (!expires || expires > soon) return [];
      return expires < today ? `${what.toUpperCase()} EXPIRED: ${registration}` : `${what} runs out soon: ${registration} (${formatDate(expires)})`;
    }));
}

// GET /api/v1/vehicles → everything the Vehicles screen shows.
export const GET = loading("Vehicle records", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_VEHICLES);
  if (auth instanceof NextResponse) return auth;

  const [vehicles, saved] = await Promise.all([dal.vehicles.findAll(), dal.vehicleChecks.findAll()]);
  // Two checks on one day: the one logged last is the one that counts.
  const checks = [...saved].sort((a, b) =>
    (b.check_date ?? "").localeCompare(a.check_date ?? "") || b.created_at.localeCompare(a.created_at));
  // A defect stays open until the same vehicle passes a later check.
  const defects = checks.filter((c, i) => c.overall_result !== "pass"
    && !checks.slice(0, i).some((later) => later.vehicle_id === c.vehicle_id && later.overall_result === "pass"));
  const alerts = complianceAlerts(vehicles);
  return NextResponse.json({
    data: {
      vehicles: vehicles.map((v) => ({ ...v, latest_check: checks.find((c) => c.vehicle_id === v.id) ?? null })),
      checks, defects, alerts,
    },
    meta: {
      total: vehicles.length,
      available: vehicles.filter((v) => v.status === "available").length,
      restricted: vehicles.filter((v) => v.status === "restricted").length,
      defects: defects.length,
      compliance_alerts: alerts.length,
    },
  });
});

function readMileage(value: unknown): number | null {
  if (value === "" || value === null || value === undefined) return null;
  const miles = Number(value);
  if (!Number.isFinite(miles) || miles < 0) throw new InputError("Please check the mileage.");
  return miles;
}

// POST /api/v1/vehicles { resource: "check", … } → a check before driving. Open to
// everyone who can see the screen, because whoever is driving does it.
export const POST = saving("This vehicle check", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_VEHICLES);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  if (body.resource !== "check") throw new InputError("Only vehicle checks can be recorded here.");

  const vehicle = await dal.vehicles.findById(textOf(body.vehicle_id));
  if (!vehicle) throw new InputError("Please choose the vehicle.");
  const parts = Object.fromEntries(CHECKED.map((part) => [part, readChoice(body[part], RESULTS, `result for the ${part}`)])) as
    Record<(typeof CHECKED)[number], (typeof RESULTS)[number]>;
  const overall_result = RESULTS[Math.max(...CHECKED.map((part) => RESULTS.indexOf(parts[part])))];
  const defects = textOf(body.defects) || null;
  const check = await dal.vehicleChecks.create({
    ...parts, overall_result, defects, vehicle_id: vehicle.id, check_type: "daily_safety",
    check_date: readPastDate(body.check_date), driver: requireText(body.driver, "The driver's name"),
    mileage_start: readMileage(body.mileage_start), mileage_end: readMileage(body.mileage_end),
    fuel_level: textOf(body.fuel_level) || null, notes: textOf(body.notes) || null,
  });
  auditFromRequest(req, {
    entityType: "vehicle_check", entityId: check.id, action: "create", performedBy: auth.userId,
    metadata: { vehicle_id: vehicle.id, overall_result },
  });
  const found = CHECKED.filter((part) => parts[part] !== "pass").map((part) => `${part} (${parts[part]})`).join(", ");
  const linked = overall_result === "pass" ? null : await processVehicleDefect(
    check.id, vehicle, defects ? `${defects}\nMarked: ${found}.` : `Marked: ${found}.`, overall_result, auth.userId);
  return NextResponse.json({ data: check, linked_updates: linked?.updated ?? [], not_updated: linked?.failed ?? [] }, { status: 201 });
});

// PATCH /api/v1/vehicles { vehicle_id, status: "available" } → safe to drive again.
export const PATCH = saving("This change", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_VEHICLES);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;

  const status = readChoice(parsed.data.status, ["available"] as const, "status");
  const before = await dal.vehicles.findById(textOf(parsed.data.vehicle_id));
  const wasStatus = before?.status;
  const vehicle = before && (await dal.vehicles.setStatus(before.id, status));
  if (!vehicle) return NextResponse.json({ error: "Vehicle not found" }, { status: 404 });
  auditFromRequest(req, {
    entityType: "vehicle", entityId: vehicle.id, action: "update", performedBy: auth.userId,
    changes: { status: { old: wasStatus, new: status } },
  });
  return NextResponse.json({ data: vehicle });
});
