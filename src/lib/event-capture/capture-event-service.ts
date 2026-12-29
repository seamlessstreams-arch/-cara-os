// ══════════════════════════════════════════════════════════════════════════════
// CARA — CAPTURE EVENT SERVICE (the real write path)
//
// "Capture once, validate once, route everywhere, never duplicate."
//
//   • draftToEvent / buildCapturePlan — PURE (injected id/now/today; no store):
//     validates a draft and looks for duplicates before anything is recorded.
//     The capture page then saves it through Record anything (lib/recording), so
//     it is an ordinary record with the ordinary alerts.
//   • captureDomainEvent — the DEMO's timeline entry for a record it has just
//     made in memory. A live home's timeline reads the saved records themselves.
// ══════════════════════════════════════════════════════════════════════════════

import type { CornerstoneEvent, CornerstoneEventType, CornerstoneRiskLevel, CornerstoneApprovalLevel } from "@/types/cornerstone-event";
import { computeEventCapture, validateDraft, type EventCaptureResult, type ValidationIssue } from "./event-capture-engine";
import { deriveApproval, evidenceCategoriesFor } from "@/lib/event-stream/event-projector";
import { getStore, db } from "@/lib/db/store";
import type { RecordedAnything } from "@/lib/recording/anything-types";

const DEFAULT_HOME = "home_oak";

export interface CaptureDraft {
  eventType: CornerstoneEventType;
  summary: string;
  homeId?: string;
  childId?: string;
  staffId?: string;
  shiftId?: string;
  occurredAt?: string;
  createdBy?: string;
  structuredTags?: string[];
  riskLevel?: CornerstoneRiskLevel;
  requiresApproval?: boolean;
  approvalLevel?: CornerstoneApprovalLevel;
  linkedDocuments?: string[];
  linkedTasks?: string[];
  linkedRisks?: string[];
  linkedNotifications?: string[];
}

export interface CapturePlan {
  event: CornerstoneEvent;
  capture: EventCaptureResult;
  persist: boolean;
  hold_reason: string | null;
}

export interface CaptureOutcome {
  persisted: boolean;
  capture: EventCaptureResult;
  hold_reason: string | null;
  /** What was saved, once it has been. */
  recorded: RecordedAnything | null;
}

/** Lighter outcome for the write-through path (validate-once + upsert by id; no content dedupe). */
export interface DomainCaptureOutcome {
  persisted: boolean;
  event: CornerstoneEvent | null;
  validation: { passed: boolean; issues: ValidationIssue[] };
  hold_reason: string | null;
}

/** PURE: build a fully-formed canonical event from a draft + injected id/now. */
export function draftToEvent(draft: CaptureDraft, opts: { id: string; now: string }): CornerstoneEvent {
  const riskLevel: CornerstoneRiskLevel = draft.riskLevel ?? "low";
  const approval = deriveApproval(draft.eventType, riskLevel);
  return {
    id: opts.id,
    eventType: draft.eventType,
    homeId: draft.homeId || DEFAULT_HOME,
    childId: draft.childId,
    staffId: draft.staffId,
    shiftId: draft.shiftId,
    occurredAt: draft.occurredAt || opts.now,
    createdBy: draft.createdBy || "system",
    summary: (draft.summary ?? "").trim(),
    structuredTags: draft.structuredTags && draft.structuredTags.length > 0 ? draft.structuredTags : [draft.eventType],
    evidenceCategories: evidenceCategoriesFor(draft.eventType, riskLevel),
    riskLevel,
    requiresApproval: draft.requiresApproval ?? approval.requiresApproval,
    approvalLevel: draft.approvalLevel ?? approval.approvalLevel,
    linkedDocuments: draft.linkedDocuments ?? [],
    linkedTasks: draft.linkedTasks ?? [],
    linkedRisks: draft.linkedRisks ?? [],
    linkedNotifications: draft.linkedNotifications ?? [],
    audit: { createdAt: opts.now, updatedAt: opts.now, version: 1, changeHistory: [] },
  };
}

/**
 * PURE: validate-once + dedupe-once decision for a candidate event against the
 * existing spine. Validation errors can never be overridden; a suspected
 * duplicate is held unless opts.force is set.
 */
export function buildCapturePlan(
  candidate: CornerstoneEvent,
  existingEvents: CornerstoneEvent[],
  today?: string,
  opts?: { force?: boolean },
): CapturePlan {
  const capture = computeEventCapture({ draft: candidate, existingEvents, today });

  let persist = false;
  let hold_reason: string | null = null;
  if (!capture.validation.passed) {
    hold_reason = "Validation failed — required fields are missing. Nothing was captured.";
  } else if (capture.duplicates.suspected && !opts?.force) {
    hold_reason = "Possible duplicate of an existing event — held for confirmation. Link to the existing record, or re-capture with force to override.";
  } else {
    persist = true;
  }
  return { event: candidate, capture, persist, hold_reason };
}

/**
 * Write-through capture for an in-use domain record (the forms-as-views increment).
 * A live form's create path calls this to ALSO emit a canonical event, persisted
 * under a STABLE caller-supplied id (e.g. `evt_log_<id>` — the same id the
 * read-only projection would produce). buildLiveEventStream then de-dupes by id,
 * so the persisted canonical event WINS over the projection with no double-count.
 *
 * Validation still applies (validate-once). Content-duplication is NOT a gate here:
 * the stable id is the record's identity, so a real domain record is never dropped
 * for merely resembling another. Idempotent — re-running upserts by id. The event
 * is tagged `spine_capture` to mark that it was captured through the pipeline rather
 * than projected.
 */
export function captureDomainEvent(
  draft: CaptureDraft,
  opts: { id: string; now?: string },
): DomainCaptureOutcome {
  const now = opts.now ?? new Date().toISOString();
  const store = getStore() as any;

  const tags = [...(draft.structuredTags ?? [draft.eventType]), "spine_capture"];
  const candidate = draftToEvent({ ...draft, structuredTags: tags }, { id: opts.id, now });

  // Write-through validates once; the stable id is the dedup key, so — unlike the
  // form path (captureEvent) — there is no content de-duplication and no need to
  // read the whole spine. Just validate and upsert by id.
  const validation = validateDraft(candidate);
  if (!validation.passed) {
    return { persisted: false, event: null, validation, hold_reason: "Validation failed — canonical event not written." };
  }

  // Upsert by stable id (idempotent write-through).
  const idx = store.cornerstoneEvents.findIndex((e: CornerstoneEvent) => e.id === opts.id);
  if (idx >= 0) store.cornerstoneEvents[idx] = candidate;
  else db.cornerstoneEvents.append(candidate);

  return { persisted: true, event: candidate, validation, hold_reason: null };
}
