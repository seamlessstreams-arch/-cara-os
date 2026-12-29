import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { buildReg45Queue } from "@/lib/care-events/compliance-queues";
import { decideEvidence, EVIDENCE_DECISIONS } from "@/lib/care-events/manager-decisions";
import { careEventsDb } from "@/lib/db";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, requireText, textOf } from "@/lib/recording/read-input";

export const dynamic = "force-dynamic";

// GET /api/v1/reg45-evidence?decision=&theme=  → enriched queue + counts
export const GET = loading("Regulation 45 evidence", async (req: NextRequest) => {
  const sp = req.nextUrl.searchParams;
  // Live-safe via careEventsDb; events pre-fetched into a map for the sync resolver.
  const [queue, allEvents] = await Promise.all([
    careEventsDb.reg45EvidenceQueue.findAll(),
    careEventsDb.careEvents.findAll(),
  ]);
  const byId = new Map(allEvents.map((e) => [e.id, e]));
  const result = buildReg45Queue(
    queue,
    (id) => byId.get(id),
    { decision: sp.get("decision"), theme: sp.get("theme") },
  );
  return NextResponse.json(result);
});

// PATCH /api/v1/reg45-evidence  → record a manager decision on a queue item
export const PATCH = saving("This decision", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_INSPECTION);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const itemId = requireText(body.id, "The evidence item");
  const decision = readChoice(body.manager_decision, EVIDENCE_DECISIONS, "decision");
  const decided = await decideEvidence("reg45", itemId, auth.userId, {
    decision,
    approvedText: decision === "approved" ? requireText(body.manager_approved_text, "The approved wording") : null,
    notes: textOf(body.review_notes) || null,
  });
  if (!decided) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(decided);
});
