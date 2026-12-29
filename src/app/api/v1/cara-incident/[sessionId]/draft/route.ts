// ══════════════════════════════════════════════════════════════════════════════
// CARA — Cara INCIDENT MODE · DRAFT RECORD API
// POST /api/v1/cara-incident/[sessionId]/draft
//   {}                                   → generate draft (deterministic + optional
//                                          Cara rewrite when an LLM key is set)
//   { accept: true, confirm: true,
//     final_text, ai_suggested_text? }   → staff-confirmed acceptance: preserves
//                                          raw + AI suggestion + final version
//                                          (audit-safe), flags manager review
//
// AI never auto-submits: acceptance requires the staff member's explicit
// confirmation that the record is accurate. Original notes are never hidden.
// ══════════════════════════════════════════════════════════════════════════════

export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { dal } from "@/lib/db";
import { generateId, londonTimeStr } from "@/lib/utils";
import { invokeAiGateway } from "@/lib/cara/ai-gateway";
import {
  buildDeterministicDraft, computeIncidentQualityGate, CARA_INCIDENT_SYSTEM_PROMPT,
  INCIDENT_DISCLAIMER, INCIDENT_TYPES, type CaraRecordingReview,
} from "@/lib/cara-incident/cara-incident-engine";
import { changeSession, findSession, logIncidentAudit, peopleNames } from "@/lib/cara-incident/incident-service";
import { saving } from "@/lib/http/storage-error";
import { logRecordingFailure, recordingFailureReason } from "@/lib/supabase/recording";
import { readJsonBody } from "@/lib/http/read-json";

export const POST = saving("This record", async (req: NextRequest, ctx: { params: Promise<{ sessionId: string }> }) => {
  const { sessionId } = await ctx.params;
  const auth = await getRequestIdentity(req);
  if (auth instanceof NextResponse) return auth;
  const record = await findSession(sessionId);
  if (!record) return NextResponse.json({ ok: false, error: "Session not found." }, { status: 404 });
  const { session, entries } = record;

  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = (__parsed.data);
  const user_id = auth.userId;
  const gate = computeIncidentQualityGate({ session, entries });
  const name = (await peopleNames()).child(session.child_id);
  const clock = (at: string) => londonTimeStr(new Date(at));

  // ── Accept flow (staff-confirmed; audit-safe; never auto-submitted) ──────────
  if (body.accept === true) {
    if (body.confirm !== true) {
      return NextResponse.json({ ok: false, error: "Please confirm the record is accurate before accepting." }, { status: 400 });
    }
    const final_text = String(body.final_text ?? "").trim();
    if (!final_text) return NextResponse.json({ ok: false, error: "The final record text is empty." }, { status: 400 });

    const now = new Date().toISOString();
    const review: CaraRecordingReview = {
      id: generateId("arr"),
      home_id: session.home_id,
      child_id: session.child_id,
      user_id,
      incident_session_id: session.id,
      record_type: "incident_report",
      raw_text: entries.map((e) => `${clock(e.timestamp)} [${e.entry_type}] ${e.raw_text}`).join("\n"),
      ai_suggested_text: body.ai_suggested_text ? String(body.ai_suggested_text) : null,
      final_accepted_text: final_text,
      ai_quality_flags: gate.missing,
      staff_accepted: true,
      accepted_at: now,
      manager_review_required: true,
      manager_reviewed_by: null,
      manager_reviewed_at: null,
      created_at: now,
      updated_at: now,
    };
    await dal.caraRecordingReviews.create(review);
    // The record itself is stored. If the session can't be marked as written up, say so.
    const not_updated: string[] = [];
    try {
      await changeSession(sessionId, user_id, (open) => {
        open.final_record_created = true;
        open.incident_status = "record_created";
      });
    } catch (err) {
      logRecordingFailure(`marking incident session ${sessionId} as written up`, err);
      not_updated.push(`Marking this incident as written up: ${recordingFailureReason(err)}`);
    }
    await logIncidentAudit({ action_type: "ai_suggestion_accepted", user_id, child_id: session.child_id, source_id: session.id, note: `review=${review.id} (raw + AI + final preserved)`, approval_status: "pending_manager_review" });
    return NextResponse.json({ ok: true, data: { review_id: review.id, manager_review_required: true }, not_updated }, { status: 201 });
  }

  // ── Generate flow ─────────────────────────────────────────────────────────────
  const deterministic = buildDeterministicDraft({ session, entries, child_name: name });
  const label = INCIDENT_TYPES.find((t) => t.key === session.incident_type)?.label ?? session.incident_type;

  const facts = [
    `Incident type: ${label}. Child: ${name}.`,
    `Started ${clock(session.started_at)}${session.ended_at ? `, ended ${clock(session.ended_at)}` : ""}. Risk recorded: ${session.immediate_risk_level}. Manager notified: ${session.manager_notified ? "yes" : "no"}.`,
    "Timeline (verbatim staff notes — the ONLY source of facts):",
    ...entries.map((e) => `${clock(e.timestamp)} [${e.entry_type}] ${e.raw_text}`),
  ].join("\n");

  const result = await invokeAiGateway({ purpose: "cara_incident_draft", feature: "cara_incident_draft",
    systemPrompt: CARA_INCIDENT_SYSTEM_PROMPT,
    userPrompt: facts,
    temperature: 0.3,
    maxOutputTokens: 900,
  });
  const llmUsed = result.llmUsed && !!result.output?.trim();
  if (llmUsed) {
    await logIncidentAudit({ action_type: "ai_record_rewrite_generated", user_id, child_id: session.child_id, source_id: session.id, note: "draft rewrite generated (server-side)" });
  }

  return NextResponse.json({
    data: {
      deterministic_draft: deterministic,
      ai_draft: llmUsed ? result.output.trim() : null,
      llmUsed,
      llm_message: llmUsed ? null : "Cara's AI rewrite isn't configured in this environment — the factual draft below is assembled from your timeline and is complete on its own.",
      gate,
      disclaimer: INCIDENT_DISCLAIMER,
    },
  });
});
