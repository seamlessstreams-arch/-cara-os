// ══════════════════════════════════════════════════════════════════════════════
// CARA — SUPERVISION BULK ENDPOINT (enriched meta)
//
// Returns all supervisions with computed meta matching SupervisionListResponse:
// overdue, due_soon, scheduled, completed counts.
// Replaces catch-all which only returned meta: { total }.
//
// GET /api/v1/supervision?staff_id=...&status=...
// POST /api/v1/supervision (create new supervision)
// ══════════════════════════════════════════════════════════════════════════════

import { readJsonBody } from "@/lib/http/read-json";
import { requireFields } from "@/lib/http/require-fields";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import type { Supervision } from "@/types";
import { todayStr } from "@/lib/utils";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { loading, saving } from "@/lib/http/storage-error";

export const dynamic = "force-dynamic";


// Reads and writes go through the dual-mode dal — the supervisions table on a
// live tenant, the in-memory store in demo. This route previously used the
// store directly for BOTH: on a live tenant that meant the page listed nothing
// (the store is gated empty) and every scheduled supervision was written to an
// ephemeral store that is lost on the next cold start — a silent data loss on a
// statutory record.
export const GET = loading("Supervisions", async (req: NextRequest) => {
  const today = todayStr();
  const { searchParams } = new URL(req.url);
  const filterStaff = searchParams.get("staff_id");
  const filterStatus = searchParams.get("status");

  const allSupervisions = (await dal.supervisions.findAll()) as Supervision[];
  let list = allSupervisions;

  if (filterStaff) {
    list = list.filter((s) => s.staff_id === filterStaff);
  }
  if (filterStatus) {
    list = list.filter((s) => s.status === filterStatus);
  }

  // Sort a copy — `list` may alias the dal result.
  list = [...list].sort((a, b) => {
    if (a.status === "scheduled" && b.status !== "scheduled") return -1;
    if (a.status !== "scheduled" && b.status === "scheduled") return 1;
    return (b.scheduled_date ?? "").localeCompare(a.scheduled_date ?? "");
  });

  // ── Compute meta ────────────────────────────────────────────────────────
  const overdue = allSupervisions.filter(
    (s) => s.status === "scheduled" && s.scheduled_date < today
  ).length;

  const sevenDays = new Date(today + "T00:00:00Z");
  sevenDays.setUTCDate(sevenDays.getUTCDate() + 7);
  const sevenDaysStr = sevenDays.toISOString().slice(0, 10);

  const dueSoon = allSupervisions.filter(
    (s) => s.status === "scheduled" && s.scheduled_date >= today && s.scheduled_date <= sevenDaysStr
  ).length;

  const scheduled = allSupervisions.filter((s) => s.status === "scheduled" && s.scheduled_date >= today).length;
  const completed = allSupervisions.filter((s) => s.status === "completed").length;

  return NextResponse.json({
    data: list,
    meta: {
      total: list.length,
      overdue,
      due_soon: dueSoon,
      scheduled,
      completed,
      today,
    },
  });
});

export const POST = saving("This supervision", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_SUPERVISION);
  if (auth instanceof NextResponse) return auth;

  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const __missing = requireFields(body, ["staff_id", "scheduled_date"]);
  if (__missing) return __missing;
  const supervision = await dal.supervisions.create({ ...body, created_by: auth.userId, updated_by: auth.userId });
  auditFromRequest(req, { entityType: "supervision", entityId: supervision.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: supervision }, { status: 201 });
});
