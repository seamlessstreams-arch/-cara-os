// The Staff Competence Passport on a LIVE home. The page only listed people who already had a record,
// so with none it loaded for ever, and its buttons sent the record's id in place of the person's.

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

import { GET, POST } from "@/app/api/intelligence/competence/route";
import { passportFor } from "@/lib/intelligence/competence-passport";
import { CARER, HOME, MANAGER, openHome, send, signIn } from "@/lib/test-utils/live-home";
import { storage } from "@/lib/test-utils/strict-supabase";
import { todayStr } from "@/lib/utils";

const path = "/api/intelligence/competence";
const passport = async (id: string) =>
  (await send(GET, "GET", `${path}?passports=1`)).body.richRecords.find((r: { id: string }) => r.id === id) as ReturnType<typeof passportFor>;

beforeEach(() => { openHome(); signIn(MANAGER); });

describe("the competence passport on a live home", () => {
  it("lists everyone who works there, claiming nothing about people with no record", async () => {
    const { status, body } = await send(GET, "GET", `${path}?passports=1`);
    expect(status).toBe(200);
    expect(body.richRecords.map((r: { name: string }) => r.name).sort()).toEqual(["Test Carer", "Test Manager"]);
    expect(body.richRecords[0].passport.every((p: { status: string }) => p.status === "not_recorded")).toBe(true);
    expect(body.richRecords[0].competencyFlags).toEqual([]);
  });

  it("keeps every restriction, dated and in the name of the manager who is signed in", async () => {
    const first = { staffId: CARER, restriction: { restriction: "Cannot lone work", reason: "Awaiting the outcome of a review", appliedBy: "Somebody Else" } };
    expect((await send(POST, "POST", path, first)).status).toBe(200);
    expect((await send(POST, "POST", path, { staffId: CARER, restriction: { restriction: "Cannot administer medication", reason: "Training is out of date" } })).status).toBe(200);
    const saved = await passport(CARER);
    expect(saved.restrictions.map((r) => r.restriction)).toEqual(["Cannot lone work", "Cannot administer medication"]);
    expect(saved.restrictions[0]).toMatchObject({ reason: "Awaiting the outcome of a review", appliedBy: "Test Manager", appliedDate: todayStr() });
    expect(storage.rows("staff_competence_records")).toHaveLength(1);
    expect(storage.rows("staff_competence_records")[0]).toMatchObject({ staff_id: CARER, home_id: HOME, created_by: MANAGER });
  });

  it("marks mandatory training complete without touching the restrictions", async () => {
    await send(POST, "POST", path, { staffId: CARER, restriction: { restriction: "Cannot lone work", reason: "New starter" } });
    await send(POST, "POST", path, { staffId: CARER, mandatoryTrainingComplete: true });
    const saved = await passport(CARER);
    expect(saved.passport.find((p) => p.label === "Mandatory Training")?.status).toBe("valid");
    expect(saved.restrictions).toHaveLength(1);
  });

  it("refuses a care worker, a stranger and a restriction with no reason", async () => {
    expect((await send(POST, "POST", path, { staffId: "99999999-9999-4999-8999-999999999999", mandatoryTrainingComplete: true })).status).toBe(404);
    const blank = await send(POST, "POST", path, { staffId: CARER, restriction: { restriction: "Cannot lone work", reason: " " } });
    expect(blank).toMatchObject({ status: 400, body: { error: "The reason is needed before this can be saved." } });
    signIn(CARER);
    expect((await send(POST, "POST", path, { staffId: CARER, mandatoryTrainingComplete: true })).status).toBe(403);
    expect(storage.rows("staff_competence_records")).toHaveLength(0);
  });

  it("says so when the database refuses", async () => {
    storage.refuse.add("staff_competence_records");
    expect((await send(POST, "POST", path, { staffId: CARER, mandatoryTrainingComplete: true })).status).toBe(503);
  });
});
