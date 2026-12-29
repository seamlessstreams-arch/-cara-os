// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/voice-of-child
//
// POST    /api/cara/voice-of-child                 — summarise voice across a
//                                                    batch of records, persist
//                                                    a draft summary
// GET     /api/cara/voice-of-child?id=...          — fetch a single summary
// GET     /api/cara/voice-of-child?childId=...     — list summaries for a child
// PATCH   /api/cara/voice-of-child                 — manager edit / approve /
//                                                    reject / request rewrite /
//                                                    shared with the child
//
// Every state change is audit-logged in voice_summary_audit_log.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { decideDraft, draftDatabase, logDraftEvent, notKept, run, type DraftKind } from "@/lib/cara/draft-review";
import { ENGINE_VERSION, summariseVoice, type SourceRecord } from "@/lib/cara/voiceOfChildSummariser";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { rejectFutureDates } from "@/lib/http/retrospective-dates";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { requireChild, textOf } from "@/lib/recording/read-input";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { generateId } from "@/lib/utils";

const SUMMARY: DraftKind = {
  table: "voice_summaries",
  history: "voice_summary_audit_log",
  key: "summary_id",
  wording: { editedNarrative: "narrative_draft", editedOfstedSummary: "ofsted_summary" },
};

// ─── POST: analyse + persist ─────────────────────────────────────────────────

export const POST = saving("This summary", async (req: NextRequest) => {
  const actor = await requirePermissionAsync(req, PERMISSIONS.CREATE_DAILY_LOG);
  if (actor instanceof NextResponse) return actor;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const childId = await requireChild(body.childId);
  const records = Array.isArray(body.records) ? (body.records as SourceRecord[]) : [];
  if (records.length === 0) throw new InputError("Please add at least one record to summarise.");
  for (const record of records) {
    if (!textOf(record?.recordId) || !textOf(record.recordType) || !textOf(record.recordDate) || !textOf(record.recordText)) {
      throw new InputError("Every record needs its type, its date and its words.");
    }
    const inFuture = rejectFutureDates({ ...record }, ["recordDate"]);
    if (inFuture) return inFuture;
  }

  const childPseudonym = textOf(body.childPseudonym) || undefined;
  const summary = await summariseVoice({
    childId,
    childPseudonym,
    periodStart: textOf(body.periodStart) || undefined,
    periodEnd: textOf(body.periodEnd) || undefined,
    records,
    knownChildContext: textOf(body.knownChildContext) || undefined,
    enableLlm: body.enableLlm === undefined ? undefined : body.enableLlm === true,
  });

  const db = body.persist === false ? null : draftDatabase();
  if (!db) return NextResponse.json({ data: { summary, persisted: false, caraLabel: summary.caraLabel } });

  const summaryId = generateId("voc");
  await run(db.from("voice_summaries").insert({
    id: summaryId,
    child_id: childId,
    child_pseudonym: childPseudonym ?? null,
    home_id: tenantHomeId(),
    status: "draft",
    narrative_draft: summary.narrativeDraft,
    ofsted_summary: summary.ofstedSummary,
    themes_present: summary.themesPresent,
    themes_absent: summary.themesAbsent,
    direct_quotes: summary.directQuotes,
    paraphrased_expressions: summary.paraphrasedExpressions,
    what_child_appears_to_want: summary.whatChildAppearsToWant,
    what_child_appears_to_need: summary.whatChildAppearsToNeed,
    what_child_appears_to_fear: summary.whatChildAppearsToFear,
    rights_or_wishes_unmet: summary.rightsOrWishesUnmet,
    per_record_contributions: summary.perRecordContributions,
    overall_voice_capture_quality: summary.overallVoiceCaptureQuality,
    suggested_actions: summary.suggestedActionsToStrengthenVoice,
    regulatory_links: summary.regulatoryLinks,
    records_considered: summary.recordsConsidered,
    period_start: summary.periodStart ?? null,
    period_end: summary.periodEnd ?? null,
    aria_confidence: summary.caraConfidence, // the column has kept Cara's old name
    llm_used: summary.llmUsed,
    engine_version: summary.engineVersion,
    generated_at: summary.generatedAt,
  }));
  await logDraftEvent(db, SUMMARY, summaryId, actor, "draft_generated", {
    engineVersion: ENGINE_VERSION,
    llmUsed: summary.llmUsed,
    recordsConsidered: summary.recordsConsidered,
    overallVoiceCaptureQuality: summary.overallVoiceCaptureQuality,
  });

  return NextResponse.json({ data: { summaryId, summary, persisted: true, caraLabel: summary.caraLabel } });
});

// ─── GET: fetch summaries ────────────────────────────────────────────────────

export const GET = loading("This summary", async (req: NextRequest) => {
  const actor = await requirePermissionAsync(req, PERMISSIONS.VIEW_YOUNG_PEOPLE);
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("Voice summaries");

  const id = req.nextUrl.searchParams.get("id");
  const childId = req.nextUrl.searchParams.get("childId");
  if (id) {
    const [[summary], history] = await Promise.all([
      run(db.from("voice_summaries").select("*").eq("id", id)),
      run(db.from("voice_summary_audit_log").select("*").eq("summary_id", id).order("created_at")),
    ]);
    if (!summary) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json({ data: { ...summary, voice_summary_audit_log: history } });
  }
  if (childId) {
    const data = await run(
      db.from("voice_summaries")
        .select("id, status, generated_at, overall_voice_capture_quality, records_considered, period_start, period_end")
        .eq("child_id", childId)
        .order("generated_at", { ascending: false }),
    );
    return NextResponse.json({ data });
  }
  return NextResponse.json({ error: "Provide ?id or ?childId" }, { status: 400 });
});

// ─── PATCH: manager decision ─────────────────────────────────────────────────

export const PATCH = saving("This decision", async (req: NextRequest) => {
  const actor = await requirePermissionAsync(req, PERMISSIONS.ADD_OVERSIGHT);
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("Voice summaries");
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;
  const id = textOf(body.summaryId);

  if (body.decision === "shared_with_child") {
    const [draft] = await run(db.from("voice_summaries").select("*").eq("id", id));
    if (!draft) return NextResponse.json({ error: "Not found." }, { status: 404 });
    if (draft.status !== "approved") throw new InputError("Please approve the summary before sharing it with the child.");
    await logDraftEvent(db, SUMMARY, id, actor, "shared_with_child", {});
    return NextResponse.json({ data: { draft, decision: body.decision }, not_updated: [] });
  }
  return decideDraft(db, SUMMARY, id, actor, body);
});
