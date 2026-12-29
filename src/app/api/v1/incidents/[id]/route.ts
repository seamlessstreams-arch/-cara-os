import { readJsonBody } from "@/lib/http/read-json";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { requireOnShift } from "@/lib/permissions/require-on-shift";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { evaluateTransition } from "@/lib/quality-gates/quality-gate-engine";
import { saveFailure } from "@/lib/http/storage-error";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_INCIDENTS);
  if (auth instanceof NextResponse) return auth;
  const shift = await requireOnShift(req, auth);
  if (shift) return shift;

  const incident = await dal.incidents.findById(id);
  if (!incident) return NextResponse.json({ error: "Incident not found" }, { status: 404 });

  return NextResponse.json({ data: incident });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_INCIDENTS);
  if (auth instanceof NextResponse) return auth;
  const shift = await requireOnShift(req, auth); // parity with GET — off-shift general staff can't edit either
  if (shift) return shift;

  const incident = await dal.incidents.findById(id);
  if (!incident) return NextResponse.json({ error: "Incident not found" }, { status: 404 });

  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const { action, ...rest } = body;

  if (action === "oversight") {
    try {
      return NextResponse.json({ data: await dal.incidents.addOversight(id, rest.oversight_note ?? "", auth.userId) });
    } catch (err) {
      return saveFailure("This oversight note", err);
    }
  }

  // General update — strip audit fields (dal merges + stamps updated_at, dual-mode)
  const { id: _id, created_at: _c, created_by: _cb, reference: _ref, ...safe } = rest;

  // §30 Quality gate — an oversight-required incident cannot be CLOSED until
  // management oversight is recorded. Refuse the unsafe finalising transition
  // (the gate never blocks routine edits, and clears the moment oversight lands).
  if (typeof safe.status === "string") {
    const inc = incident as {
      status?: string;
      requires_oversight?: boolean;
      oversight_note?: unknown;
      oversight_by?: unknown;
      oversight_at?: unknown;
      child_id?: string;
    };
    const gate = evaluateTransition({
      recordType: "incidents",
      targetStatus: safe.status,
      incident: {
        id,
        status: inc.status ?? "",
        requires_oversight: !!inc.requires_oversight,
        has_oversight: !!(inc.oversight_note || inc.oversight_by || inc.oversight_at),
        child_id: inc.child_id,
      },
    });
    if (!gate.allowed) {
      return NextResponse.json(
        { error: "Quality gate — this transition is blocked until the required elements are recorded.", gate: gate.gate, blocks: gate.blocks },
        { status: 422 }
      );
    }
  }

  let updated;
  try {
    updated = await dal.incidents.update(id, { ...safe, updated_by: auth.userId });
  } catch (err) {
    return saveFailure("This change", err);
  }
  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Record the change: field-level before→after, in-memory always + durable
  // cs_audit_log when Supabase is on. Fire-and-forget — audit never blocks the write.
  auditFromRequest(req, {
    entityType: "incident",
    entityId: id,
    homeId: (incident as { home_id?: string }).home_id ?? null,
    action: "update",
    before: incident as unknown as Record<string, unknown>,
    after: updated as unknown as Record<string, unknown>,
    performedBy: auth.userId,
  });

  return NextResponse.json({ data: updated });
}
