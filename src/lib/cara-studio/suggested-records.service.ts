// ══════════════════════════════════════════════════════════════════════════════
// Cara STUDIO — SUGGESTED + COMMITTED RECORDS LIVE SERVICE
//
// The live-tenant counterpart to lib/cara/cara-suggested-records.ts and
// lib/cara/cara-committed-amendments.ts (the in-memory engine). The store is
// emptied on a live tenant, so the suggested-record commit queue and the
// immutable committed records are persisted here to cara_suggested_records /
// cara_committed_records instead.
//
// The lib functions pick the path (isSupabaseEnabled() → here, else in-memory)
// and hand us a non-null client, so every function below takes `sb: SB`.
//
// Honest-absence rule (copied from the Annex A service): a read that ERRORS
// throws, so a storage failure surfaces as a 503 rather than silently reading as
// "0 suggestions". An empty result with no error is a genuine zero.
//
// Idempotency is DB-enforced by two partial unique indexes (see the migration):
//   • one suggestion per (home, source care event, record type);
//   • one CURRENT committed version per suggestion — which also makes commit
//     idempotent without a client-side transaction.
// ══════════════════════════════════════════════════════════════════════════════

import type { SB } from "@/lib/supabase/loose-client";
import {
  CARA_SUGGESTED_RECORD_LABELS,
  type CaraCommittedRecord,
  type CaraSuggestedRecord,
  type CaraSuggestedRecordStatus,
  type CaraSuggestedRecordType,
  type CaraSuggestedSourceRef,
} from "@/types/cara-studio";
import { isSafeguardingSensitiveRecordType } from "@/lib/cara/cara-sensitive-record-types";
import type {
  CommitResult,
  ProposeSuggestedRecordInput,
  SuggestedRecordEdits,
} from "@/lib/cara/cara-suggested-records";
import type {
  AmendCommittedError,
  AmendCommittedRecordInput,
  AmendCommittedRecordResult,
  AmendmentDiff,
  AcknowledgeAmendmentError,
} from "@/lib/cara/cara-committed-amendments";

const SUGGESTED = "cara_suggested_records";
const COMMITTED = "cara_committed_records";

type Row = Record<string, unknown>;
type Fields = Record<string, string | number | boolean | null>;

const str = (v: unknown): string => (v == null ? "" : String(v));
const nullableStr = (v: unknown): string | null => (v == null ? null : String(v));
const errCode = (e: { code?: string; message?: string } | null): string =>
  (e && (e.code ?? e.message)) || "unknown";
const isUniqueViolation = (e: { code?: string } | null): boolean =>
  Boolean(e) && e!.code === "23505";
const asFields = (v: unknown): Fields =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : {};

// ── Row ↔ type mappers ────────────────────────────────────────────────────────

function mapSuggestedRow(r: Row): CaraSuggestedRecord {
  return {
    id: str(r.id),
    home_id: str(r.home_id),
    child_id: nullableStr(r.child_id),
    record_type: str(r.record_type) as CaraSuggestedRecordType,
    target_label: str(r.target_label),
    suggested_title: str(r.suggested_title),
    suggested_body: str(r.suggested_body),
    suggested_fields: asFields(r.suggested_fields),
    source_evidence: Array.isArray(r.source_evidence)
      ? (r.source_evidence as CaraSuggestedSourceRef[])
      : [],
    status: (str(r.status) || "pending") as CaraSuggestedRecordStatus,
    generated_at: str(r.generated_at),
    generated_by: str(r.generated_by),
    decided_by: nullableStr(r.decided_by),
    decided_at: nullableStr(r.decided_at),
    decision_note: nullableStr(r.decision_note),
    committed_record_id: nullableStr(r.committed_record_id),
    committed_at: nullableStr(r.committed_at),
    edits_count: Number(r.edits_count ?? 0),
  };
}

function mapCommittedRow(r: Row): CaraCommittedRecord {
  return {
    id: str(r.id),
    suggested_record_id: str(r.suggested_record_id),
    home_id: str(r.home_id),
    child_id: nullableStr(r.child_id),
    record_type: str(r.record_type) as CaraSuggestedRecordType,
    target_label: str(r.target_label),
    title: str(r.title),
    body: str(r.body),
    fields: asFields(r.fields),
    committed_by: str(r.committed_by),
    committed_at: str(r.committed_at),
    commit_note: nullableStr(r.commit_note),
    version: Number(r.version ?? 1),
    previous_version_id: nullableStr(r.previous_version_id),
    is_current_version: r.is_current_version === true,
    amended_by: nullableStr(r.amended_by),
    amended_at: nullableStr(r.amended_at),
    amendment_reason: nullableStr(r.amendment_reason),
    amendment_requires_manager_review: r.amendment_requires_manager_review === true,
    amendment_acknowledged_by: nullableStr(r.amendment_acknowledged_by),
    amendment_acknowledged_at: nullableStr(r.amendment_acknowledged_at),
  };
}

// Pure diff — a private copy of the in-memory engine's diffOf so the two paths
// agree on "no changes" without a cross-module value import.
function diffOf(
  previous: CaraCommittedRecord,
  newTitle: string,
  newBody: string,
  newFields: Fields,
): AmendmentDiff {
  const keys = new Set([...Object.keys(previous.fields), ...Object.keys(newFields)]);
  const fieldKeysChanged: string[] = [];
  for (const k of keys) {
    if (previous.fields[k] !== newFields[k]) fieldKeysChanged.push(k);
  }
  return {
    title_changed: previous.title !== newTitle,
    body_changed: previous.body !== newBody,
    field_keys_changed: fieldKeysChanged,
  };
}

// ── Suggested records ───────────────────────────────────────────────────────

export async function proposeSuggestedRecordLive(
  sb: SB,
  input: ProposeSuggestedRecordInput,
): Promise<CaraSuggestedRecord> {
  const sourceEvidence = input.sourceEvidence ?? [];
  const careEventId =
    sourceEvidence.find((e) => e.type === "care_event")?.id ?? null;

  const { data, error } = await sb
    .from(SUGGESTED)
    .insert({
      home_id: input.homeId,
      child_id: input.childId ?? null,
      record_type: input.recordType,
      target_label:
        input.targetLabel ?? CARA_SUGGESTED_RECORD_LABELS[input.recordType],
      suggested_title: input.suggestedTitle,
      suggested_body: input.suggestedBody,
      suggested_fields: input.suggestedFields ?? {},
      source_evidence: sourceEvidence,
      source_care_event_id: careEventId,
      status: "pending",
      generated_at: new Date().toISOString(),
      generated_by: input.generatedBy,
      edits_count: 0,
    })
    .select("*")
    .single();

  if (error) {
    // A care-event-sourced duplicate races the unique index — reuse the winner.
    if (isUniqueViolation(error) && careEventId) {
      const existing = await findExistingSuggestionForCareEventLive(
        sb,
        input.homeId,
        careEventId,
        input.recordType,
      );
      if (existing) return existing;
    }
    throw new Error(`[suggested-records] propose failed: ${errCode(error)}`);
  }
  return mapSuggestedRow(data as Row);
}

export async function getSuggestedRecordByIdLive(
  sb: SB,
  id: string,
): Promise<CaraSuggestedRecord | null> {
  const { data, error } = await sb.from(SUGGESTED).select("*").eq("id", id).limit(1);
  if (error) throw new Error(`[suggested-records] get suggestion failed: ${errCode(error)}`);
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
  return row ? mapSuggestedRow(row) : null;
}

export async function findExistingSuggestionForCareEventLive(
  sb: SB,
  homeId: string,
  careEventId: string,
  recordType: CaraSuggestedRecordType,
): Promise<CaraSuggestedRecord | null> {
  const { data, error } = await sb
    .from(SUGGESTED)
    .select("*")
    .eq("home_id", homeId)
    .eq("source_care_event_id", careEventId)
    .eq("record_type", recordType)
    .limit(1);
  if (error) throw new Error(`[suggested-records] find existing failed: ${errCode(error)}`);
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
  return row ? mapSuggestedRow(row) : null;
}

export async function editSuggestedRecordLive(
  sb: SB,
  id: string,
  edits: SuggestedRecordEdits,
): Promise<CaraSuggestedRecord | null> {
  const existing = await getSuggestedRecordByIdLive(sb, id);
  if (!existing) return null;
  if (existing.status !== "pending") return existing;

  const { data, error } = await sb
    .from(SUGGESTED)
    .update({
      suggested_title: edits.suggestedTitle ?? existing.suggested_title,
      suggested_body: edits.suggestedBody ?? existing.suggested_body,
      suggested_fields: edits.suggestedFields ?? existing.suggested_fields,
      edits_count: existing.edits_count + 1,
    })
    .eq("id", id)
    .eq("status", "pending")
    .select("*")
    .single();
  if (error) throw new Error(`[suggested-records] edit failed: ${errCode(error)}`);
  return mapSuggestedRow(data as Row);
}

export async function rejectSuggestedRecordLive(
  sb: SB,
  id: string,
  actorId: string,
  note: string | null,
): Promise<CaraSuggestedRecord | null> {
  const existing = await getSuggestedRecordByIdLive(sb, id);
  if (!existing) return null;
  if (existing.status !== "pending") return existing;

  const { data, error } = await sb
    .from(SUGGESTED)
    .update({
      status: "rejected",
      decided_by: actorId,
      decided_at: new Date().toISOString(),
      decision_note: note,
    })
    .eq("id", id)
    .eq("status", "pending")
    .select("*")
    .single();
  if (error) throw new Error(`[suggested-records] reject failed: ${errCode(error)}`);
  return mapSuggestedRow(data as Row);
}

export async function loadSuggestedRecordsLive(
  sb: SB,
  homeId: string,
  status?: CaraSuggestedRecordStatus,
): Promise<CaraSuggestedRecord[]> {
  let query = sb.from(SUGGESTED).select("*").eq("home_id", homeId);
  if (status) query = query.eq("status", status);
  const { data, error } = await query.order("generated_at", { ascending: false });
  if (error) throw new Error(`[suggested-records] list suggestions failed: ${errCode(error)}`);
  return ((data ?? []) as Row[]).map(mapSuggestedRow);
}

// ── Committed records ─────────────────────────────────────────────────────────

export async function getCommittedRecordByIdLive(
  sb: SB,
  id: string,
): Promise<CaraCommittedRecord | null> {
  const { data, error } = await sb.from(COMMITTED).select("*").eq("id", id).limit(1);
  if (error) throw new Error(`[suggested-records] get committed failed: ${errCode(error)}`);
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
  return row ? mapCommittedRow(row) : null;
}

async function getCurrentCommittedForSuggestionLive(
  sb: SB,
  suggestedRecordId: string,
): Promise<CaraCommittedRecord | null> {
  const { data, error } = await sb
    .from(COMMITTED)
    .select("*")
    .eq("suggested_record_id", suggestedRecordId)
    .eq("is_current_version", true)
    .limit(1);
  if (error) throw new Error(`[suggested-records] get current committed failed: ${errCode(error)}`);
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
  return row ? mapCommittedRow(row) : null;
}

/** All committed rows for a home (every version), newest-committed first. Used by
 *  the oversight queue, which inspects amendment flags on each version. */
export async function loadAllCommittedRecordsLive(
  sb: SB,
  homeId: string,
): Promise<CaraCommittedRecord[]> {
  const { data, error } = await sb
    .from(COMMITTED)
    .select("*")
    .eq("home_id", homeId)
    .order("committed_at", { ascending: false });
  if (error) throw new Error(`[suggested-records] list committed failed: ${errCode(error)}`);
  return ((data ?? []) as Row[]).map(mapCommittedRow);
}

/** Current committed records for a home, newest first. */
export async function loadCommittedRecordsLive(
  sb: SB,
  homeId: string,
): Promise<CaraCommittedRecord[]> {
  const { data, error } = await sb
    .from(COMMITTED)
    .select("*")
    .eq("home_id", homeId)
    .eq("is_current_version", true)
    .order("committed_at", { ascending: false });
  if (error) throw new Error(`[suggested-records] list current committed failed: ${errCode(error)}`);
  return ((data ?? []) as Row[]).map(mapCommittedRow);
}

export async function commitSuggestedRecordLive(
  sb: SB,
  id: string,
  actorId: string,
  note: string | null,
): Promise<CommitResult | null> {
  const existing = await getSuggestedRecordByIdLive(sb, id);
  if (!existing) return null;

  // Already committed → idempotent: return the existing pair.
  if (existing.status === "committed" && existing.committed_record_id) {
    const committed = await getCommittedRecordByIdLive(sb, existing.committed_record_id);
    if (committed) return { suggestion: existing, committed };
  }
  // Only a pending (or a committed-but-unlinked, repaired below) suggestion commits.
  if (existing.status === "rejected" || existing.status === "superseded") return null;

  const now = new Date().toISOString();

  // Write the statutory record FIRST, so a committed record is never missing when
  // the suggestion flips. The partial unique index (one current version per
  // suggestion) is the idempotency guard: a replay/race collides here.
  let committed: CaraCommittedRecord;
  const { data: insData, error: insErr } = await sb
    .from(COMMITTED)
    .insert({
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
      amendment_requires_manager_review: false,
    })
    .select("*")
    .single();

  if (insErr) {
    if (isUniqueViolation(insErr)) {
      const current = await getCurrentCommittedForSuggestionLive(sb, existing.id);
      if (!current) {
        throw new Error(
          `[suggested-records] commit: unique violation but no current committed for ${existing.id}`,
        );
      }
      committed = current;
    } else {
      throw new Error(`[suggested-records] commit insert failed: ${errCode(insErr)}`);
    }
  } else {
    committed = mapCommittedRow(insData as Row);
  }

  // Flip the suggestion to committed and point it at the committed head. Both
  // racers converge on the same committed.id (only one current version exists),
  // so this is safe to apply unconditionally.
  const { data: updData, error: updErr } = await sb
    .from(SUGGESTED)
    .update({
      status: "committed",
      decided_by: actorId,
      decided_at: now,
      decision_note: note,
      committed_record_id: committed.id,
      committed_at: now,
    })
    .eq("id", existing.id)
    .select("*");
  if (updErr) throw new Error(`[suggested-records] commit update failed: ${errCode(updErr)}`);

  const updatedRow =
    Array.isArray(updData) && updData[0] ? mapSuggestedRow(updData[0] as Row) : null;
  const suggestion =
    updatedRow ?? (await getSuggestedRecordByIdLive(sb, existing.id)) ?? existing;
  return { suggestion, committed };
}

export async function amendCommittedRecordLive(
  sb: SB,
  input: AmendCommittedRecordInput,
): Promise<AmendCommittedRecordResult | AmendCommittedError> {
  const previous = await getCommittedRecordByIdLive(sb, input.recordId);
  if (!previous) return { code: "not_found" };
  if (!previous.is_current_version) return { code: "not_current", record: previous };
  if (!input.amendmentReason.trim()) return { code: "reason_required" };

  const newTitle = input.newTitle ?? previous.title;
  const newBody = input.newBody ?? previous.body;
  const newFields = input.newFields ?? previous.fields;
  const diff = diffOf(previous, newTitle, newBody, newFields);
  if (!diff.title_changed && !diff.body_changed && diff.field_keys_changed.length === 0) {
    return { code: "no_changes" };
  }

  const now = new Date().toISOString();

  // Flip the old version OUT of current FIRST (conditionally), so the partial
  // unique index admits the new current row and a concurrent amend cannot both win.
  const { data: flipped, error: flipErr } = await sb
    .from(COMMITTED)
    .update({ is_current_version: false })
    .eq("id", previous.id)
    .eq("is_current_version", true)
    .select("id");
  if (flipErr) throw new Error(`[suggested-records] amend flip failed: ${errCode(flipErr)}`);
  if (!Array.isArray(flipped) || flipped.length === 0) {
    const current = await getCommittedRecordByIdLive(sb, input.recordId);
    return { code: "not_current", record: current ?? previous };
  }

  const { data: insData, error: insErr } = await sb
    .from(COMMITTED)
    .insert({
      suggested_record_id: previous.suggested_record_id,
      home_id: previous.home_id,
      child_id: previous.child_id,
      record_type: previous.record_type,
      target_label: previous.target_label,
      title: newTitle,
      body: newBody,
      fields: newFields,
      committed_by: previous.committed_by,
      committed_at: previous.committed_at,
      commit_note: previous.commit_note,
      version: previous.version + 1,
      previous_version_id: previous.id,
      is_current_version: true,
      amended_by: input.actorId,
      amended_at: now,
      amendment_reason: input.amendmentReason.trim(),
      amendment_requires_manager_review: isSafeguardingSensitiveRecordType(
        previous.record_type,
      ),
    })
    .select("*")
    .single();
  if (insErr) throw new Error(`[suggested-records] amend insert failed: ${errCode(insErr)}`);
  const current = mapCommittedRow(insData as Row);

  if (previous.suggested_record_id) {
    const { error: ptrErr } = await sb
      .from(SUGGESTED)
      .update({ committed_record_id: current.id })
      .eq("id", previous.suggested_record_id);
    if (ptrErr) throw new Error(`[suggested-records] amend re-point failed: ${errCode(ptrErr)}`);
  }

  return { previous: { ...previous, is_current_version: false }, current, diff };
}

export async function loadCommittedVersionHistoryLive(
  sb: SB,
  recordId: string,
): Promise<CaraCommittedRecord[]> {
  const seed = await getCommittedRecordByIdLive(sb, recordId);
  if (!seed) return [];
  const { data, error } = await sb
    .from(COMMITTED)
    .select("*")
    .eq("suggested_record_id", seed.suggested_record_id)
    .order("version", { ascending: true });
  if (error) throw new Error(`[suggested-records] version history failed: ${errCode(error)}`);
  return ((data ?? []) as Row[]).map(mapCommittedRow);
}

export async function acknowledgeAmendmentLive(
  sb: SB,
  recordId: string,
  actorId: string,
): Promise<CaraCommittedRecord | AcknowledgeAmendmentError> {
  const record = await getCommittedRecordByIdLive(sb, recordId);
  if (!record) return { code: "not_found" };
  if (!record.amendment_requires_manager_review) return { code: "not_review_required" };
  if (record.amendment_acknowledged_at) return { code: "already_acknowledged", record };

  const { data, error } = await sb
    .from(COMMITTED)
    .update({
      amendment_acknowledged_by: actorId,
      amendment_acknowledged_at: new Date().toISOString(),
    })
    .eq("id", recordId)
    .is("amendment_acknowledged_at", null)
    .select("*")
    .single();
  if (error) throw new Error(`[suggested-records] acknowledge failed: ${errCode(error)}`);
  return mapCommittedRow(data as Row);
}
