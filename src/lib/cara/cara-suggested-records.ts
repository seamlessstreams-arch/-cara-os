// ══════════════════════════════════════════════════════════════════════════════
// Cara Studio — Suggested Records (Commit Queue)
//
// Cara proposes a record. A human edits if needed. An authorised human
// commits it to the official record (or rejects it). Until commit, the
// suggestion has no statutory weight. On commit, an immutable
// CaraCommittedRecord row is written; in production this writes to the
// appropriate domain table.
//
// Persistence: on a live tenant (Supabase configured) these functions read and
// write the cara_suggested_records / cara_committed_records tables via the live
// service, so the queue and the committed statutory records survive a restart.
// Without Supabase (dev, tests) they use the in-memory store. The branch is here,
// in one place, so every call site is simply `await`.
//
// Spec invariant: Cara drafts. Humans decide. Only authorised humans
// approve and commit to the official record.
// ══════════════════════════════════════════════════════════════════════════════

import { db } from "@/lib/db/store";
import { createServerClient } from "@/lib/supabase/server";
import {
  CARA_SUGGESTED_RECORD_LABELS,
  type CaraCommittedRecord,
  type CaraSuggestedRecord,
  type CaraSuggestedRecordStatus,
  type CaraSuggestedRecordType,
  type CaraSuggestedSourceRef,
} from "@/types/cara-studio";
import {
  proposeSuggestedRecordLive,
  editSuggestedRecordLive,
  rejectSuggestedRecordLive,
  commitSuggestedRecordLive,
  loadSuggestedRecordsLive,
  loadCommittedRecordsLive,
  loadAllCommittedRecordsLive,
  getSuggestedRecordByIdLive,
  findExistingSuggestionForCareEventLive,
} from "@/lib/cara-studio/suggested-records.service";

// Single source of truth lives in a dependency-free module (keeps the live
// service import-cycle-free). Re-exported here so existing importers are unchanged.
export {
  SAFEGUARDING_SENSITIVE_RECORD_TYPES,
  isSafeguardingSensitiveRecordType,
} from "@/lib/cara/cara-sensitive-record-types";

export interface ProposeSuggestedRecordInput {
  homeId: string;
  childId?: string | null;
  recordType: CaraSuggestedRecordType;
  suggestedTitle: string;
  suggestedBody: string;
  suggestedFields?: Record<string, string | number | boolean | null>;
  sourceEvidence?: CaraSuggestedSourceRef[];
  generatedBy: string;
  targetLabel?: string;
}

export async function proposeSuggestedRecord(
  input: ProposeSuggestedRecordInput,
): Promise<CaraSuggestedRecord> {
  const sb = createServerClient();
  if (sb) return proposeSuggestedRecordLive(sb, input);

  return db.caraSuggestedRecords.create({
    home_id: input.homeId,
    child_id: input.childId ?? null,
    record_type: input.recordType,
    target_label: input.targetLabel ?? CARA_SUGGESTED_RECORD_LABELS[input.recordType],
    suggested_title: input.suggestedTitle,
    suggested_body: input.suggestedBody,
    suggested_fields: input.suggestedFields ?? {},
    source_evidence: input.sourceEvidence ?? [],
    status: "pending",
    generated_at: new Date().toISOString(),
    generated_by: input.generatedBy,
    decided_by: null,
    decided_at: null,
    decision_note: null,
    committed_record_id: null,
    committed_at: null,
    edits_count: 0,
  });
}

export interface SuggestedRecordEdits {
  suggestedTitle?: string;
  suggestedBody?: string;
  suggestedFields?: Record<string, string | number | boolean | null>;
}

export async function editSuggestedRecord(
  id: string,
  edits: SuggestedRecordEdits,
): Promise<CaraSuggestedRecord | null> {
  const sb = createServerClient();
  if (sb) return editSuggestedRecordLive(sb, id, edits);

  const existing = db.caraSuggestedRecords.findById(id);
  if (!existing) return null;
  if (existing.status !== "pending") return existing;

  return db.caraSuggestedRecords.patch(id, {
    suggested_title: edits.suggestedTitle ?? existing.suggested_title,
    suggested_body: edits.suggestedBody ?? existing.suggested_body,
    suggested_fields: edits.suggestedFields ?? existing.suggested_fields,
    edits_count: existing.edits_count + 1,
  });
}

export async function rejectSuggestedRecord(
  id: string,
  actorId: string,
  note: string | null,
): Promise<CaraSuggestedRecord | null> {
  const sb = createServerClient();
  if (sb) return rejectSuggestedRecordLive(sb, id, actorId, note);

  const existing = db.caraSuggestedRecords.findById(id);
  if (!existing) return null;
  if (existing.status !== "pending") return existing;

  return db.caraSuggestedRecords.patch(id, {
    status: "rejected",
    decided_by: actorId,
    decided_at: new Date().toISOString(),
    decision_note: note,
  });
}

export interface CommitResult {
  suggestion: CaraSuggestedRecord;
  committed: CaraCommittedRecord;
}

export async function commitSuggestedRecord(
  id: string,
  actorId: string,
  note: string | null,
): Promise<CommitResult | null> {
  const sb = createServerClient();
  if (sb) return commitSuggestedRecordLive(sb, id, actorId, note);

  const existing = db.caraSuggestedRecords.findById(id);
  if (!existing) return null;
  if (existing.status !== "pending") return null;

  const now = new Date().toISOString();
  const committed = db.caraCommittedRecords.create({
    suggested_record_id: existing.id,
    home_id: existing.home_id,
    child_id: existing.child_id,
    record_type: existing.record_type,
    target_label: existing.target_label,
    title: existing.suggested_title,
    body: existing.suggested_body,
    fields: existing.suggested_fields,
    committed_by: actorId,
    committed_at: now,
    commit_note: note,
    version: 1,
    previous_version_id: null,
    is_current_version: true,
    amended_by: null,
    amended_at: null,
    amendment_reason: null,
    amendment_requires_manager_review: false,
    amendment_acknowledged_by: null,
    amendment_acknowledged_at: null,
  });

  const suggestion = db.caraSuggestedRecords.patch(id, {
    status: "committed",
    decided_by: actorId,
    decided_at: now,
    decision_note: note,
    committed_record_id: committed.id,
    committed_at: now,
  });

  return { suggestion: suggestion!, committed };
}

export async function getSuggestedRecordById(
  id: string,
): Promise<CaraSuggestedRecord | null> {
  const sb = createServerClient();
  if (sb) return getSuggestedRecordByIdLive(sb, id);
  return db.caraSuggestedRecords.findById(id) ?? null;
}

/** Find a suggestion already proposed from a given care event for a given
 *  record_type (idempotency). On live this uses the denormalised
 *  source_care_event_id column; in memory it scans source_evidence. */
export async function findExistingSuggestionForCareEvent(
  homeId: string,
  careEventId: string,
  recordType: CaraSuggestedRecordType,
): Promise<CaraSuggestedRecord | null> {
  const sb = createServerClient();
  if (sb) {
    return findExistingSuggestionForCareEventLive(sb, homeId, careEventId, recordType);
  }
  return (
    db.caraSuggestedRecords.findAll(homeId).find(
      (r) =>
        r.record_type === recordType &&
        r.source_evidence.some((s) => s.type === "care_event" && s.id === careEventId),
    ) ?? null
  );
}

export async function loadSuggestedRecords(
  homeId: string,
  status?: CaraSuggestedRecordStatus,
): Promise<CaraSuggestedRecord[]> {
  // An empty/missing home id must never reach the query. The live path filters a
  // uuid column, where an empty string is a cast error that throws (→ 503); the
  // in-memory path already yields empty for it. Short-circuit so both agree and
  // the pre-home-context render that fires home_id="" gets a clean empty list.
  if (!homeId) return [];
  const sb = createServerClient();
  if (sb) return loadSuggestedRecordsLive(sb, homeId, status);

  const rows = status
    ? db.caraSuggestedRecords.findByStatus(homeId, status)
    : db.caraSuggestedRecords.findAll(homeId);
  return [...rows].sort((a, b) => b.generated_at.localeCompare(a.generated_at));
}

export async function loadCommittedRecords(homeId: string): Promise<CaraCommittedRecord[]> {
  if (!homeId) return []; // empty id must not hit the uuid filter — see loadSuggestedRecords
  const sb = createServerClient();
  if (sb) return loadCommittedRecordsLive(sb, homeId);

  return [...db.caraCommittedRecords.findAll(homeId)]
    .filter((c) => c.is_current_version)
    .sort((a, b) => b.committed_at.localeCompare(a.committed_at));
}

/** Every committed row for a home (all versions). The oversight queue needs the
 *  non-current versions too, to surface amendments awaiting manager review. */
export async function loadAllCommittedRecords(homeId: string): Promise<CaraCommittedRecord[]> {
  if (!homeId) return []; // empty id must not hit the uuid filter — see loadSuggestedRecords
  const sb = createServerClient();
  if (sb) return loadAllCommittedRecordsLive(sb, homeId);
  return [...db.caraCommittedRecords.findAll(homeId)].sort((a, b) =>
    b.committed_at.localeCompare(a.committed_at),
  );
}
