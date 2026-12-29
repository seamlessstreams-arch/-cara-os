// ══════════════════════════════════════════════════════════════════════════════
// API — Persisted Inspection Bundles  (Milestone 43)
//
// GET  ?home_id=  → list of header rows, newest first
// POST { home_id } → builds + persists a new bundle (does NOT export it).
//                    For the combined "build + export" path use
//                    /api/v1/care-events/inspection-bundle/export.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { homeFor } from "@/lib/supabase/tenant";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import {
  buildInspectionBundle,
  persistInspectionBundle,
  listPersistedInspectionBundles,
} from "@/lib/care-events/inspection-bundle";
import { appendCaraAudit } from "@/lib/cara/cara-audit-trail";
import { readJsonBody } from "@/lib/http/read-json";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const homeId = homeFor(searchParams.get("home_id"));

  const guard = await requireCaraStudioPermission(req, {}, {
    permission: "cara.view_audit_logs",
    homeId,
    intent: "list inspection bundles",
    isSafeguardingSensitive: true,
  });
  if (!guard.ok) return guard.response;

  return NextResponse.json({ data: listPersistedInspectionBundles(homeId) });
}

export async function POST(req: NextRequest) {
  let body: { home_id?: string } = {};
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  try { body = __parsed.data; } catch { /* empty allowed */ }
  const homeId = homeFor(body.home_id);

  const guard = await requireCaraStudioPermission(
    req,
    body as Record<string, unknown>,
    {
      permission: "cara.commit_to_records",
      homeId,
      intent: "persist inspection bundle",
      isSafeguardingSensitive: true,
    },
  );
  if (!guard.ok) return guard.response;

  const bundle = buildInspectionBundle(homeId, { generatedBy: guard.actor.userId });
  persistInspectionBundle(bundle);

  appendCaraAudit({
    homeId,
    actorId: guard.actor.userId,
    actionType: "artifact_committed",
    artifactId: bundle.bundle_id,
    sourceIds: [],
    summary:
      `Inspection bundle persisted (${bundle.headline.reg44_packs_included} Reg 44 packs, ` +
      `${bundle.headline.filing_total} filings)`,
    after: { headline: bundle.headline },
  });

  return NextResponse.json({ data: bundle });
}
