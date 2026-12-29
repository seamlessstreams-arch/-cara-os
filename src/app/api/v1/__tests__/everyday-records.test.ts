// ══════════════════════════════════════════════════════════════════════════════
// The everyday records on a LIVE home: what the form says was saved, is stored.
//
// In December 2026 none of these reached live storage. Daily Log and Incidents
// were refused (a column the table doesn't have, a date the form never asked for)
// and the rest answered "saved" while keeping the record in memory until the next
// restart. Every test passed, because the stand-in they ran against accepts any
// write. This one refuses what the real database refuses.
// ══════════════════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_CARA_MODE = "live";
  process.env.SUPABASE_HOME_ID = "11111111-1111-4111-8111-111111111111";
});
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/test-utils/strict-supabase")).strictSupabase());
vi.mock("@/lib/supabase/auth", async () => {
  const { signedIn } = await import("@/lib/test-utils/live-home");
  return { resolveStaffSession: async () => signedIn.current };
});

import { GET, PATCH, POST } from "../[...slug]/route";
import { CARER, CHILD, HOME, MANAGER, openHome, send, signedIn } from "@/lib/test-utils/live-home";
import { storage } from "@/lib/test-utils/strict-supabase";

const save = (slug: string, body: object) => send(POST, "POST", `/api/v1/${slug}`, body, { slug: [slug] });
const list = async (slug: string) => (await send(GET, "GET", `/api/v1/${slug}`, undefined, { slug: [slug] })).body.data;

const incident = (over: object = {}) => ({
  child_id: CHILD, type: "behaviour_incident", severity: "high", date: "2026-02-01", time: "14:05",
  description: "What happened, in neutral words.", immediate_action: "What was done.", ...over,
});

beforeEach(openHome);

describe("a daily log entry", () => {
  it("is stored for this home, under the person signed in, and listed again", async () => {
    const { status, body } = await save("daily-log", {
      child_id: CHILD, date: "2026-02-01", time: "18:30", entry_type: "general", content: "A settled evening.", mood_score: 6,
      staff_id: "somebody_else", home_id: "another_home",
    });
    expect(status).toBe(201);
    expect(storage.rows("daily_log_entries")).toEqual([expect.objectContaining({
      id: body.data.id, home_id: HOME, child_id: CHILD, staff_id: CARER, content: "A settled evening.", mood_score: 6,
    })]);
    expect((await list("daily-log")).map((e: { id: string }) => e.id)).toEqual([body.data.id]);
  });

  it("is not invented: no child, no words or a date that hasn't come is sent back, and nothing is stored", async () => {
    const entry = { child_id: CHILD, date: "2026-02-01", entry_type: "general", content: "Words." };
    for (const wrong of [{ child_id: "" }, { child_id: MANAGER }, { content: "  " }, { date: "2999-01-01" }, { entry_type: "made_up" }]) {
      expect((await save("daily-log", { ...entry, ...wrong })).status, JSON.stringify(wrong)).toBe(400);
    }
    expect(storage.rows("daily_log_entries")).toEqual([]);
  });
});

describe("an incident", () => {
  it("is stored once, with the chronology entry, daily log line, tasks and alert it promises", async () => {
    const { status, body } = await save("incidents", incident());
    expect(status).toBe(201);
    expect(body.not_updated).toEqual([]);

    const id = body.data.id;
    expect(storage.rows("incidents")).toEqual([expect.objectContaining({ id, home_id: HOME, reported_by: CARER, requires_oversight: true })]);
    for (const table of ["chronology_entries", "daily_log_entries"]) {
      expect(storage.rows(table).map((r) => r.linked_incident_id), table).toEqual([id]);
    }
    const tasks = storage.rows("tasks");
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((t) => t.linked_incident_id === id && t.home_id === HOME)).toBe(true);
    expect(tasks.some((t) => t.assigned_to === MANAGER)).toBe(true);
    expect(storage.rows("notifications").map((n) => [n.recipient_id, n.entity_id])).toEqual([[MANAGER, id]]);
  });

  it("gets its own reference each time", async () => {
    const first = await save("incidents", incident()), second = await save("incidents", incident());
    expect(first.body.data.reference).not.toBe(second.body.data.reference);
  });

  it("goes to a manager when it is serious, whatever the form says", async () => {
    await save("incidents", incident({ severity: "critical", requires_oversight: false }));
    expect(storage.rows("incidents")[0].requires_oversight).toBe(true);
  });

  it("that can't be stored is never called saved, and leaves nothing half done", async () => {
    storage.refuse.add("incidents");
    const { status, body } = await save("incidents", incident());
    expect(status).toBe(503);
    expect(body.error).toMatch(/^This incident has not been saved/);
    for (const table of ["incidents", "tasks", "chronology_entries", "daily_log_entries", "notifications"]) expect(storage.rows(table), table).toEqual([]);
  });

  it("is kept when a follow-up fails, and staff are told which one", async () => {
    storage.refuse.add("notifications");
    const { status, body } = await save("incidents", incident());
    expect(status).toBe(201);
    expect(storage.rows("incidents")).toHaveLength(1);
    expect(body.linked_updates.join()).not.toMatch(/alerted/i);
    expect(body.not_updated.length).toBeGreaterThan(0);
  });
});

describe("a missing from care record", () => {
  it("is stored, and an unassessed risk stays unassessed rather than becoming a guess", async () => {
    const { status } = await save("missing-episodes", { child_id: CHILD, date_missing: "2026-02-01", time_missing: "", reported_to_police: false });
    expect(status).toBe(201);
    expect(storage.rows("missing_episodes")).toEqual([expect.objectContaining({ child_id: CHILD, created_by: CARER, risk_level: "not_assessed" })]);
    expect(storage.rows("notifications").map((n) => n.recipient_id)).toContain(MANAGER);
  });
});

describe("the other lists", () => {
  it("keep a record of any other kind in storage, not in memory", async () => {
    const { status, body } = await save("external-visitors", { visitor_name: "Test Visitor", created_by: "somebody_else" });
    expect(status).toBe(201);
    expect(storage.rows("generic_records")).toEqual([expect.objectContaining({ id: body.data.id, home_id: HOME, created_by: CARER })]);
    expect((await list("external-visitors"))[0]).toMatchObject({ id: body.data.id, visitor_name: "Test Visitor" });
  });

  it("say so when they can't be loaded, instead of looking empty", async () => {
    storage.unreadable.add("generic_records");
    const { status, body } = await send(GET, "GET", "/api/v1/external-visitors", undefined, { slug: ["external-visitors"] });
    expect(status).toBe(503);
    expect(body.error).toMatch(/could not be loaded/);
  });

  it("can't be written to by somebody who isn't signed in", async () => {
    signedIn.current = null;
    expect((await save("daily-log", { child_id: CHILD, content: "Words." })).status).toBe(401);
    expect((await save("external-visitors", { visitor_name: "Test Visitor" })).status).toBe(401);
    expect((await send(PATCH, "PATCH", "/api/v1/external-visitors/x", { visitor_name: "y" }, { slug: ["external-visitors", "x"] })).status).toBe(401);
    expect(storage.rows("generic_records")).toEqual([]);
  });
});
