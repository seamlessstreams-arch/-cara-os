// Concerns people raise, and records about how staff behave, on a LIVE home.
// The shared address served these lists to anyone signed in, and a concern ticked
// "Raise anonymously" was stored with the name of whoever typed it.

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

import { GET, PATCH, POST } from "@/app/api/v1/[...slug]/route";
import type { RawClient } from "@/lib/supabase/loose-client";
import { createServerClient } from "@/lib/supabase/server";
import { CARER, MANAGER, openHome, send, signIn } from "@/lib/test-utils/live-home";
import { storage } from "@/lib/test-utils/strict-supabase";

const at = (slug: string, method: "GET" | "POST" | "PATCH", body?: object) =>
  send({ GET, POST, PATCH }[method], method, `/api/v1/${slug}`, body, { slug: [slug] });
const concern = { reference: "WB-1", summary: "Medicine cupboard left open", anonymous: true, raised_by: "Anonymous", assigned_to: "" };
/** Everything the home has stored, as text. */
const everything = () => JSON.stringify([storage.rows("generic_records"), storage.rows("cs_audit_log")]);

beforeEach(openHome);

describe("raising a concern", () => {
  it("stores an anonymous concern without anything that says who raised it", async () => {
    signIn(CARER);
    const { status, body } = await at("whistleblowing-records", "POST", { ...concern, staff_id: CARER, created_by: CARER });
    expect(status).toBe(201);
    expect(body.data).toMatchObject({ summary: concern.summary, raised_by: "Anonymous" });
    await vi.waitFor(() => expect(storage.rows("cs_audit_log")).toHaveLength(1));
    expect(storage.rows("cs_audit_log")[0]).toMatchObject({ performed_by: null, ip_address: null, user_agent: null, session_id: null });
    expect(everything()).not.toContain(CARER);
  });

  it("keeps the name on a concern that isn't anonymous", async () => {
    signIn(CARER);
    expect((await at("whistleblowing-records", "POST", { ...concern, anonymous: false, raised_by: CARER })).status).toBe(201);
    expect(storage.rows("generic_records")[0]).toMatchObject({ created_by: CARER });
  });

  it("lets only the people who deal with concerns read or change them", async () => {
    signIn(CARER);
    const { body } = await at("whistleblowing-records", "POST", concern);
    expect((await at("whistleblowing-records", "GET")).status).toBe(403);
    expect((await at("whistleblowing-records", "PATCH", { id: body.data.id, status: "resolved" })).status).toBe(403);
    // Sending it again with its id would change it, so that is refused too.
    expect((await at("whistleblowing-records", "POST", { ...concern, id: body.data.id, status: "resolved" })).status).toBe(403);
    signIn(MANAGER);
    const list = await at("whistleblowing-records", "GET");
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].status).toBeUndefined();
    expect((await at("whistleblowing-records", "PATCH", { id: body.data.id, status: "investigating" })).status).toBe(200);
  });
});

describe.each(["wb-investigation-records", "staff-disciplinary-records", "staff-grievance-records", "staff-exit-interview-records", "staff-sickness-records", "lado-referrals"])("%s", (slug) => {
  it("is closed to a care worker and open to the registered manager", async () => {
    signIn(MANAGER);
    const { status, body } = await at(slug, "POST", { summary: "A record" });
    expect(status).toBe(201);
    signIn(CARER);
    expect((await at(slug, "GET")).status).toBe(403);
    expect((await at(slug, "POST", { summary: "Another" })).status).toBe(403);
    expect((await at(slug, "PATCH", { id: body.data.id, summary: "Changed" })).status).toBe(403);
    signIn(MANAGER);
    expect((await at(slug, "GET")).body.data).toHaveLength(1);
  });
});

describe("somebody suspended, or who has left", () => {
  it.each([{ employment_status: "suspended" }, { employment_status: "left" }, { is_active: false }])("can't open them, whatever their role: %j", async (now) => {
    signIn(MANAGER);
    expect((await at("staff-disciplinary-records", "GET")).status).toBe(200);
    await (createServerClient() as unknown as RawClient).from("staff_members").update(now).eq("id", MANAGER);
    expect((await at("staff-disciplinary-records", "GET")).status).toBe(403);
    expect((await at("staff-disciplinary-records", "POST", { summary: "A record" })).status).toBe(403);
  });
});
