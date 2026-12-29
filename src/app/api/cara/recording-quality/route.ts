// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/recording-quality
//
// POST — Score a single recording for quality dimensions
// GET  — Score a batch of recent recordings for a home/child
// ══════════════════════════════════════════════════════════════════════════════

import { readJsonBody } from "@/lib/http/read-json";
import { homeFor } from "@/lib/supabase/tenant";
import { NextRequest, NextResponse } from "next/server";
import { scoreRecordingQuality, scoreBatch, type RecordingInput } from "@/lib/cara/recording-quality";
import { dal } from "@/lib/db/dal";
import { isSupabaseEnabled } from "@/lib/supabase/server";

// ── POST: Score a single recording ──────────────────────────────────────────

export async function POST(req: NextRequest) {
  try {
    const __jb0 = await readJsonBody(req); if (!__jb0.ok) return __jb0.response; const body = __jb0.data;
    const { content, entryType, moodScore, isSignificant, childName } = body;

    if (!content || typeof content !== "string") {
      return NextResponse.json({ error: "content is required" }, { status: 400 });
    }

    const input: RecordingInput = {
      content,
      entryType: entryType ?? "general",
      moodScore: moodScore ?? null,
      isSignificant: isSignificant ?? false,
      childName: childName ?? undefined,
    };

    const score = scoreRecordingQuality(input);
    return NextResponse.json({ ok: true, data: score });
  } catch (err) {
    console.error("[cara/recording-quality] POST error:", err);
    return NextResponse.json({ error: "Failed to score recording" }, { status: 500 });
  }
}

// ── GET: Batch score recent recordings ───────────────────────────────────────

export async function GET(req: NextRequest) {
  try {
    const homeId = homeFor(req.nextUrl.searchParams.get("homeId"));
    const childId = req.nextUrl.searchParams.get("childId");
    const days = parseInt(req.nextUrl.searchParams.get("days") ?? "7", 10);

    if (!isSupabaseEnabled()) {
      // Demo batch scoring
      const demoInputs: RecordingInput[] = [
        { content: "Alex had a good day. Went to school.", entryType: "general", moodScore: 4 },
        { content: 'Jordan was quiet this morning. Said "I just want to be left alone" when offered breakfast. Went to room at 8:15am. Came down at 10am in better spirits. Staff used PACE approach — offered choice of activities. Jordan chose cooking. Made pasta from scratch — seemed proud. Mood lifted noticeably by lunchtime.', entryType: "general", moodScore: 3, isSignificant: false },
        { content: 'Sam had a phone call with mum at 5pm. Was slightly anxious beforehand — fidgeting, asked twice if the call was definitely happening. The call lasted 20 minutes. Sam said afterwards "it was nice, she asked about my DofE". No distress observed. Will monitor mood over next 24 hours as previous calls have sometimes led to low mood the following day.', entryType: "contact", moodScore: 3 },
        { content: "Incident occurred. Verbal aggression.", entryType: "incident", isSignificant: true },
        { content: 'Key work session with Sam today. Discussed the upcoming DofE expedition. Sam expressed nervousness about sleeping away from home but said "I really want to do it". We talked about what to pack and coping strategies. Agreed action: Sam will write a list of worries to bring to next session. Follow-up session booked for Thursday.', entryType: "key_work", moodScore: 4 },
      ];

      const batchResult = scoreBatch(demoInputs);
      const individualScores = demoInputs.map((input, i) => ({
        index: i,
        entryType: input.entryType,
        ...scoreRecordingQuality(input),
      }));

      return NextResponse.json({
        ok: true,
        data: {
          batch: batchResult,
          individual: individualScores,
          period: { days, homeId, childId },
        },
      });
    }

    const logs = (await dal.dailyLog.findAll({ days, ...(childId ? { child_id: childId } : {}) })).slice(0, 50);

    if (logs.length === 0) {
      return NextResponse.json({
        ok: true,
        data: { batch: scoreBatch([]), individual: [], period: { days, homeId, childId } },
      });
    }

    const inputs: RecordingInput[] = logs.map((log) => ({
      content: log.content,
      entryType: log.entry_type,
      moodScore: log.mood_score,
      isSignificant: log.is_significant,
      recordedAt: log.created_at,
      eventTime: log.time ? `${log.date}T${log.time}` : log.date,
    }));

    const batchResult = scoreBatch(inputs);
    const individualScores = inputs.map((input, i) => ({
      index: i,
      entryType: input.entryType,
      ...scoreRecordingQuality(input),
    }));

    return NextResponse.json({
      ok: true,
      data: {
        batch: batchResult,
        individual: individualScores,
        period: { days, homeId, childId },
      },
    });
  } catch (err) {
    console.error("[cara/recording-quality] GET error:", err);
    return NextResponse.json({ error: "Failed to score batch" }, { status: 500 });
  }
}
