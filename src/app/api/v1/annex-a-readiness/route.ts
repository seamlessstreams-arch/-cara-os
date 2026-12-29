import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { buildAnnexAQueue } from "@/lib/care-events/compliance-queues";
import { decideEvidence, EVIDENCE_DECISIONS } from "@/lib/care-events/manager-decisions";
import { careEventsDb } from "@/lib/db";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, requireText } from "@/lib/recording/read-input";

export const dynamic = "force-dynamic";

// GET /api/v1/annex-a-readiness?section=&decision=  → enriched queue + readiness meta
export const GET = loading("Annex A evidence", async (req: NextRequest) => {
  const sp = req.nextUrl.searchParams;
  // Live-safe: read queue + care events via careEventsDb (Supabase on live),
  // then resolve events through a pre-fetched map so the pure builder's sync
  // resolver stays sync.
  const [queue, allEvents] = await Promise.all([
    careEventsDb.annexAEvidenceQueue.findAll(),
    careEventsDb.careEvents.findAll(),
  ]);
  const byId = new Map(allEvents.map((e) => [e.id, e]));
  const result = buildAnnexAQueue(
    queue,
    (id) => byId.get(id),
    { section: sp.get("section"), decision: sp.get("decision") },
  );
  return NextResponse.json(result);
});

// PATCH /api/v1/annex-a-readiness  → record a manager decision on a queue item
export const PATCH = saving("This decision", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_INSPECTION);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const itemId = requireText(body.id, "The evidence item");
  const decision = readChoice(body.manager_decision, EVIDENCE_DECISIONS, "decision");
  const decided = await decideEvidence("annex_a", itemId, auth.userId, {
    decision,
    approvedText: decision === "approved" ? requireText(body.manager_approved_text, "The approved wording") : null,
    notes: null,
  });
  if (!decided) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(decided);
});
