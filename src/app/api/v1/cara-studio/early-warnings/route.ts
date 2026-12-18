// ══════════════════════════════════════════════════════════════════════════════
// API — Cara Early Warnings
// GET   → list warnings (filterable by status/severity)
// PATCH → acknowledge / escalate / close (RBAC: cara.approve_outputs)
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import {
  listEarlyWarnings,
  findEarlyWarningById,
  patchEarlyWarningStatus,
} from "@/lib/cara/cara-safeguarding-patterns";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import type { CaraEarlyWarning } from "@/types/cara-studio";
import { readJsonBody } from "@/lib/http/read-json";

const DEFAULT_HOME_ID = tenantHomeId();
const SEVERITY_RANK: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

// A read/write that throws is a storage failure (missing table/column, PostgREST
// error, lost connection) — surface it as 503 with the underlying code rather
// than letting it crash the route as a bare 500. Mirrors the suggested-records
// route's storageUnavailable(). `detail` carries the Postgres/PostgREST code and
// the engine's own message (no record data), so a genuine outage is diagnosable
// from the response instead of silently reading as "no warnings".
function storageUnavailable(where: string, err: unknown): NextResponse {
  const detail = err instanceof Error ? err.message : String(err);
  return NextResponse.json(
    { error: "storage_unavailable", where, detail },
    { status: 503 },
  );
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const homeId = searchParams.get("home_id") ?? DEFAULT_HOME_ID;
    const status = searchParams.get("status");
    const severity = searchParams.get("severity");

    let items: CaraEarlyWarning[] = await listEarlyWarnings(homeId);
    if (status) items = items.filter((w) => w.status === status);
    if (severity) items = items.filter((w) => w.severity === severity);

    items = items.slice().sort(
      (a, b) =>
        (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
        b.created_at.localeCompare(a.created_at),
    );

    return NextResponse.json({
      data: items,
      meta: {
        total: items.length,
        active: items.filter((w) => w.status === "active").length,
        critical: items.filter((w) => w.severity === "critical").length,
      },
    });
  } catch (err) {
    return storageUnavailable("GET", err);
  }
}

export async function PATCH(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    const __parsed = await readJsonBody(req);
    if (!__parsed.ok) return __parsed.response;
    body = __parsed.data as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  try {
    const id = typeof body.id === "string" ? body.id : null;
    const status = typeof body.status === "string" ? body.status : null;
    if (!id || !status) {
      return NextResponse.json({ error: "id and status are required" }, { status: 400 });
    }
    const ALLOWED = ["active", "acknowledged", "escalated", "closed"] as const;
    if (!ALLOWED.includes(status as (typeof ALLOWED)[number])) {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }
    const existing = await findEarlyWarningById(id);
    if (!existing) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const guard = await requireCaraStudioPermission(req, body, {
      permission: "cara.approve_outputs",
      homeId: existing.home_id,
      intent: `update early_warning ${status}`,
      isSafeguardingSensitive: true,
    });
    if (!guard.ok) return guard.response;

    const now = new Date().toISOString();
    const updated = await patchEarlyWarningStatus(id, {
      status: status as CaraEarlyWarning["status"],
      acknowledged_by:
        status === "acknowledged" || status === "escalated"
          ? guard.actor.userId
          : existing.acknowledged_by,
      acknowledged_at:
        status === "acknowledged" || status === "escalated"
          ? now
          : existing.acknowledged_at,
      closed_by: status === "closed" ? guard.actor.userId : existing.closed_by,
      closed_at: status === "closed" ? now : existing.closed_at,
      closure_note:
        typeof body.closure_note === "string"
          ? body.closure_note
          : existing.closure_note,
    });

    return NextResponse.json({ data: updated });
  } catch (err) {
    return storageUnavailable("PATCH", err);
  }
}
