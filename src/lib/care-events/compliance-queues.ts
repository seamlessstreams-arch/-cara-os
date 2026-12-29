// ══════════════════════════════════════════════════════════════════════════════
// Compliance queue builders (pure)
//
// Backs four manager-facing compliance queues whose hooks expect enriched,
// metricated shapes the generic /api/v1/[...slug] catch-all can't produce:
//   - Reg 45 evidence queue        (use-compliance-evidence: useReg45Evidence)
//   - Annex A readiness queue      (use-compliance-evidence: useAnnexAReadiness)
//   - Management oversight queue   (use-oversight-queues:   useManagementOversight)
//   - Regulation 40 triage queue   (use-oversight-queues:   useReg40Triage)
//
// All functions are pure (date logic takes an injected `today`) so they unit-test
// deterministically. Decisions are saved by the route handlers, which NEVER send
// any external notification (Ofsted etc.): they record the manager's decision for
// a human to action, consistent with the platform's gated-routing rule.
// ══════════════════════════════════════════════════════════════════════════════

import type {
  CareEvent,
  Reg45EvidenceItem,
  AnnexAEvidenceItem,
  ManagerDecision,
  Reg40Decision,
} from "@/types/care-events";
import type { NotifiableEvent, NotifiableEventType } from "@/types/extended";
import type { NewRecord } from "@/types/new-record";
import { rate } from "@/lib/metrics/rate";

const APPROVED_DECISIONS: ManagerDecision[] = ["approved", "accepted"];

function excerpt(text: string | null | undefined, n = 160): string {
  return (text ?? "").slice(0, n);
}

// ── Care-event reference (the `care_event` join the hooks render) ──────────────

export interface CareEventRef {
  id: string;
  title: string;
  category: string;
  event_date: string;
  status: string;
  staff_id: string;
  child_id: string | null;
  content_excerpt?: string;
}

export function careEventRef(
  ce: CareEvent | undefined | null,
  opts: { excerpt?: boolean } = {},
): CareEventRef | null {
  if (!ce) return null;
  const ref: CareEventRef = {
    id: ce.id,
    title: ce.title,
    category: ce.category,
    event_date: ce.event_date,
    status: ce.status,
    staff_id: ce.staff_id,
    child_id: ce.child_id,
  };
  if (opts.excerpt) ref.content_excerpt = excerpt(ce.content);
  return ref;
}

// ── Reg 45 evidence queue ──────────────────────────────────────────────────────

export interface Reg45Filters {
  decision?: string | null;
  theme?: string | null;
}

/** A queue item as the API returns it: the stored row plus its care-event join. */
export type Reg45EvidenceEnriched = Reg45EvidenceItem & { care_event: CareEventRef | null };

export function buildReg45Queue(
  items: Reg45EvidenceItem[],
  findCareEvent: (id: string) => CareEvent | undefined,
  filters: Reg45Filters = {},
) {
  let filtered = items;
  if (filters.decision) filtered = filtered.filter((i) => i.manager_decision === filters.decision);
  if (filters.theme) filtered = filtered.filter((i) => i.suggested_theme === filters.theme);

  const data: Reg45EvidenceEnriched[] = filtered.map((i) => ({
    ...i,
    care_event: careEventRef(findCareEvent(i.care_event_id)),
  }));

  // Counts are over the WHOLE queue (not the current filter) — they drive the tabs.
  const counts = {
    pending: items.filter((i) => i.manager_decision === "pending").length,
    approved: items.filter((i) => APPROVED_DECISIONS.includes(i.manager_decision)).length,
    rejected: items.filter((i) => i.manager_decision === "rejected").length,
    deferred: items.filter((i) => i.manager_decision === "deferred").length,
    total: items.length,
  };

  return { data, meta: { counts } };
}

// ── Annex A readiness queue ────────────────────────────────────────────────────

export interface AnnexAFilters {
  section?: string | null;
  decision?: string | null;
}

/** A queue item as the API returns it: the stored row plus its care-event join. */
export type AnnexAEvidenceEnriched = AnnexAEvidenceItem & { care_event: CareEventRef | null };

export function buildAnnexAQueue(
  items: AnnexAEvidenceItem[],
  findCareEvent: (id: string) => CareEvent | undefined,
  filters: AnnexAFilters = {},
) {
  let filtered = items;
  if (filters.section) filtered = filtered.filter((i) => i.annex_section === filters.section);
  if (filters.decision) filtered = filtered.filter((i) => i.manager_decision === filters.decision);

  const data: AnnexAEvidenceEnriched[] = filtered.map((i) => ({
    ...i,
    care_event: careEventRef(findCareEvent(i.care_event_id)),
  }));

  const sectionKeys = [...new Set(items.map((i) => i.annex_section))].sort();
  const sections = sectionKeys.map((key) => {
    const secItems = items.filter((i) => i.annex_section === key);
    const approved_count = secItems.filter((i) => APPROVED_DECISIONS.includes(i.manager_decision)).length;
    const pending_count = secItems.filter((i) => i.manager_decision === "pending").length;
    return {
      key,
      label: key,
      evidence_count: secItems.length,
      approved_count,
      pending_count,
      stale_count: 0,
      has_gap: approved_count === 0,
    };
  });

  const approved_count = items.filter((i) => APPROVED_DECISIONS.includes(i.manager_decision)).length;
  const rejected_count = items.filter((i) => i.manager_decision === "rejected").length;
  const pending_decisions = items.filter((i) => i.manager_decision === "pending").length;
  const gaps = sections.filter((s) => s.has_gap).map((s) => s.key);
  // No evidence at all means no sections to score — unmeasured, not inspection-ready.
  const readiness_score = rate(sections.filter((s) => !s.has_gap).length, sections.length);

  return {
    data,
    meta: {
      readiness_score,
      total_evidence: items.length,
      pending_decisions,
      approved_count,
      rejected_count,
      sections,
      gaps,
      stale_count: 0,
    },
  };
}

// ── Care-event-backed task queues (oversight + reg 40) ─────────────────────────

export interface QueueTask {
  id: string;
  title: string;
  description: string;
  category: string;
  priority: "urgent" | "high" | "medium" | "low";
  status: "pending" | "in_progress" | "returned" | "completed";
  due_date: string | null;
  completed_at: string | null;
  completed_by: string | null;
  /** Regulation 40 queue only. */
  decision?: Reg40Decision | null;
  evidence_note: string | null;
  home_id: string;
  care_event: CareEventRef | null;
}

/** A manager has signed the entry off. */
export function isReviewed(ce: CareEvent): boolean {
  return ce.status === "verified" || ce.status === "locked";
}

/** "active" is everything still to be decided; anything else is a task's own status. */
const hasStatus = (task: QueueTask, status: string) =>
  status === "active" ? task.status !== "completed" : task.status === status;

export function careEventToOversightTask(ce: CareEvent): QueueTask {
  const urgent = ce.is_safeguarding || ce.is_significant;
  const completed = isReviewed(ce);
  return {
    id: ce.id,
    title: ce.title || "Care event — manager review",
    description: excerpt(ce.content, 200),
    category: "manager_oversight",
    priority: urgent ? "urgent" : "medium",
    status: completed ? "completed" : ce.status === "returned" ? "returned" : "pending",
    due_date: ce.event_date,
    completed_at: completed ? ce.manager_review_at ?? null : null,
    completed_by: completed ? ce.manager_id ?? null : null,
    evidence_note: ce.manager_review_note ?? ce.manager_notes ?? null,
    home_id: ce.home_id,
    care_event: careEventRef(ce),
  };
}

export function careEventToReg40Task(ce: CareEvent): QueueTask {
  const urgent = ce.is_safeguarding;
  // Signing the entry off is not an answer to "does Ofsted need to be told?".
  const completed = Boolean(ce.reg40_decision);
  return {
    id: ce.id,
    title: ce.title || "Care event — Reg 40 triage",
    description: excerpt(ce.content, 200),
    category: "reg40_triage",
    priority: urgent ? "urgent" : "high",
    status: completed ? "completed" : "pending",
    due_date: ce.event_date,
    completed_at: ce.reg40_decided_at ?? null,
    completed_by: ce.reg40_decided_by ?? null,
    decision: ce.reg40_decision ?? null,
    evidence_note: ce.reg40_decision_note ?? null,
    home_id: ce.home_id,
    care_event: careEventRef(ce, { excerpt: true }),
  };
}

export interface OversightFilters {
  status?: string | null;
  priority?: string | null;
  child_id?: string | null;
}

export function buildOversightQueue(events: CareEvent[], today: string, filters: OversightFilters = {}) {
  let tasks = events.map(careEventToOversightTask);
  const { status } = filters;
  if (filters.priority) tasks = tasks.filter((t) => t.priority === filters.priority);
  if (filters.child_id) tasks = tasks.filter((t) => t.care_event?.child_id === filters.child_id);

  const active = tasks.filter((t) => t.status !== "completed").length;
  const urgent = tasks.filter((t) => t.priority === "urgent" && t.status !== "completed").length;
  const overdue = tasks.filter((t) => t.due_date && t.due_date < today && t.status !== "completed").length;

  // Counted before the status filter: a list of finished work must not say that
  // nothing is waiting.
  return {
    data: status ? tasks.filter((t) => hasStatus(t, status)) : tasks,
    meta: { total: tasks.length, active, urgent, overdue },
  };
}

export interface Reg40Filters {
  status?: string | null;
  child_id?: string | null;
}

export function buildReg40Queue(events: CareEvent[], today: string, filters: Reg40Filters = {}) {
  let tasks = events.map(careEventToReg40Task);
  const { status } = filters;
  if (filters.child_id) tasks = tasks.filter((t) => t.care_event?.child_id === filters.child_id);

  const active = tasks.filter((t) => t.status !== "completed").length;
  const overdue = tasks.filter((t) => t.due_date && t.due_date < today && t.status !== "completed").length;

  return {
    data: status ? tasks.filter((t) => hasStatus(t, status)) : tasks,
    meta: { total: tasks.length, active, overdue }, // before the status filter, as above
  };
}

// ── Reg 40 → notifiable event (when a manager triages "notify_ofsted") ─────────
//
// Best-effort mapping of a care event's category to a notifiable-event type; the
// manager refines it before it is actually submitted.
export function reg40NotifiableEventType(ce: CareEvent): NotifiableEventType {
  const cat = (ce.category ?? "").toLowerCase();
  if (cat.includes("restraint")) return "restraint";
  if (cat.includes("abscond") || cat.includes("missing")) return "absconding";
  if (cat.includes("allegation")) return "allegation_against_staff";
  if (cat.includes("police")) return "police_involvement";
  if (ce.is_safeguarding || cat.includes("protection") || cat.includes("safeguard")) return "child_protection";
  return "serious_incident";
}

// Builds a *pending* notifiable event from a triaged care event. It is queued in
// `ofsted_status: "pending"` with no notification recorded — a human still has to
// review and submit it. This never sends anything to Ofsted.
//
// Its date is the day it happened, not the day it was triaged: how quickly Ofsted
// was told is measured from it.
export function buildReg40NotifiableDraft(
  ce: CareEvent,
  opts: { reportedBy: string; note?: string | null },
): NewRecord<NotifiableEvent> {
  const emptyNotification = { body: "", notified_date: null, method: "", reference: null };
  return {
    date: ce.event_date,
    event_type: reg40NotifiableEventType(ce),
    child_id: ce.child_id,
    summary: ce.title || "Reg 40 notifiable event",
    detail: opts.note ? `${ce.content}\n\nWhy Ofsted needs to be told: ${opts.note}` : ce.content,
    immediate_action: "", // the manager is asked why, not what was done
    reported_by: opts.reportedBy,
    ofsted_status: "pending", // queued for a human to notify — NOT sent
    ofsted: { ...emptyNotification },
    local_authority: { ...emptyNotification },
    placing: { ...emptyNotification },
    follow_up: "",
    lesson_learned: "",
  };
}
