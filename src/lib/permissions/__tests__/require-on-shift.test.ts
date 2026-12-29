import { describe, it, expect, afterEach } from "vitest";
import { requireOnShift } from "../require-on-shift";
import { db } from "@/lib/db/store";
import { todayStr } from "@/lib/utils";

afterEach(() => {
  delete process.env.SHIFT_BASED_ACCESS_ENFORCED;
});

const reqAs = (uid: string) => new Request("http://localhost/api/v1/incidents/x", { headers: { "x-user-id": uid } });

describe("requireOnShift (enforcement ON by default)", () => {
  it("allows a manager (returns null)", async () => {
    expect(await requireOnShift(reqAs("staff_darren"))).toBeNull(); // staff_darren = registered_manager
  });

  it("goes by the role the permission check found, not by a staff list that may be empty", async () => {
    const id = "somebody_the_list_does_not_hold";
    expect(await requireOnShift(reqAs(id), { userId: id, role: "registered_manager" })).toBeNull();
    expect((await requireOnShift(reqAs(id), { userId: id, role: "residential_care_worker" }))?.status).toBe(403);
  });

  it("blocks an off-shift general-staff user with a 403", async () => {
    const res = await requireOnShift(reqAs("ghost_rsw_offshift")); // unknown → rsw, off shift
    expect(res).not.toBeNull();
    expect(res!.status).toBe(403);
  });

  it("allows an on-shift general-staff user", async () => {
    const staffId = "staff_ros_onshift";
    const today = todayStr();
    db.shifts.create({
      staff_id: staffId, date: today, shift_type: "day", start_time: "08:00", end_time: "16:00",
      break_minutes: 0, actual_start: null, actual_end: null, clock_in_at: `${today}T08:00:00.000Z`,
      clock_out_at: null, overtime_minutes: 0, notes: null, status: "in_progress", is_open_shift: false,
      home_id: "home_oak", created_by: staffId, updated_by: staffId,
    });
    expect(await requireOnShift(reqAs(staffId))).toBeNull();
  });

  it("kill-switch (=false) lets everyone proceed", async () => {
    process.env.SHIFT_BASED_ACCESS_ENFORCED = "false";
    expect(await requireOnShift(reqAs("ghost_rsw_offshift"))).toBeNull();
  });
});
