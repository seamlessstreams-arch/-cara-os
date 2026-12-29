// ══════════════════════════════════════════════════════════════════════════════
// A child's report on a LIVE home, from the first draft to the filing cabinet.
//
// In December 2026 none of this worked away from the demo: the screens sent a home
// called "demo-home" that the database refuses, signed every step "demo-user", and
// kept their errors in the browser's console. A locked report could still be
// reworded, and a report about one child drew on records about the others.
// ══════════════════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_CARA_MODE = "live";
  process.env.SUPABASE_HOME_ID = "11111111-1111-4111-8111-111111111111";
  process.env.SHIFT_BASED_ACCESS_ENFORCED = "false";
});
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/test-utils/strict-supabase")).strictSupabase());
vi.mock("@/lib/supabase/auth", async () => {
  const { signedIn } = await import("@/lib/test-utils/live-home");
  return { resolveStaffSession: async () => signedIn.current };
});
const answer = vi.hoisted(() => ({ prompt: "", words: null as string | null }));
vi.mock("@/lib/cara/ai/provider", () => ({
  generateCaraContent: async () => ({ content: answer.words ?? "", provider: answer.words ? "anthropic" : "error", model: "t", wasSanitised: false }),
  generateCaraJSON: async (request: { userPrompt: string }) => {
    answer.prompt += request.userPrompt;
    return { data: null, raw: "", error: "nothing set up" };
  },
}));

import { POST as decide } from "@/app/api/cara/reports/[id]/approve/route";
import { POST as file } from "@/app/api/cara/reports/[id]/file/route";
import { POST as lock } from "@/app/api/cara/reports/[id]/lock/route";
import { POST as toReg45 } from "@/app/api/cara/reports/[id]/reg45/route";
import { GET as open, PUT as edit } from "@/app/api/cara/reports/[id]/route";
import { POST as generate } from "@/app/api/cara/reports/generate/route";
import { GET as list } from "@/app/api/cara/reports/list/route";
import { CARER, CHILD, HOME, MANAGER, openHome, send, signedIn, signIn } from "@/lib/test-utils/live-home";
import { storage } from "@/lib/test-utils/strict-supabase";

const BROTHER = "55555555-5555-4555-8555-555555555555";
const ask = {
  homeId: "demo-home", requestedBy: "demo-user", childId: CHILD, reportType: "weekly_child_report", audience: "internal_manager",
  dateRangeStart: "2026-02-01", dateRangeEnd: "2026-02-07",
};
const start = async () => (await send(generate, "POST", "/api/cara/reports/generate", ask)).body.data.report.id as string;
const step = (handler: typeof decide, id: string, body: object = {}) => send(handler, "POST", `/api/cara/reports/${id}`, body, { id });

beforeEach(() => {
  openHome();
  answer.prompt = "";
  answer.words = null;
  storage.add("young_people", {
    id: BROTHER, home_id: HOME, first_name: "Another", last_name: "Child", date_of_birth: "2012-01-01",
    placement_start: "2026-01-01", local_authority: "n/a", legal_status: "n/a",
  });
  for (const [child_id, content] of [[CHILD, "This child's evening."], [BROTHER, "Somebody else's evening."]]) {
    storage.add("daily_log_entries", { home_id: HOME, child_id, date: "2026-02-07", entry_type: "general", content, staff_id: CARER });
  }
});

describe("a child's report", () => {
  it("is stored for this home, under the person signed in, from this child's records only", async () => {
    const id = await start();
    expect(storage.rows("child_reports")).toEqual([expect.objectContaining({ id, home_id: HOME, child_id: CHILD, status: "draft", requested_by: CARER })]);
    expect(storage.rows("child_report_sections").length).toBeGreaterThan(0);
    expect(answer.prompt).toContain("This child's evening.");
    expect(answer.prompt).not.toContain("Somebody else's evening.");
    expect((await send(list, "GET", "/api/cara/reports/list?homeId=demo-home")).body.data.map((r: { id: string }) => r.id)).toEqual([id]);
  });

  it("is not left half stored, and says so", async () => {
    storage.refuse.add("child_report_sections");
    const { status, body } = await send(generate, "POST", "/api/cara/reports/generate", ask);
    expect(status).toBe(503);
    expect(body.error).toMatch(/has not been saved/);
    expect(storage.rows("child_reports")).toEqual([]);
  });

  it("can't be approved by a care worker, or before the sections Cara couldn't write are written", async () => {
    const id = await start();
    expect((await step(decide, id, { decision: "submit" })).status).toBe(200);
    expect((await step(decide, id, { decision: "approve" })).status).toBe(403);
    signIn(MANAGER);
    const refused = await step(decide, id, { decision: "approve" });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/until somebody has written/);
    expect(storage.rows("child_reports")[0]).toMatchObject({ status: "pending_review", approved_by: null });
  });

  it("is reworded by hand, approved, locked, filed once and used as evidence once; then it can't be changed", async () => {
    signIn(MANAGER);
    const id = await start();
    const { sections } = (await send(open, "GET", `/api/cara/reports/${id}`, undefined, { id })).body.data;
    const write = (sectionId: string) => send(edit, "PUT", `/api/cara/reports/${id}`, { action: "update_section", sectionId, content: "Written by hand, in enough words to be evidence." }, { id });
    for (const section of sections) expect((await write(section.id)).status).toBe(200);

    expect((await step(file, id)).status).toBe(400);
    for (const [handler, body] of [[decide, { decision: "submit" }], [decide, { decision: "approve", approvedBy: "demo-user" }], [lock, {}]] as const) {
      expect((await step(handler as typeof decide, id, body)).status).toBe(200);
    }
    expect(storage.rows("child_reports")[0]).toMatchObject({ status: "locked", approved_by: MANAGER, locked_by: MANAGER });
    expect((await write(sections[0].id)).status).toBe(400);

    for (let i = 0; i < 2; i++) {
      expect((await step(file, id)).status).toBe(200);
      expect((await step(toReg45, id)).status).toBe(200);
    }
    expect(storage.rows("documents")).toEqual([expect.objectContaining({ linked_child_id: CHILD, created_by: MANAGER })]);
    const evidence = storage.rows("regulation45_evidence_items").map((e) => e.source_record_id);
    expect(evidence.length).toBeGreaterThan(0);
    expect(new Set(evidence).size).toBe(evidence.length);
  });

  it("goes back with the manager's reason, and needs one", async () => {
    signIn(MANAGER);
    const id = await start();
    await step(decide, id, { decision: "submit" });
    expect((await step(decide, id, { decision: "reject" })).status).toBe(400);
    expect((await step(decide, id, { decision: "reject", reason: "Say what went well." })).status).toBe(200);
    expect(storage.rows("child_reports")[0]).toMatchObject({ status: "rejected", rejection_reason: "Say what went well.", reviewed_by: MANAGER });
  });

  it("isn't opened, listed or written for somebody who hasn't signed in", async () => {
    const id = await start();
    signedIn.current = null;
    expect((await send(generate, "POST", "/api/cara/reports/generate", ask)).status).toBe(401);
    expect((await send(list, "GET", "/api/cara/reports/list")).status).toBe(401);
    expect((await send(open, "GET", `/api/cara/reports/${id}`, undefined, { id })).status).toBe(401);
  });
});
