// ══════════════════════════════════════════════════════════════════════════════
// Per-child chronology API — aggregates all significant events for a child
// into a single time-ordered list for inspection readiness and LAC reviews.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { careEventsDb, dal } from "@/lib/db";
import { db } from "@/lib/db/store";
import { loading } from "@/lib/http/storage-error";
import { missingRiskForScoring, missingRiskLabel } from "@/lib/missing/risk-level";
import { withShiftAccess } from "@/lib/permissions/with-shift-access";
import { readGenericRecords } from "@/lib/supabase/recording";
import { isSupabaseEnabled } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// ── Normalised chronology item ────────────────────────────────────────────────

export interface ChronologyItem {
  id: string;
  source_type:
    | "care_event"
    | "incident"
    | "missing_episode"
    | "behaviour_log"
    | "key_working"
    | "daily_log"
    | "risk_assessment"
    | "chronology_entry"
    | "family_time"
    | "lac_review"
    | "appointment"
    | "education";
  source_id: string;
  date: string;
  time: string | null;
  title: string;
  summary: string;
  severity: "routine" | "significant" | "critical";
  category: string;
  staff_id: string | null;
  links: { label: string; href: string }[];
  /** True for entries imported from a prior placement's chronology. */
  imported?: boolean;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function severityFromIncident(sev: string): "routine" | "significant" | "critical" {
  if (sev === "critical" || sev === "high") return "critical";
  if (sev === "medium") return "significant";
  return "routine";
}

function severityFromBehaviour(dir: string): "routine" | "significant" | "critical" {
  return dir === "negative" ? "significant" : "routine";
}

/** Entries that have been submitted, each in its latest version. Drafts go first:
 *  a half-finished amendment must not hide the entry it has not yet replaced. */
async function submittedCareEvents(childId: string) {
  const submitted = (await careEventsDb.careEvents.findByChild(childId)).filter((e) => e.status !== "draft");
  const replaced = new Set(submitted.map((e) => e.previous_version_id));
  return submitted.filter((e) => !replaced.has(e.id));
}

/** What these pages save on a live home. The dal reads some of them from other
 *  tables, which the pages don't write to. */
async function savedByItsPage<K extends "behaviourLog" | "riskAssessments" | "familyTimeSessions" | "lacReviews" | "appointments">(
  list: K, childId: string,
): Promise<ReturnType<(typeof db)[K]["findAll"]>> {
  const all = isSupabaseEnabled() ? await readGenericRecords(list) : db[list].findAll();
  return all.filter((record) => record.child_id === childId) as ReturnType<(typeof db)[K]["findAll"]>;
}

// Per-child chronology — child-record data, guarded by the permission engine.
async function getChronology(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: childId } = await params;

  if (!childId) {
    return NextResponse.json({ error: "Child ID required" }, { status: 400 });
  }

  const url = new URL(_req.url);
  const from  = url.searchParams.get("from");   // ISO date string filter
  const to    = url.searchParams.get("to");
  const types = url.searchParams.getAll("type"); // filter to specific source types
  const limit = parseInt(url.searchParams.get("limit") ?? "200", 10);

  const items: ChronologyItem[] = [];

  // Submitting a care event also writes it into the daily log and the chronology.
  // It is one event, so it is listed once: as the care event.
  const isCopy = (record: { care_event_id?: string | null }) =>
    Boolean(record.care_event_id) && (!types.length || types.includes("care_event"));

  // ── Care Events ───────────────────────────────────────────────────────────
  if (!types.length || types.includes("care_event")) {
    const events = await submittedCareEvents(childId);
    for (const ev of events) {
      const isSig = ev.category === "safeguarding" || ev.category === "missing_episode"
        || ev.category === "physical_intervention" || ev.category === "restraint"
        || ev.category === "health";
      items.push({
        id:          `ce:${ev.id}`,
        source_type: "care_event",
        source_id:   ev.id,
        date:        ev.event_date,
        time:        ev.event_time ?? null,
        title:       ev.title,
        summary:     ev.content?.slice(0, 200) ?? "",
        severity:    isSig ? "significant" : "routine",
        category:    ev.category,
        staff_id:    ev.staff_id,
        links:       [{ label: "Care Event", href: `/care-events/${ev.id}` }],
      });
    }
  }

  // ── Incidents ─────────────────────────────────────────────────────────────
  if (!types.length || types.includes("incident")) {
    const incidents = (await dal.incidents.findAll({ child_id: childId })).filter((i) => i.child_id === childId);
    for (const inc of incidents) {
      items.push({
        id:          `inc:${inc.id}`,
        source_type: "incident",
        source_id:   inc.id,
        date:        inc.date,
        time:        inc.time ?? null,
        title:       `Incident — ${inc.type.replace(/_/g, " ")}`,
        summary:     inc.description?.slice(0, 200) ?? "",
        severity:    severityFromIncident(inc.severity),
        category:    "incident",
        staff_id:    inc.reported_by ?? null,
        links:       [{ label: "Incidents", href: `/incidents` }],
      });
    }
  }

  // ── Missing Episodes ──────────────────────────────────────────────────────
  if (!types.length || types.includes("missing_episode")) {
    const missing = (await dal.missingEpisodes.findAll({ child_id: childId })).filter((m) => m.child_id === childId);
    for (const ep of missing) {
      items.push({
        id:          `me:${ep.id}`,
        source_type: "missing_episode",
        source_id:   ep.id,
        date:        ep.date_missing,
        time:        ep.time_missing ?? null,
        title:       `Missing from care${ep.date_returned ? " (returned)" : " — ACTIVE"}`,
        summary:     `${missingRiskLabel(ep.risk_level)}. ${ep.return_interview_completed ? "Return interview completed." : "Return interview pending."} Duration: ${ep.duration_hours != null ? `${ep.duration_hours}h` : "ongoing"}`,
        severity:    ["critical", "high"].includes(missingRiskForScoring(ep.risk_level)) ? "critical" : "significant",
        category:    "missing",
        staff_id:    null,
        links:       [{ label: "Missing from Care", href: `/missing-from-care` }],
      });
    }
  }

  // ── Behaviour Log ─────────────────────────────────────────────────────────
  if (!types.length || types.includes("behaviour_log")) {
    const bhvr = await savedByItsPage("behaviourLog", childId);
    for (const b of bhvr) {
      items.push({
        id:          `bh:${b.id}`,
        source_type: "behaviour_log",
        source_id:   b.id,
        date:        b.date,
        time:        b.time ?? null,
        title:       b.title || `Behaviour — ${b.direction}`,
        summary:     `Antecedent: ${b.antecedent?.slice(0, 100) || "—"} · Outcome: ${b.outcome?.slice(0, 100) || "—"}`,
        severity:    severityFromBehaviour(b.direction),
        category:    "behaviour",
        staff_id:    b.recorded_by ?? null,
        links:       [{ label: "Behaviour Log", href: `/behaviour-log` }],
      });
    }
  }

  // ── Key Working Sessions ──────────────────────────────────────────────────
  if (!types.length || types.includes("key_working")) {
    const sessions = await dal.keyWorkingSessions.findAll({ child_id: childId });
    for (const s of sessions) {
      items.push({
        id:          `kw:${s.id}`,
        source_type: "key_working",
        source_id:   s.id,
        date:        s.date,
        time:        null,
        title:       `Key work session — ${s.type.replace(/_/g, " ")}`,
        summary:     `Topics: ${(s.topics ?? []).join(", ") || "general"}. ${s.child_voice?.slice(0, 100) ?? ""}`,
        severity:    "routine",
        category:    "keywork",
        staff_id:    s.staff_id ?? null,
        links:       [{ label: "Key Working", href: `/child-keyworker-1to1-sessions` }],
      });
    }
  }

  // ── Daily Log (significant entries only) ──────────────────────────────────
  if (!types.length || types.includes("daily_log")) {
    const logs = (await dal.dailyLog.findByChild(childId)).filter((l) => l.is_significant && !isCopy(l));
    for (const l of logs) {
      items.push({
        id:          `dl:${l.id}`,
        source_type: "daily_log",
        source_id:   l.id,
        date:        l.date,
        time:        l.time ?? null,
        title:       `Daily log — ${l.entry_type}`,
        summary:     l.content?.slice(0, 200) ?? "",
        severity:    "significant",
        category:    l.entry_type,
        staff_id:    l.staff_id ?? null,
        links:       [{ label: "Daily Log", href: `/daily-log` }],
      });
    }
  }

  // ── Risk Assessments ──────────────────────────────────────────────────────
  if (!types.length || types.includes("risk_assessment")) {
    const risks = await savedByItsPage("riskAssessments", childId);
    for (const r of risks) {
      items.push({
        id:          `ra:${r.id}`,
        source_type: "risk_assessment",
        source_id:   r.id,
        date:        r.assessed_date,
        time:        null,
        title:       `Risk assessment — ${r.domain?.replace(/_/g, " ") ?? "general"}`,
        summary:     `Level: ${r.current_level}. ${r.contingency_plan?.slice(0, 100) ?? ""}`,
        severity:    r.current_level === "high" || r.current_level === "very_high" ? "significant" : "routine",
        category:    "risk",
        staff_id:    null,
        links:       [{ label: "Risk Assessments", href: `/risk-assessments` }],
      });
    }
  }

  // ── Chronology entries (manually recorded) ───────────────────────────────
  if (!types.length || types.includes("chronology_entry")) {
    const entries = (await dal.chronology.findByChild(childId)).filter((e) => !isCopy(e));
    for (const e of entries) {
      items.push({
        id:          `chr:${e.id}`,
        source_type: "chronology_entry",
        source_id:   e.id,
        date:        e.date,
        time:        e.time ?? null,
        title:       e.title,
        summary:     e.description?.slice(0, 200) ?? "",
        severity:    e.significance === "critical" ? "critical" : e.significance === "significant" ? "significant" : "routine",
        category:    e.category,
        staff_id:    e.recorded_by ?? null,
        links:       [],
        imported:    e.imported === true,
      });
    }
  }

  // ── Family time / contact ────────────────────────────────────────────────
  if (!types.length || types.includes("family_time")) {
    const sessions = await savedByItsPage("familyTimeSessions", childId);
    for (const s of sessions) {
      const hasConcern = Array.isArray(s.concerns_raised) && s.concerns_raised.length > 0;
      const positives = Array.isArray(s.positive_observations) ? s.positive_observations.slice(0, 2).join("; ") : "";
      items.push({
        id:          `ft:${s.id}`,
        source_type: "family_time",
        source_id:   s.id,
        date:        s.date,
        time:        s.time ?? null,
        title:       `Family time — ${s.family_member_name || s.family_member || "family"}`,
        summary:     `${s.location ? `${String(s.location).replace(/_/g, " ")}. ` : ""}${hasConcern ? `Concerns: ${s.concerns_raised.join(", ")}` : positives || "Contact took place."}`.slice(0, 200),
        severity:    hasConcern ? "significant" : "routine",
        category:    "contact",
        staff_id:    s.supervised_by ?? null,
        links:       [{ label: "Family Time", href: `/family-time-supervision` }],
      });
    }
  }

  // ── LAC reviews ───────────────────────────────────────────────────────────
  if (!types.length || types.includes("lac_review")) {
    const reviews = await savedByItsPage("lacReviews", childId);
    for (const r of reviews) {
      const recs = Array.isArray(r.recommendations) ? r.recommendations.length : 0;
      items.push({
        id:          `lac:${r.id}`,
        source_type: "lac_review",
        source_id:   r.id,
        date:        r.date,
        time:        null,
        title:       `LAC review — ${(r.review_type ?? "statutory").replace(/_/g, " ")}`,
        summary:     `${r.venue ? `${r.venue}. ` : ""}IRO: ${r.iro ?? "—"}.${recs ? ` ${recs} recommendation(s).` : ""}`.slice(0, 200),
        severity:    "significant",
        category:    "review",
        staff_id:    null,
        links:       [{ label: "LAC Reviews", href: `/lac-reviews` }],
      });
    }
  }

  // ── Health appointments ───────────────────────────────────────────────────
  if (!types.length || types.includes("appointment")) {
    const appts = await savedByItsPage("appointments", childId);
    for (const a of appts) {
      items.push({
        id:          `apt:${a.id}`,
        source_type: "appointment",
        source_id:   a.id,
        date:        a.date,
        time:        a.time ?? null,
        title:       a.title || `Appointment — ${(a.type ?? "health").replace(/_/g, " ")}`,
        summary:     `${a.professional_name ? `${a.professional_name}. ` : ""}${a.outcome || a.status || ""}`.slice(0, 200),
        severity:    "routine",
        category:    "health",
        staff_id:    null,
        links:       [{ label: "Appointments", href: `/appointments` }],
      });
    }
  }

  // ── Education records ─────────────────────────────────────────────────────
  if (!types.length || types.includes("education")) {
    const edu = await dal.educationRecords.findByChild(childId);
    for (const e of edu) {
      items.push({
        id:          `edu:${e.id}`,
        source_type: "education",
        source_id:   e.id,
        date:        e.date,
        time:        null,
        title:       e.title || `Education — ${(e.record_type ?? "update").replace(/_/g, " ")}`,
        summary:     `${e.school ? `${e.school}. ` : ""}${e.details || e.outcome || ""}`.slice(0, 200),
        severity:    "routine",
        category:    "education",
        staff_id:    e.staff_id ?? null,
        links:       [{ label: "Education", href: `/education` }],
      });
    }
  }

  // ── Filter by date range ──────────────────────────────────────────────────
  let filtered = items;
  if (from) filtered = filtered.filter((i) => i.date >= from);
  if (to)   filtered = filtered.filter((i) => i.date <= to);

  // ── Sort chronologically desc ─────────────────────────────────────────────
  // A record saved without a date goes last.
  filtered.sort((a, b) => {
    const dateComp = (b.date ?? "").localeCompare(a.date ?? "");
    if (dateComp !== 0) return dateComp;
    return (b.time ?? "").localeCompare(a.time ?? "");
  });

  const total = filtered.length;
  const paged = filtered.slice(0, limit);

  // ── Stats ─────────────────────────────────────────────────────────────────
  const stats = {
    total,
    critical:    filtered.filter((i) => i.severity === "critical").length,
    significant: filtered.filter((i) => i.severity === "significant").length,
    incidents:   filtered.filter((i) => i.source_type === "incident").length,
    missing:     filtered.filter((i) => i.source_type === "missing_episode").length,
    keywork:     filtered.filter((i) => i.source_type === "key_working").length,
    behaviour:   filtered.filter((i) => i.source_type === "behaviour_log").length,
    contact:     filtered.filter((i) => i.source_type === "family_time").length,
    reviews:     filtered.filter((i) => i.source_type === "lac_review").length,
    health:      filtered.filter((i) => i.source_type === "appointment").length,
    education:   filtered.filter((i) => i.source_type === "education").length,
  };

  return NextResponse.json({ data: paged, stats, total });
}

export const GET = withShiftAccess("child_record", "view", loading("This child's chronology", getChronology));
