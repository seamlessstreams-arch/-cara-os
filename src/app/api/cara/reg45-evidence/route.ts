// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/reg45-evidence
//
// GET   — Regulation 45 evidence taken from this home's approved reports.
// PATCH — A manager accepts or rejects an item: { id, decision }.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { getReg45Evidence } from "@/lib/cara/reports/reg45-linking";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, requireText } from "@/lib/recording/read-input";
import { createServerClient } from "@/lib/supabase/server";
import { tenantHomeId } from "@/lib/supabase/tenant";

export const GET = loading("The Regulation 45 evidence", async (req: NextRequest) => {
  const who = await requirePermissionAsync(req, PERMISSIONS.MANAGE_INSPECTION);
  if (who instanceof NextResponse) return who;
  return NextResponse.json({ ok: true, data: await getReg45Evidence(tenantHomeId()) });
});

export const PATCH = saving("This decision", async (req: NextRequest) => {
  const who = await requirePermissionAsync(req, PERMISSIONS.MANAGE_INSPECTION);
  if (who instanceof NextResponse) return who;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;
  const id = requireText(body.id, "The evidence");
  const status = readChoice(body.decision, ["accept", "reject"] as const, "decision") === "accept" ? "accepted" : "rejected";

  const sb = createServerClient();
  if (!sb) return NextResponse.json({ ok: false, error: "Decisions on this evidence are not kept in the demo." }, { status: 503 });
  const { data, error } = await sb.from("regulation45_evidence_items")
    .update({ status, reviewed_by: who.userId, reviewed_at: new Date().toISOString() })
    .eq("id", id).eq("home_id", tenantHomeId()).eq("status", "suggested").select("*").maybeSingle();
  if (error) throw error;
  if (!data) throw new InputError("Somebody has already decided about this one. Please open the page again.");

  auditFromRequest(req, {
    entityType: "regulation45_evidence", entityId: id, homeId: tenantHomeId(), performedBy: who.userId,
    action: status === "accepted" ? "approve" : "reject", before: { status: "suggested" }, after: { status },
  });
  return NextResponse.json({ ok: true, data });
});
