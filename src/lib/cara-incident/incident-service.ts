// ══════════════════════════════════════════════════════════════════════════════
// CARA — Cara INCIDENT MODE · SERVICE LAYER (server-side only)
//
// Session lifecycle, timeline writes, the GET bundle, and audit logging. All AI
// calls stay server-side (generateText). Audit entries are GDPR-light: they
// reference the session/entry ids rather than duplicating child narrative into
// the audit trail.
// ══════════════════════════════════════════════════════════════════════════════

import { dal } from "@/lib/db";
import { getStore } from "@/lib/db/store";
import { withSavedLists } from "@/lib/db/saved-lists";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { logRecordingFailure } from "@/lib/supabase/recording";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { generateId } from "@/lib/utils";
import type { AuditActionType } from "@/types/extended";
import {
  buildWorkflowChecklist, pickLivePrompts, computeIncidentQualityGate,
  CHILD_VOICE_PROMPTS, CHILD_DECLINED_PROMPTS, INCIDENT_DISCLAIMER, INCIDENT_TYPES, ENTRY_TYPES,
  type IncidentSession, type IncidentTimelineEntry, type RiskLevel,
} from "./cara-incident-engine";

/** Note what Cara's AI suggested or what somebody did about it. If that can't be
 *  stored it is logged: it must never stop somebody recording an incident. */
export async function logIncidentAudit(opts: {
  action_type: AuditActionType;
  user_id: string;
  child_id?: string;
  source_id?: string;
  note?: string;          // short, non-narrative metadata only
  approval_status?: string;
}): Promise<void> {
  try {
    await intelligenceDal.caraAuditTrail.create({
      home_id: tenantHomeId(),
      user_id: opts.user_id,
      child_id: opts.child_id,
      action_type: opts.action_type,
      source_table: "cara_incident_sessions",
      source_id: opts.source_id,
      human_edit: opts.note,
      approval_status: opts.approval_status,
    });
  } catch (err) {
    logRecordingFailure(`Cara audit entry ${opts.action_type}`, err);
  }
}

/** Everybody's name, read once. An id that belongs to nobody is shown as it is. */
export async function peopleNames(): Promise<{ child: (id: string) => string; staff: (id: string) => string }> {
  const [children, staff] = await Promise.all([dal.youngPeople.findAll(), dal.staff.findAll()]);
  const named = new Map([
    ...children.map((c) => [c.id, c.preferred_name || [c.first_name, c.last_name].filter(Boolean).join(" ")] as const),
    ...staff.map((s) => [s.id, s.full_name || [s.first_name, s.last_name].filter(Boolean).join(" ")] as const),
  ]);
  const nameOf = (id: string) => named.get(id) || id;
  return { child: nameOf, staff: nameOf };
}

/** A session and its timeline, oldest entry first. */
export interface IncidentRecord {
  session: IncidentSession;
  entries: IncidentTimelineEntry[];
}

const recordOf = (sessions: IncidentSession[], timeline: IncidentTimelineEntry[], sessionId: string): IncidentRecord | null => {
  const session = sessions.find((s) => s.id === sessionId);
  if (!session) return null;
  const entries = timeline
    .filter((e) => e.incident_session_id === sessionId)
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  return { session, entries };
};

export async function findSession(sessionId: string): Promise<IncidentRecord | null> {
  const [sessions, timeline] = await Promise.all([dal.caraIncidentSessions.findAll(), dal.caraIncidentTimeline.findAll()]);
  return recordOf(sessions, timeline, sessionId);
}

export async function startSession(opts: { child_id: string; incident_type: string; immediate_risk_level: RiskLevel; user_id: string }): Promise<IncidentSession> {
  const now = new Date().toISOString();
  const session: IncidentSession = {
    id: generateId("ais"),
    home_id: tenantHomeId(),
    child_id: opts.child_id,
    started_by_user_id: opts.user_id,
    started_at: now,
    ended_at: null,
    incident_type: opts.incident_type,
    incident_status: "active",
    immediate_risk_level: opts.immediate_risk_level,
    manager_notified: false,
    manager_notified_at: null,
    ai_support_used: true,
    final_record_created: false,
    workflow_progress: {},
    created_at: now,
    updated_at: now,
  };
  await dal.caraIncidentSessions.create(session);
  await logIncidentAudit({ action_type: "incident_started", user_id: opts.user_id, child_id: opts.child_id, source_id: session.id, note: `type=${opts.incident_type} risk=${opts.immediate_risk_level}` });
  return session;
}

/** Change a session and add to its timeline, stored together before this answers.
 *  Null when there is no such session. */
export async function changeSession(
  sessionId: string,
  userId: string,
  work: (session: IncidentSession, note: (entry_type: string, raw_text: string) => void) => void,
): Promise<IncidentRecord | null> {
  const added: IncidentTimelineEntry[] = [];
  const record = await withSavedLists(["caraIncidentSessions", "caraIncidentTimeline"], () => {
    const { caraIncidentSessions: sessions, caraIncidentTimeline: timeline } = getStore();
    const session = sessions.find((s) => s.id === sessionId);
    if (!session) return null;
    const now = new Date().toISOString();
    work(session, (entry_type, raw_text) => {
      const entry: IncidentTimelineEntry = {
        id: generateId("ait"),
        incident_session_id: session.id,
        home_id: session.home_id,
        child_id: session.child_id,
        user_id: userId,
        entry_type,
        raw_text,
        ai_rewritten_text: null,
        accepted_text: null,
        timestamp: now,
        created_at: now,
      };
      timeline.push(entry);
      added.push(entry);
    });
    session.updated_at = now;
    return recordOf(sessions, timeline, sessionId);
  });
  await Promise.all(added.map((entry) =>
    logIncidentAudit({ action_type: "timeline_entry_added", user_id: userId, child_id: entry.child_id, source_id: sessionId, note: `entry=${entry.id} type=${entry.entry_type}` })));
  return record;
}

export async function buildSessionBundle({ session, entries }: IncidentRecord) {
  const [names, promptBank] = await Promise.all([peopleNames(), dal.caraPromptBank.findAll()]);
  const steps = buildWorkflowChecklist(session.incident_type);
  const prompts = pickLivePrompts(session.incident_type, session.immediate_risk_level);
  // merge the home's ACTIVE custom co-regulation prompts (practice library) into live mode
  const custom = promptBank
    .filter((p) => p.custom && p.is_active && p.category === "co_regulation" && (!p.incident_type || p.incident_type === session.incident_type))
    .map((p) => String(p.prompt_text));
  prompts.immediate = [...new Set([...prompts.immediate, ...custom])].slice(0, 8);
  return {
    session,
    child_name: names.child(session.child_id),
    started_by_name: names.staff(session.started_by_user_id),
    timeline: entries,
    checklist: steps.map((s) => ({ ...s, completed: !!session.workflow_progress[s.key] })),
    prompts,
    gate: computeIncidentQualityGate({ session, entries }),
    child_voice_prompts: CHILD_VOICE_PROMPTS,
    child_declined_prompts: CHILD_DECLINED_PROMPTS,
    incident_types: INCIDENT_TYPES,
    entry_types: ENTRY_TYPES,
    disclaimer: INCIDENT_DISCLAIMER,
  };
}
