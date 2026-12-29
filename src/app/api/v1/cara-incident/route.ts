// ══════════════════════════════════════════════════════════════════════════════
// CARA — Cara INCIDENT MODE API
// GET  /api/v1/cara-incident   → sessions (newest first) + children for selector
// POST /api/v1/cara-incident   → start an incident session
// ══════════════════════════════════════════════════════════════════════════════

export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { dal } from "@/lib/db";
import { INCIDENT_TYPES, INCIDENT_DISCLAIMER, type RiskLevel } from "@/lib/cara-incident/cara-incident-engine";
import { startSession, peopleNames } from "@/lib/cara-incident/incident-service";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";

const RISKS = new Set(["low", "medium", "high"]);

export async function GET() {
  const [sessionsList, timeline, children, names] = await Promise.all([
    dal.caraIncidentSessions.findAll(), dal.caraIncidentTimeline.findAll(), dal.youngPeople.findAll(), peopleNames(),
  ]);
  const sessions = [...sessionsList]
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
    .map((s) => ({
      ...s,
      child_name: names.child(s.child_id),
      entry_count: timeline.filter((e) => e.incident_session_id === s.id).length,
      type_label: INCIDENT_TYPES.find((t) => t.key === s.incident_type)?.label ?? s.incident_type,
    }));
  return NextResponse.json({
    data: {
      sessions,
      children: children.filter((c) => c.status === "current").map((c) => ({ id: c.id, name: names.child(c.id) })),
      incident_types: INCIDENT_TYPES,
      active: sessions.find((s) => s.incident_status === "active") ?? null,
      disclaimer: INCIDENT_DISCLAIMER,
    },
  });
}

export const POST = saving("This incident", async (req: NextRequest) => {
  const auth = await getRequestIdentity(req);
  if (auth instanceof NextResponse) return auth;
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const child_id = String(body.child_id ?? "").trim();
  const incident_type = String(body.incident_type ?? "").trim();
  const risk = String(body.immediate_risk_level ?? "medium");

  if (!child_id) return NextResponse.json({ ok: false, error: "Select the child first." }, { status: 400 });
  if (!INCIDENT_TYPES.some((t) => t.key === incident_type)) {
    return NextResponse.json({ ok: false, error: "Select an incident type." }, { status: 400 });
  }
  if (!(await dal.youngPeople.findById(child_id))) {
    return NextResponse.json({ ok: false, error: "Unknown child." }, { status: 400 });
  }

  const session = await startSession({
    child_id, incident_type,
    immediate_risk_level: (RISKS.has(risk) ? risk : "medium") as RiskLevel,
    user_id: auth.userId,
  });
  return NextResponse.json({ ok: true, data: session }, { status: 201 });
});
