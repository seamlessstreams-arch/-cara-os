import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";

// HR leg of the write-contract proofs (queue #96): the recording fake captures
// what the letters route persists (guardian review + letter + audit rows) and
// every payload key is checked against the promotion migration's columns. The
// person acting is always the one signed in, whatever the page sends.
const MANAGER = "11111111-1111-4111-8111-111111111111";
const EMPLOYEE = "22222222-2222-4222-8222-222222222222";

const session = vi.hoisted(() => ({ current: null as null | { userId: string; role: string; homeId: string } }));
vi.mock("@/lib/supabase/auth", () => ({ resolveStaffSession: async () => session.current }));
vi.mock("@/lib/supabase/server", async () => {
  const { makeFakeSupabaseModule } = await import("@/lib/test-utils/fake-supabase");
  return {
    ...makeFakeSupabaseModule({
      hr_process_guardian_reviews: [{ id: "rev-1" }],
      hr_letters: [{ id: "let-1" }],
      hr_audit_log: [],
      hr_process_guardian_audit_log: [],
      staff_members: [{ id: "22222222-2222-4222-8222-222222222222", first_name: "Test", last_name: "Person" }],
    }),
  };
});

import { recordedWrites, clearRecordedWrites } from "@/lib/test-utils/fake-supabase";
import { POST } from "../letters/route";

function columnsOf(table: string): Set<string> {
  const dir = path.join(process.cwd(), "supabase", "migrations");
  for (const f of fs.readdirSync(dir)) {
    const m = fs.readFileSync(path.join(dir, f), "utf8")
      .match(new RegExp(`create table if not exists ${table} \\(([^;]*?)\\n\\);`, "i"));
    if (!m) continue;
    const cols = new Set<string>();
    for (const line of m[1].split("\n")) {
      const cm = line.trim().match(/^"?([a-z0-9_]+)"?\s/);
      if (cm) cols.add(cm[1]);
    }
    return cols;
  }
  throw new Error(`no live migration creates ${table}`);
}

const draftLetter = () => POST(new NextRequest("http://localhost/api/hr/letters", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    actorUserId: "made-up-manager", actorRole: "ri",
    staffId: EMPLOYEE, letterType: "probation_review",
    letterContext: { recipientName: "Test Person", concernNarrative: "attendance pattern" },
  }),
}));

describe("HR letters write contract", () => {
  beforeEach(() => {
    clearRecordedWrites();
    session.current = { userId: MANAGER, role: "registered_manager", homeId: "h1" };
  });

  it("drafting a letter writes only columns the promotion migration creates", async () => {
    const res = await draftLetter();
    expect(res.status).toBe(200);
    expect(recordedWrites.map((w) => w.table)).toEqual([
      "hr_process_guardian_reviews", "hr_process_guardian_audit_log", "hr_letters", "hr_audit_log",
    ]);
    for (const w of recordedWrites) {
      const cols = columnsOf(w.table);
      const bad = Object.keys(w.payload as Record<string, unknown>).filter((k) => !cols.has(k));
      expect(bad, `${w.op} into ${w.table}`).toEqual([]);
    }
  });

  it("records the person signed in, not whoever the page says", async () => {
    await draftLetter();
    const log = recordedWrites.find((w) => w.table === "hr_audit_log")?.payload;
    expect(log).toMatchObject({ actor_user_id: MANAGER, actor_role: "rm" });
    expect(JSON.stringify(recordedWrites)).not.toContain("made-up-manager");
  });

  it("refuses a care worker and a stranger, and stores nothing", async () => {
    session.current = { userId: MANAGER, role: "residential_care_worker", homeId: "h1" };
    expect((await draftLetter()).status).toBe(403);
    session.current = null;
    expect((await draftLetter()).status).toBe(401);
    expect(recordedWrites).toEqual([]);
  });

  it("refuses a letter somebody drafts about themselves", async () => {
    session.current = { userId: EMPLOYEE, role: "registered_manager", homeId: "h1" };
    expect((await draftLetter()).status).toBe(400);
    expect(recordedWrites).toEqual([]);
  });
});
