// ══════════════════════════════════════════════════════════════════════════════
// Care Events on a LIVE home, from writing one to locking it.
//
// The old recorder answered before any database had, so a live home was told
// about records that were never stored. Here every claim in the reply is checked
// against what is in storage, and storage refuses what the real one refuses.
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

import { POST } from "@/app/api/v1/care-events/route";
import { PATCH } from "@/app/api/v1/care-events/[id]/route";
import { CARER, CHILD, MANAGER, openHome, send, signIn } from "@/lib/test-utils/live-home";
import { storage } from "@/lib/test-utils/strict-supabase";
import type { CareEvent, EvidencePrompt } from "@/types/care-events";
import { routeCareEvent } from "../route-care-event";
import { careEventsDb } from "@/lib/db";

const write = async (over: object = {}): Promise<CareEvent> => {
  const { status, body } = await send(POST, "POST", "/api/v1/care-events", {
    child_id: CHILD, category: "safeguarding", title: "Neutral title", content: "Neutral account of what happened.",
    event_date: "2026-02-01", event_time: "18:05", mood_score: 4, is_significant: true, ...over,
  });
  expect(status).toBe(201);
  return body.data;
};
const act = (id: string, body: object) => send(PATCH, "PATCH", `/api/v1/care-events/${id}`, body, { id });
const answers = (event: CareEvent) => Object.fromEntries((event.evidence_prompts ?? []).map((p: EvidencePrompt) => [p.id, "Answered."]));
const submit = (event: CareEvent) => act(event.id, { action: "submit", staff_signature: true, evidence_answers: answers(event) });
const stored = (id: string) => storage.rows("care_events").find((e) => e.id === id)!;

/** Everything a care event makes, and how each points back to it. */
const LINKED = ["daily_log_entries", "incidents", "tasks", "chronology_entries", "reg45_evidence_queue", "annex_a_evidence_queue", "care_event_routes"];
const made = () => Object.fromEntries(LINKED.map((t) => [t, storage.rows(t).length]));

beforeEach(openHome);

describe("writing one", () => {
  it("keeps everything the author gave, under their name, and makes nothing else yet", async () => {
    const event = await write();
    expect(stored(event.id)).toMatchObject({
      child_ids: [CHILD], title: "Neutral title", body: "Neutral account of what happened.",
      event_date: "2026-02-01", event_time: "18:05", mood_score: 4, is_significant: true, status: "draft",
    });
    expect(event.staff_id).toBe(CARER);
    expect((stored(event.id).evidence_prompts as unknown[]).length).toBeGreaterThan(0);
    expect(made()).toEqual(Object.fromEntries(LINKED.map((t) => [t, 0])));
    expect(storage.rows("care_event_audit_log").map((a) => a.action)).toEqual(["care_event_created"]);
  });
});

describe("submitting one", () => {
  it("needs the evidence questions answered and a signature", async () => {
    const event = await write();
    expect((await act(event.id, { action: "submit", staff_signature: true })).status).toBe(422);
    expect((await act(event.id, { action: "submit", evidence_answers: answers(event) })).status).toBe(422);
    expect(stored(event.id).status).toBe("draft");
  });

  it("stores every record it says it made, each pointing back to it", async () => {
    const event = await write();
    const { status, body } = await submit(event);
    expect(status).toBe(200);
    expect(body.result.errors).toEqual([]);
    for (const table of LINKED) {
      const rows = storage.rows(table);
      expect(rows.length, table).toBeGreaterThan(0);
      expect(rows.every((r) => r.care_event_id === event.id), table).toBe(true);
    }
    expect(storage.rows("child_daily_summaries")).toHaveLength(1);
    expect(storage.rows("notifications").map((n) => n.recipient_id)).toContain(MANAGER);
    expect(storage.rows("care_event_routes").every((r) => r.status === "completed")).toBe(true);
    expect(stored(event.id).staff_signature).toBeTruthy();
  });

  it("puts each kind of record in its own place", async () => {
    await submit(await write({ category: "education", title: "School visit" }));
    expect(storage.rows("cs_education_events")).toHaveLength(1);
    await submit(await write({ category: "missing_episode", title: "Late back" }));
    expect(storage.rows("missing_episodes")).toEqual([expect.objectContaining({ child_id: CHILD, risk_level: "not_assessed" })]);
    await submit(await write({ category: "health", title: "GP appointment" }));
    const kinds = storage.rows("generic_records").map((r) => r.record_type);
    expect(kinds).toEqual(expect.arrayContaining(["healthRecordEntries", "filingCabinet", "savedTimeMetrics"]));
  });

  it("only suggests evidence. Nothing counts until a manager says so", async () => {
    await submit(await write());
    for (const queue of ["reg45_evidence_queue", "annex_a_evidence_queue"]) {
      expect(storage.rows(queue).map((r) => [r.status, r.manager_id]), queue).toEqual(storage.rows(queue).map(() => ["pending", null]));
    }
  });

  it("can't be done twice, and running the routing again makes nothing new", async () => {
    const event = await write();
    await submit(event);
    const once = made();
    expect((await submit(event)).status).toBe(422);
    await routeCareEvent((await careEventsDb.careEvents.findById(event.id))!, CARER);
    expect(made()).toEqual(once);
  });
});

describe("when part of it can't be stored", () => {
  it("keeps the entry and the rest, says which part failed, and finishes it on a retry", async () => {
    const event = await write();
    storage.refuse.add("incidents");
    const { status, body } = await submit(event);

    expect(status).toBe(200);
    expect(body.result.errors.length).toBeGreaterThan(0);
    expect(stored(event.id).body).toBe("Neutral account of what happened.");
    expect(storage.rows("incidents")).toEqual([]);
    expect(storage.rows("daily_log_entries")).toHaveLength(1);
    const failed = storage.rows("care_event_routes").filter((r) => r.status === "failed");
    expect(failed.map((r) => r.route_type).sort()).toEqual(["incident", "safeguarding_record"]); // one record serves both
    expect(storage.rows("care_event_audit_log").map((a) => a.action)).toContain("care_event_route_failed");

    storage.refuse.clear();
    const before = made();
    expect((await act(event.id, { action: "retry" })).status).toBe(200);
    expect(storage.rows("incidents").map((i) => i.care_event_id)).toEqual([event.id]);
    expect(storage.rows("care_event_routes").filter((r) => r.status === "failed")).toEqual([]);
    expect(made()).toEqual({ ...before, incidents: 1 });
  });

  it("is an error, not a success, when the entry itself can't be stored", async () => {
    storage.refuse.add("care_events");
    const { status, body } = await send(POST, "POST", "/api/v1/care-events", { child_id: CHILD, category: "general", title: "Title", content: "Words." });
    expect(status).toBe(503);
    expect(body.error).toMatch(/has not been saved/);
  });
});

describe("a manager's decision", () => {
  it("is for managers: a care worker can't verify, return or lock", async () => {
    const event = await write();
    await submit(event);
    for (const action of ["verify", "return", "lock"]) {
      expect((await act(event.id, { action, manager_signature: true, return_reason: "x" })).status, action).toBe(403);
    }
    expect(stored(event.id).verified_at).toBeNull();
  });

  it("verifying needs a signature, records who and when, and leaves a locked entry unchangeable", async () => {
    const event = await write();
    await submit(event);
    signIn(MANAGER);
    expect((await act(event.id, { action: "verify" })).status).toBe(422);
    expect((await act(event.id, { action: "verify", manager_signature: true })).status).toBe(200);
    expect(stored(event.id)).toMatchObject({ status: "verified", verified_by: MANAGER });

    expect((await act(event.id, { action: "lock" })).status).toBe(200);
    for (const change of [{ action: "edit", title: "New", content: "New" }, { action: "submit", staff_signature: true }, { action: "return", return_reason: "x" }]) {
      expect((await act(event.id, change)).status, change.action).toBeGreaterThanOrEqual(403);
    }
    expect(stored(event.id)).toMatchObject({ status: "locked", title: "Neutral title" });
  });

  it("returning one keeps the manager's reason and tells the author", async () => {
    const event = await write();
    await submit(event);
    signIn(MANAGER);
    expect((await act(event.id, { action: "return" })).status).toBe(422);
    expect((await act(event.id, { action: "return", return_reason: "Please add who was there." })).status).toBe(200);
    expect(stored(event.id).status).toBe("returned");
    expect(storage.rows("notifications").filter((n) => n.recipient_id === CARER)).toHaveLength(1);
    expect(JSON.stringify(storage.rows("care_event_audit_log"))).toContain("Please add who was there.");
  });
});

describe("an amendment", () => {
  it("needs a reason, makes a new version, and leaves the verified one as it was", async () => {
    const event = await write();
    await submit(event);
    signIn(MANAGER);
    await act(event.id, { action: "verify", manager_signature: true });

    expect((await act(event.id, { action: "amend", content: "Corrected." })).status).toBe(422);
    const { status, body } = await act(event.id, { action: "amend", content: "Corrected.", amendment_reason: "The time was wrong." });
    expect(status).toBe(201);
    expect(stored(event.id)).toMatchObject({ body: "Neutral account of what happened.", status: "verified" });
    expect(stored(body.data.id)).toMatchObject({ body: "Corrected.", previous_version_id: event.id, version: 2, status: "draft", amendment_reason: "The time was wrong." });
  });
});
