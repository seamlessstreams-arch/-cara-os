// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/pattern-detection
//
// GET  — Analyse patterns for a child over a configurable window
// POST — Analyse patterns from provided event data (for testing/preview)
// ══════════════════════════════════════════════════════════════════════════════

import { readJsonBody } from "@/lib/http/read-json";
import { NextRequest, NextResponse } from "next/server";
import { analysePatterns, type TimelineEvent } from "@/lib/cara/pattern-detection";
import { dal } from "@/lib/db/dal";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { daysFromNow } from "@/lib/utils";
import type { Incident } from "@/types";

// ── Demo data ───────────────────────────────────────────────────────────────

function getDemoEvents(childId: string): TimelineEvent[] {
  const today = new Date();
  const d = (daysAgo: number) => new Date(today.getTime() - daysAgo * 86400000).toISOString().slice(0, 10);

  return [
    // Sunday pattern — incidents cluster on Sundays (contact day)
    { id: "evt_1", date: d(3), time: "18:30", category: "incident", severity: 3, childId, tags: ["verbal"], moodBefore: 4, moodAfter: 2 },
    { id: "evt_2", date: d(10), time: "19:15", category: "incident", severity: 2, childId, tags: ["verbal"], moodBefore: 3, moodAfter: 2 },
    { id: "evt_3", date: d(17), time: "18:00", category: "aggression", severity: 3, childId, moodBefore: 3, moodAfter: 1 },
    { id: "evt_4", date: d(24), time: "17:45", category: "incident", severity: 2, childId, tags: ["property"], moodBefore: 4, moodAfter: 2 },

    // Family contact preceding negative events
    { id: "evt_5", date: d(3), time: "15:00", category: "family_contact", childId, moodBefore: 3, moodAfter: 2 },
    { id: "evt_6", date: d(10), time: "15:00", category: "family_contact", childId, moodBefore: 4, moodAfter: 3 },
    { id: "evt_7", date: d(17), time: "14:30", category: "family_contact", childId, moodBefore: 3, moodAfter: 2 },
    { id: "evt_8", date: d(24), time: "15:00", category: "family_contact", childId, moodBefore: 4, moodAfter: 2 },

    // Sleep disruption pattern — evening
    { id: "evt_9", date: d(2), time: "22:30", category: "sleep_disruption", childId },
    { id: "evt_10", date: d(5), time: "23:00", category: "sleep_disruption", childId },
    { id: "evt_11", date: d(9), time: "22:15", category: "sleep_disruption", childId },
    { id: "evt_12", date: d(14), time: "23:30", category: "sleep_disruption", childId },

    // Positive activities — increasing trend
    { id: "evt_13", date: d(25), category: "positive_activity", childId, tags: ["cooking"] },
    { id: "evt_14", date: d(20), category: "positive_activity", childId, tags: ["sports"] },
    { id: "evt_15", date: d(15), category: "positive_activity", childId, tags: ["cooking"] },
    { id: "evt_16", date: d(10), category: "positive_activity", childId, tags: ["music"] },
    { id: "evt_17", date: d(7), category: "positive_activity", childId, tags: ["DofE"] },
    { id: "evt_18", date: d(5), category: "positive_activity", childId, tags: ["cooking"] },
    { id: "evt_19", date: d(3), category: "positive_activity", childId, tags: ["sports"] },
    { id: "evt_20", date: d(1), category: "positive_activity", childId, tags: ["art"] },

    // Key work sessions
    { id: "evt_21", date: d(21), category: "key_work", childId },
    { id: "evt_22", date: d(14), category: "key_work", childId },
    { id: "evt_23", date: d(7), category: "key_work", childId },

    // Mood low events
    { id: "evt_24", date: d(3), time: "17:00", category: "mood_low", childId, moodBefore: 2, moodAfter: 2 },
    { id: "evt_25", date: d(10), time: "16:30", category: "mood_low", childId, moodBefore: 2, moodAfter: 2 },

    // School absence
    { id: "evt_26", date: d(8), category: "school_absence", childId },
    { id: "evt_27", date: d(11), category: "school_absence", childId },
  ];
}

// ── GET: Analyse patterns from database ─────────────────────────────────────

export async function GET(req: NextRequest) {
  try {
    const childId = req.nextUrl.searchParams.get("childId") ?? "child_jordan";
    const days = parseInt(req.nextUrl.searchParams.get("days") ?? "28", 10);

    if (!isSupabaseEnabled()) {
      // Demo mode
      const demoEvents = getDemoEvents(childId);
      const analysis = analysePatterns(demoEvents, childId, days);
      return NextResponse.json({ ok: true, data: analysis });
    }

    if (!(await dal.youngPeople.findAll()).some((child) => child.id === childId)) {
      return NextResponse.json({ error: "Please choose a child." }, { status: 404 });
    }
    const cutoff = daysFromNow(-days);
    const [incidents, logs, missing] = await Promise.all([
      dal.incidents.findAll({ child_id: childId }),
      dal.dailyLog.findAll({ child_id: childId, days }),
      dal.missingEpisodes.findAll({ child_id: childId }),
    ]);
    const events: TimelineEvent[] = [
      ...incidents.filter((incident) => incident.date >= cutoff).map((incident) => ({
        id: incident.id,
        date: incident.date,
        time: incident.time || undefined,
        category: mapIncidentType(incident.type),
        severity: SEVERITY[incident.severity],
        childId,
      })),
      ...logs.flatMap((log) => {
        const category = mapLogType(log.entry_type, log.mood_score ?? undefined, log.content);
        return category ? [{ id: log.id, date: log.date, time: log.time || undefined, category, childId, context: log.content }] : [];
      }),
      ...missing.filter((episode) => episode.date_missing >= cutoff).map((episode) => ({
        id: episode.id,
        date: episode.date_missing,
        time: episode.time_missing || undefined,
        category: "missing" as const,
        severity: 4,
        childId,
      })),
    ];

    const analysis = analysePatterns(events, childId, days);
    return NextResponse.json({ ok: true, data: analysis });
  } catch (err) {
    console.error("[cara/pattern-detection] GET error:", err);
    return NextResponse.json({ error: "Failed to analyse patterns" }, { status: 500 });
  }
}

// ── POST: Analyse provided events ──────────────────────────────────────────

export async function POST(req: NextRequest) {
  try {
    const __jb0 = await readJsonBody(req); if (!__jb0.ok) return __jb0.response; const body = __jb0.data;
    const { events, childId, days } = body;

    if (!events || !Array.isArray(events) || events.length === 0) {
      return NextResponse.json({ error: "events array is required" }, { status: 400 });
    }

    const analysis = analysePatterns(events, childId ?? "child_unknown", days ?? 28);
    return NextResponse.json({ ok: true, data: analysis });
  } catch (err) {
    console.error("[cara/pattern-detection] POST error:", err);
    return NextResponse.json({ error: "Failed to analyse patterns" }, { status: 500 });
  }
}

// ── Type mapping helpers ────────────────────────────────────────────────────

/** The engine scores severity from 1 to 5. */
const SEVERITY: Record<Incident["severity"], number> = { low: 2, medium: 3, high: 4, critical: 5 };

function mapIncidentType(type?: string): TimelineEvent["category"] {
  if (!type) return "incident";
  const t = type.toLowerCase();
  if (t.includes("restraint")) return "restraint";
  if (t.includes("missing") || t.includes("absent")) return "missing";
  if (t.includes("self") && t.includes("harm")) return "self_harm";
  if (t.includes("aggression") || t.includes("assault")) return "aggression";
  if (t.includes("damage") || t.includes("property")) return "property_damage";
  if (t.includes("police")) return "police_involvement";
  return "incident";
}

function mapLogType(entryType: string, mood?: number, content?: string): TimelineEvent["category"] | null {
  const t = entryType.toLowerCase();
  if (t === "contact" || t === "family_contact") return "family_contact";
  if (t === "key_work") return "key_work";
  if (t === "positive" || t === "activity") return "positive_activity";
  if (t === "education" && content?.toLowerCase().includes("absent")) return "school_absence";
  if (mood !== undefined && mood <= 2) return "mood_low";
  if (mood !== undefined && mood >= 4) return "mood_high";
  return null; // Skip general entries without clear category
}
