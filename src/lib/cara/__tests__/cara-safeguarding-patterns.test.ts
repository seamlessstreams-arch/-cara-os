// ══════════════════════════════════════════════════════════════════════════════
// Cara Safeguarding pattern engine tests
// ══════════════════════════════════════════════════════════════════════════════

import { describe, it, expect } from "vitest";
import { db } from "@/lib/db/store";
import {
  runSafeguardingScan,
  listSafeguardingPatterns,
  listEarlyWarnings,
} from "@/lib/cara/cara-safeguarding-patterns";
import { runPostSaveIntelligence } from "@/lib/cara/post-save-intelligence";
import { todayStr } from "@/lib/utils";

const HOME_ID = "home_oak_sg_test";
const CHILD_ID = "yp_sg_test";

function todayMinus(days: number): string {
  // UTC throughout: parsing todayStr() gives UTC midnight, so the day shift
  // must stay in UTC too — a local setDate lands an hour off across a DST
  // boundary and toISOString().slice(0,10) then names the wrong day.
  const [y, m, d] = todayStr().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
}

function makeIncidentFor(
  homeId: string,
  childId: string,
  severity: "low" | "medium" | "high" | "critical",
  date: string,
  time = "14:00",
) {
  return db.incidents.create({
    reference: `INC-${Math.random().toString(36).slice(2, 8)}`,
    type: "physical_intervention",
    severity,
    child_id: childId,
    date,
    time,
    location: null,
    description: "test",
    immediate_action: "test",
    reported_by: "u1",
    witnesses: [],
    body_map_required: false,
    body_map_completed: false,
    body_map_url: null,
    notifications: [],
    requires_oversight: true,
    oversight_note: null,
    oversight_by: null,
    oversight_at: null,
    status: "open",
    outcome: null,
    lessons_learned: null,
    linked_task_ids: [],
    linked_document_ids: [],
    home_id: homeId,
  });
}

function makeIncident(
  severity: "low" | "medium" | "high" | "critical",
  date: string,
  time = "14:00",
) {
  return makeIncidentFor(HOME_ID, CHILD_ID, severity, date, time);
}

function makeMissingFor(
  homeId: string,
  childId: string,
  dateMissing: string,
  riskLevel: "low" | "medium" | "high" | "critical",
) {
  return db.missingEpisodes.create({
    child_id: childId,
    date_missing: dateMissing,
    time_missing: "14:00",
    date_returned: null,
    time_returned: null,
    duration_hours: null,
    risk_level: riskLevel,
    location_last_seen: "park",
    return_location: null,
    reported_to_police: true,
    police_reference: null,
    reported_to_la: false,
    la_notified_at: null,
    return_interview_completed: false,
    return_interview_by: null,
    return_interview_date: null,
    return_interview_notes: null,
    contextual_safeguarding_risk: false,
    linked_incident_id: null,
    pattern_notes: null,
    status: "returned",
    home_id: homeId,
  });
}

describe("runSafeguardingScan", () => {
  it("produces an empty result with no records", async () => {
    const result = await runSafeguardingScan("home_with_no_records_at_all");
    expect(result.patterns).toHaveLength(0);
    expect(result.warnings).toHaveLength(0);
    expect(result.inspected.incidents).toBe(0);
  });

  it("detects repeat missing episodes and emits an early warning", async () => {
    makeMissingFor(HOME_ID, CHILD_ID, todayMinus(2), "high");
    makeMissingFor(HOME_ID, CHILD_ID, todayMinus(5), "medium");

    const r = await runSafeguardingScan(HOME_ID);
    const repeat = r.patterns.find((p) => p.pattern_type === "repeat_missing");
    expect(repeat).toBeDefined();
    expect(repeat!.severity).toBe("critical");
    expect(repeat!.is_ai_draft).toBe(true);
    const warning = r.warnings.find((w) => w.warning_type === "repeat_missing");
    expect(warning).toBeDefined();
    expect(warning!.recommended_action).toMatch(/contextual safeguarding/i);
  });

  it("names the child, never their record number, in what people read", async () => {
    const home = "home_oak_sg_names";
    makeMissingFor(home, "yp_alex", todayMinus(2), "high");
    makeMissingFor(home, "yp_alex", todayMinus(5), "medium");
    await runSafeguardingScan(home);

    expect((await listSafeguardingPatterns(home)).map((p) => p.title)).toEqual(["2 missing episodes — Alex"]);
    expect((await listEarlyWarnings(home)).map((w) => w.title)).toEqual(["2 missing episodes — Alex"]);
  });

  it("is idempotent: running twice does not create duplicate patterns or warnings", async () => {
    makeIncident("low", todayMinus(10));
    makeIncident("medium", todayMinus(5));
    makeIncident("critical", todayMinus(1));
    const a = await runSafeguardingScan(HOME_ID);
    const b = await runSafeguardingScan(HOME_ID);
    const escalA = a.patterns.filter((p) => p.pattern_type === "escalating_severity");
    const escalB = b.patterns.filter((p) => p.pattern_type === "escalating_severity");
    expect(escalA.length).toBeGreaterThanOrEqual(1);
    expect(escalB.length).toBeGreaterThanOrEqual(1);
    // Same id reused for the open pattern
    expect(escalA[0].id).toBe(escalB[0].id);

    const allOpen = db.caraSafeguardingPatterns.findOpen(HOME_ID);
    const escalCount = allOpen.filter(
      (p) => p.pattern_type === "escalating_severity" && p.child_id === CHILD_ID,
    ).length;
    expect(escalCount).toBe(1);
  });

  it("flags oversight gap when an incident has been awaiting oversight for >= 3 days", async () => {
    makeIncident("medium", todayMinus(7));
    const r = await runSafeguardingScan(HOME_ID);
    const gap = r.patterns.find((p) => p.pattern_type === "oversight_gap");
    expect(gap).toBeDefined();
  });

  it("detects night-time clustering when 40%+ of incidents fall between 9pm and 6am", async () => {
    makeIncident("medium", todayMinus(3), "23:00");
    makeIncident("medium", todayMinus(4), "01:00");
    makeIncident("medium", todayMinus(5), "22:00");
    const r = await runSafeguardingScan(HOME_ID);
    const night = r.patterns.find((p) => p.pattern_type === "night_time_cluster");
    expect(night).toBeDefined();
  });
});

describe("safeguarding scan — dual-mode list helpers + auto-run on save", () => {
  it("list helpers return empty for a missing home id and never throw", async () => {
    // Mirrors the suggested-records fix: an empty id must not reach the uuid
    // filter on the live path (it throws → 503); both paths yield empty instead.
    await expect(listSafeguardingPatterns("")).resolves.toEqual([]);
    await expect(listEarlyWarnings("")).resolves.toEqual([]);
  });

  it("list helpers surface the scan's persisted patterns and warnings for a home", async () => {
    const home = "home_oak_sg_list";
    const child = "yp_sg_list";
    makeMissingFor(home, child, todayMinus(2), "high");
    makeMissingFor(home, child, todayMinus(5), "high");

    await runSafeguardingScan(home);

    const patterns = await listSafeguardingPatterns(home);
    const warnings = await listEarlyWarnings(home);
    expect(
      patterns.some((p) => p.pattern_type === "repeat_missing" && p.child_id === child),
    ).toBe(true);
    expect(
      warnings.some((w) => w.warning_type === "repeat_missing" && w.child_id === child),
    ).toBe(true);
  });

  it("re-runs the scan after a scan-input save, but not after a non-input save", async () => {
    const home = "home_oak_sg_autorun";
    const child = "yp_sg_autorun";
    makeIncidentFor(home, child, "low", todayMinus(10));
    makeIncidentFor(home, child, "medium", todayMinus(5));
    makeIncidentFor(home, child, "critical", todayMinus(1));

    const incidentSave = await runPostSaveIntelligence({
      homeId: home,
      childId: child,
      sourceTable: "incidents",
      sourceId: "inc_autorun",
      title: "Physical intervention — critical",
      summary: "test",
      eventType: "physical_intervention",
      createdBy: "u1",
    });
    expect(incidentSave.safeguardingRescanTriggered).toBe(true);
    const patterns = await listSafeguardingPatterns(home);
    expect(patterns.some((p) => p.pattern_type === "escalating_severity")).toBe(true);

    // A complaint is not a scan input, so saving one must not trigger a rescan.
    const complaintSave = await runPostSaveIntelligence({
      homeId: home,
      childId: child,
      sourceTable: "cs_complaints",
      sourceId: "cmp_autorun",
      title: "Complaint",
      summary: "test",
      eventType: "complaint",
      createdBy: "u1",
    });
    expect(complaintSave.safeguardingRescanTriggered).toBe(false);
  });
});
