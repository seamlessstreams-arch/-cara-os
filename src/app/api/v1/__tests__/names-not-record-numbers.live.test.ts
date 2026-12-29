// What these lists say on a LIVE home. The demo's ids read almost like names
// ("staff_ryan"), so printing the id went unnoticed; a real home's are uuids.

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

import { GET as activityFeed } from "@/app/api/v1/activity-feed/route";
import { GET as lessons } from "@/app/api/v1/cara-toolkit/lessons-learned/route";
import { GET as qualityGates } from "@/app/api/v1/quality-gate/route";
import { GET as shiftSummary } from "@/app/api/v1/shift-summary/route";
import { CARER, CHILD, HOME, MANAGER, openHome, send, signIn } from "@/lib/test-utils/live-home";
import { storage } from "@/lib/test-utils/strict-supabase";
import { todayStr } from "@/lib/utils";

const today = todayStr();

beforeEach(() => {
  openHome();
  signIn(MANAGER);
  storage.add("shifts", { home_id: HOME, staff_id: CARER, date: today, shift_type: "sleep_in", start_time: "22:00", end_time: "08:00", status: "scheduled" });
  storage.add("daily_log_entries", { home_id: HOME, child_id: CHILD, staff_id: CARER, date: today, time: "10:00", entry_type: "general", content: "Went swimming" });
  storage.add("incidents", {
    home_id: HOME, reference: "INC-1", type: "missing_from_care", severity: "high", child_id: CHILD, date: today, time: "18:00", status: "open",
    description: "Late home", immediate_action: "Looked for them", reported_by: CARER, requires_oversight: true, lessons_learned: "Agree the time home", oversight_by: MANAGER,
  });
});

/** Every piece of text a person would read: ids kept for links are left out. */
function wording(value: unknown, key = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((v) => wording(v, key));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => wording(v, k));
  return typeof value === "string" && !/(^|_)id$|Id$|^href$/.test(key) ? [value] : [];
}

describe.each([
  ["the activity feed", activityFeed, ["Test Carer — sleep in shift"]],
  ["the shift summary", shiftSummary, ["Test Carer"]],
  ["lessons learned", lessons, ["Test Manager"]],
])("%s", (_name, handler, expected) => {
  it("names people", async () => {
    const { status, body } = await send(handler as never, "GET", `/x?date=${today}&shift=sleep_in`);
    expect(status).toBe(200);
    const said = wording(body);
    for (const words of expected) expect(said).toContain(words);
    expect(said.filter((text) => text.includes(CHILD) || text.includes(CARER) || text.includes(MANAGER))).toEqual([]);
  });
});

it("the quality gates say which incident by its reference", async () => {
  const { body } = await send(qualityGates as never, "GET", "/api/v1/quality-gate");
  expect(body.data.entries).toEqual([expect.objectContaining({ recordType: "incidents", recordName: "INC-1" })]);
});
