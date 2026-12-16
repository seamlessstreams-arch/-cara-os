// ══════════════════════════════════════════════════════════════════════════════
// API — Cara Suggested Records (Commit Queue)
//
// GET    → list suggestions for a home (optional ?status=)
// GET ?committed=1 → list committed records for a home
// POST   → propose a new suggestion (RBAC: cara.generate_drafts)
// PATCH  → routes via body.action:
//   - "edit"    → cara.rewrite           (refuses if not pending)
//   - "reject"  → cara.reject_outputs    (refuses if not pending)
//   - "commit"  → cara.commit_to_records (sensitive types also flagged)
//
// On a live tenant the queue is persisted (cara_suggested_records /
// cara_committed_records); a storage failure surfaces as 503 rather than an
// empty list, so a missing table or RLS fault is never read as "0 suggestions".
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { requireCaraStudioPermission } from "@/lib/cara/cara-studio-guard";
import {
  proposeSuggestedRecord,
  editSuggestedRecord,
  rejectSuggestedRecord,
  commitSuggestedRecord,
  loadSuggestedRecords,
  loadCommittedRecords,
  getSuggestedRecordById,
  isSafeguardingSensitiveRecordType,
} from "@/lib/cara/cara-suggested-records";
import { appendCaraAudit } from "@/lib/cara/cara-audit-trail";
import type {
  CaraSuggestedRecordStatus,
  CaraSuggestedRecordType,
  CaraSuggestedSourceRef,
} from "@/types/cara-studio";
import { readJsonBody } from "@/lib/http/read-json";

const DEFAULT_HOME_ID = tenantHomeId();

const VALID_TYPES: CaraSuggestedRecordType[] = [
  "daily_log_summary",
  "reflection",
  "keywork_summary",
  "behaviour_note",
  "risk_update",
  "care_plan_update",
  "incident_summary",
];

const VALID_STATUSES: CaraSuggestedRecordStatus[] = [
  "pending",
  "committed",
  "rejected",
  "superseded",
];

function storageUnavailable(where: string, err: unknown): NextResponse {
  console.error(`[cara-studio/suggested-records] ${where} live error:`, err);
  return NextResponse.json(
    { error: "Suggested-records storage is unavailable", storage_unavailable: true },
    { status: 503 },
  );
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const homeId = searchParams.get("home_id") ?? DEFAULT_HOME_ID;
  try {
    if (searchParams.get("committed") === "1") {
      return NextResponse.json({ data: await loadCommittedRecords(homeId) });
    }
    const statusParam = searchParams.get("status");
    const status = VALID_STATUSES.includes(statusParam as CaraSuggestedRecordStatus)
      ? (statusParam as CaraSuggestedRecordStatus)
      : undefined;
    return NextResponse.json({ data: await loadSuggestedRecords(homeId, status) });
  } catch (err) {
    return storageUnavailable("GET", err);
  }
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    const __parsed2 = await readJsonBody(req);
    if (!__parsed2.ok) return __parsed2.response;
    body = __parsed2.data as Record<string, unknown>;
  } catch {
    body = {};
  }

  const homeId = typeof body.home_id === "string" ? body.home_id : DEFAULT_HOME_ID;
  const recordType = body.record_type as CaraSuggestedRecordType | undefined;
  if (!recordType || !VALID_TYPES.includes(recordType)) {
    return NextResponse.json({ error: "record_type is required" }, { status: 400 });
  }
  if (typeof body.suggested_title !== "string" || typeof body.suggested_body !== "string") {
    return NextResponse.json(
      { error: "suggested_title and suggested_body are required" },
      { status: 400 },
    );
  }

  const guard = await requireCaraStudioPermission(req, body, {
    permission: "cara.generate_drafts",
    homeId,
    intent: `propose suggested_record:${recordType}`,
  });
  if (!guard.ok) return guard.response;

  const sourceEvidence = Array.isArray(body.source_evidence)
    ? (body.source_evidence as CaraSuggestedSourceRef[])
    : [];
  const suggestedFields =
    body.suggested_fields && typeof body.suggested_fields === "object"
      ? (body.suggested_fields as Record<string, string | number | boolean | null>)
      : undefined;

  try {
    const rec = await proposeSuggestedRecord({
      homeId,
      childId: typeof body.child_id === "string" ? body.child_id : null,
      recordType,
      suggestedTitle: body.suggested_title,
      suggestedBody: body.suggested_body,
      suggestedFields,
      sourceEvidence,
      generatedBy: guard.actor.userId,
      targetLabel: typeof body.target_label === "string" ? body.target_label : undefined,
    });
    appendCaraAudit({
      homeId,
      actorId: guard.actor.userId,
      actionType: "artifact_generated",
      artifactId: rec.id,
      summary: `Suggested ${recordType}: ${rec.suggested_title}`,
      after: { status: rec.status, target_label: rec.target_label },
    });
    return NextResponse.json({ data: rec }, { status: 201 });
  } catch (err) {
    return storageUnavailable("POST", err);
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

  const id = typeof body.id === "string" ? body.id : null;
  const action = typeof body.action === "string" ? body.action : null;
  if (!id || !action) {
    return NextResponse.json({ error: "id and action are required" }, { status: 400 });
  }

  try {
    const existing = await getSuggestedRecordById(id);
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (existing.status !== "pending") {
      return NextResponse.json(
        { error: `Suggestion is ${existing.status}; no further changes allowed` },
        { status: 409 },
      );
    }

    const note = typeof body.note === "string" ? body.note : null;

    if (action === "edit") {
      const guard = await requireCaraStudioPermission(req, body, {
        permission: "cara.rewrite",
        homeId: existing.home_id,
        childId: existing.child_id,
        intent: "edit suggested_record",
      });
      if (!guard.ok) return guard.response;
      const suggestedFields =
        body.suggested_fields && typeof body.suggested_fields === "object"
          ? (body.suggested_fields as Record<string, string | number | boolean | null>)
          : undefined;
      const updated = await editSuggestedRecord(id, {
        suggestedTitle:
          typeof body.suggested_title === "string" ? body.suggested_title : undefined,
        suggestedBody:
          typeof body.suggested_body === "string" ? body.suggested_body : undefined,
        suggestedFields,
      });
      appendCaraAudit({
        homeId: existing.home_id,
        actorId: guard.actor.userId,
        actionType: "artifact_edited",
        artifactId: id,
        summary: `Edited suggested ${existing.record_type}`,
        before: { title: existing.suggested_title, body: existing.suggested_body },
        after: updated
          ? { title: updated.suggested_title, edits_count: updated.edits_count }
          : null,
      });
      return NextResponse.json({ data: updated });
    }

    if (action === "reject") {
      const guard = await requireCaraStudioPermission(req, body, {
        permission: "cara.reject_outputs",
        homeId: existing.home_id,
        childId: existing.child_id,
        intent: "reject suggested_record",
      });
      if (!guard.ok) return guard.response;
      const updated = await rejectSuggestedRecord(id, guard.actor.userId, note);
      appendCaraAudit({
        homeId: existing.home_id,
        actorId: guard.actor.userId,
        actionType: "artifact_rejected",
        artifactId: id,
        summary: `Rejected suggested ${existing.record_type}${note ? `: ${note}` : ""}`,
        before: { status: existing.status },
        after: updated ? { status: updated.status, decided_by: updated.decided_by } : null,
      });
      return NextResponse.json({ data: updated });
    }

    if (action === "commit") {
      const sensitive = isSafeguardingSensitiveRecordType(existing.record_type);
      const guard = await requireCaraStudioPermission(req, body, {
        permission: "cara.commit_to_records",
        homeId: existing.home_id,
        childId: existing.child_id,
        intent: `commit suggested_record:${existing.record_type}`,
        isSafeguardingSensitive: sensitive,
      });
      if (!guard.ok) return guard.response;
      const result = await commitSuggestedRecord(id, guard.actor.userId, note);
      if (!result) {
        return NextResponse.json({ error: "Commit failed" }, { status: 409 });
      }
      appendCaraAudit({
        homeId: existing.home_id,
        actorId: guard.actor.userId,
        actionType: "artifact_committed",
        artifactId: id,
        sourceIds: [result.committed.id],
        summary: `Committed ${existing.record_type} to record${sensitive ? " (safeguarding-sensitive)" : ""}`,
        before: { status: existing.status },
        after: {
          status: result.suggestion.status,
          committed_record_id: result.committed.id,
          sensitive,
        },
      });
      return NextResponse.json({ data: result });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (err) {
    return storageUnavailable("PATCH", err);
  }
}
