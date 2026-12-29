import { describe, it, expect } from "vitest";
import { triggerEmergency, acknowledgeEmergency, resolveEmergency } from "../emergency-service";
import { db } from "@/lib/db/store";

const NOW = "2026-09-22T12:00:00.000Z";

describe("emergency service", () => {
  it("raises an alert and posts a privacy-safe broadcast to the emergency channel", async () => {
    const { alert, broadcast_message_id } = await triggerEmergency(
      { homeId: "home_oak", raisedBy: "staff_test_e1", raisedByName: "Test Worker", type: "fire", location: "kitchen" },
    );
    expect(alert.status).toBe("active");
    expect(alert.type).toBe("fire");
    expect(broadcast_message_id).toBeTruthy();

    // the broadcast message exists, is emergency priority, and is privacy-safe
    const msg = db.commsMessages.findById(broadcast_message_id!);
    expect(msg).toBeTruthy();
    expect(msg!.priority).toBe("emergency");
    expect(msg!.body).toMatch(/EMERGENCY/i);
    expect(msg!.body).toContain("Fire");
    expect(msg!.body).toContain("kitchen");
    // no child / medical / safeguarding detail leaks into the broadcast
    expect(msg!.body).not.toMatch(/child|medication|allegation|safeguarding|diagnos/i);
  });

  it("acknowledge adds a responder and is idempotent", async () => {
    const { alert } = await triggerEmergency(
      { homeId: "home_oak", raisedBy: "staff_test_e2", raisedByName: "Raiser", type: "medical" },
    );
    await acknowledgeEmergency(alert.id, "staff_resp", "Responder", NOW);
    const again = await acknowledgeEmergency(alert.id, "staff_resp", "Responder", NOW);
    expect(again?.responders).toHaveLength(1);
    expect(again?.responders[0].name).toBe("Responder");
  });

  it("resolve closes the alert and removes it from active", async () => {
    const { alert } = await triggerEmergency(
      { homeId: "home_oak", raisedBy: "staff_test_e3", raisedByName: "Raiser", type: "security" },
    );
    expect(db.emergencyAlerts.findActive("home_oak").some((a) => a.id === alert.id)).toBe(true);
    const resolved = await resolveEmergency(alert.id, "staff_mgr", "2026-09-22T12:30:00.000Z");
    expect(resolved?.status).toBe("resolved");
    expect(resolved?.resolved_by).toBe("staff_mgr");
    expect(db.emergencyAlerts.findActive("home_oak").some((a) => a.id === alert.id)).toBe(false);
  });

  it("acknowledging a resolved alert returns null", async () => {
    const { alert } = await triggerEmergency(
      { homeId: "home_oak", raisedBy: "staff_test_e4", raisedByName: "Raiser", type: "other" },
    );
    await resolveEmergency(alert.id, "m", NOW);
    expect(await acknowledgeEmergency(alert.id, "x", "X", NOW)).toBeNull();
  });

  it("resolve is idempotent — a second resolve keeps the first resolver and time", async () => {
    const { alert } = await triggerEmergency(
      { homeId: "home_oak", raisedBy: "staff_test_e5", raisedByName: "Raiser", type: "fire" },
    );
    await resolveEmergency(alert.id, "first_mgr", "2026-09-22T12:30:00.000Z");
    const second = await resolveEmergency(alert.id, "second_mgr", "2026-09-22T13:00:00.000Z");
    expect(second?.resolved_by).toBe("first_mgr"); // not overwritten
    expect(second?.resolved_at).toBe("2026-09-22T12:30:00.000Z");
  });
});
