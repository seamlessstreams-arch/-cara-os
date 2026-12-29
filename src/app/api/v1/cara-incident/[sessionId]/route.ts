// ══════════════════════════════════════════════════════════════════════════════
// CARA — Cara INCIDENT MODE · SESSION API
// GET   /api/v1/cara-incident/[sessionId]  → full live bundle (timeline, checklist,
//                                            prompts, quality gate, child voice)
// PATCH /api/v1/cara-incident/[sessionId]  → { action: "end" | "notify_manager" |
//                                            "set_risk" | "toggle_step", ... }
//
// Manager notification records intent and creates a timeline entry — it never
// auto-sends anything externally.
// ══════════════════════════════════════════════════════════════════════════════

export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { INCIDENT_TYPES, type RiskLevel } from "@/lib/cara-incident/cara-incident-engine";
import { buildSessionBundle, changeSession, findSession, logIncidentAudit, peopleNames, type IncidentRecord } from "@/lib/cara-incident/incident-service";
import { managerToAlertId } from "@/lib/db/home-roles";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { writeAlert } from "@/lib/recording/write";
import { logRecordingFailure } from "@/lib/supabase/recording";

const RISKS = new Set(["low", "medium", "high"]);

const notFound = () => NextResponse.json({ ok: false, error: "Session not found." }, { status: 404 });

/** Send the alert, and say who it went to. Null when it could not be sent. */
async function alertManager({ session }: IncidentRecord, userId: string): Promise<string | null> {
  try {
    const managerId = await managerToAlertId();
    if (!managerId) return null;
    const names = await peopleNames();
    const type = INCIDENT_TYPES.find((t) => t.key === session.incident_type)?.label ?? session.incident_type;
    await writeAlert({
      recipientId: managerId,
      title: "Live incident: a manager is needed",
      body: `${names.staff(userId)} is dealing with an incident now and has asked for a manager. ${type}, ${names.child(session.child_id)}. Immediate risk: ${session.immediate_risk_level}.`,
      type: "incident",
      priority: "urgent",
      actionUrl: "/cara/incident-mode",
      entityType: "cara_incident_session",
      entityId: session.id,
    });
    return names.staff(managerId);
  } catch (err) {
    logRecordingFailure(`manager alert for incident session ${session.id}`, err);
    return null;
  }
}

export async function GET(_req: Request, ctx: { params: Promise<{ sessionId: string }> }) {
  const record = await findSession((await ctx.params).sessionId);
  if (!record) return notFound();
  return NextResponse.json({ data: await buildSessionBundle(record) });
}

export const PATCH = saving("This change", async (req: NextRequest, ctx: { params: Promise<{ sessionId: string }> }) => {
  const { sessionId } = await ctx.params;
  const auth = await getRequestIdentity(req);
  if (auth instanceof NextResponse) return auth;
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const user_id = auth.userId;
  const now = new Date().toISOString();
  const action = String(body.action ?? "");
  let record: IncidentRecord | null;

  if (action === "end") {
    let ended = false;
    record = await changeSession(sessionId, user_id, (session) => {
      if (session.ended_at) return;
      session.ended_at = now;
      session.incident_status = "ended";
      ended = true;
    });
    if (record && ended) await logIncidentAudit({ action_type: "incident_ended", user_id, child_id: record.session.child_id, source_id: sessionId });
  } else if (action === "notify_manager") {
    record = await findSession(sessionId);
    if (!record) return notFound();
    if (!record.session.manager_notified) {
      const manager = await alertManager(record, user_id);
      if (!manager) {
        return NextResponse.json({ ok: false, error: "Your manager has NOT been alerted. Phone them now." }, { status: 503 });
      }
      record = await changeSession(sessionId, user_id, (session, note) => {
        session.manager_notified = true;
        session.manager_notified_at = now;
        note("manager_notification", `Alert sent to ${manager} in Cara.`);
      });
      if (record) await logIncidentAudit({ action_type: "manager_notified", user_id, child_id: record.session.child_id, source_id: sessionId });
    }
  } else if (action === "set_risk") {
    const risk = String(body.risk ?? "");
    if (!RISKS.has(risk)) return NextResponse.json({ ok: false, error: "Invalid risk level." }, { status: 400 });
    record = await changeSession(sessionId, user_id, (session, note) => {
      const before = session.immediate_risk_level;
      if (before === risk) return;
      session.immediate_risk_level = risk as RiskLevel;
      note("risk_change", `Immediate risk reassessed: ${before} → ${risk}.`);
    });
  } else if (action === "toggle_step") {
    const step = String(body.step ?? "").trim();
    if (!step) return NextResponse.json({ ok: false, error: "Missing step key." }, { status: 400 });
    record = await changeSession(sessionId, user_id, (session) => {
      session.workflow_progress = { ...session.workflow_progress, [step]: !session.workflow_progress[step] };
    });
  } else {
    return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
  }

  if (!record) return notFound();
  return NextResponse.json({ ok: true, data: await buildSessionBundle(record) });
});
