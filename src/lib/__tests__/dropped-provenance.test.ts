// ══════════════════════════════════════════════════════════════════════════════
// Three places that took an actor and recorded nobody.
//
// Each of these accepted a `submittedBy` / `staffId` argument and then wrote a
// record that could not say who had acted. In every case the siblings around
// them do record it — which is what makes these omissions rather than
// decisions, and what made them findable: the accepted-but-unused parameter was
// the only trace.
//
//   approval-engine.submitForReview — reviewedBy/At and finalisedBy/At were
//     both stored; submission stored nothing.
//
//   linked-updates building-check + vehicle-defect — every sibling handler
//     credits its automation through trackTimeSaved. These two created the task
//     and the notification and credited nothing, so the home's own time-saved
//     figure under-reported the automation it had actually done.
// ══════════════════════════════════════════════════════════════════════════════

import { describe, it, expect } from "vitest";
import { CaraApprovalEngine } from "@/lib/cara/approval/approval-engine";
import { processBuildingCheckFail, processVehicleDefect } from "@/lib/db/linked-updates";
import { db, getStore } from "@/lib/db/store";

// ── Approval submission ─────────────────────────────────────────────────────

describe("submitting a draft for review records who submitted it", () => {
  it("attributes the submission", () => {
    const engine = new CaraApprovalEngine();
    const record = engine.createApprovalRecord(
      {
        id: "task_1",
        taskType: "daily_log_draft",
        model: "claude-sonnet-5",
        provider: "anthropic",
        riskLevel: "low",
        sensitivityLevel: "child_identifiable",
        promptHash: "hash",
        redactionApplied: false,
        generatedAt: "2026-08-21T09:00:00.000Z",
      } as unknown as Parameters<CaraApprovalEngine["createApprovalRecord"]>[0],
      "org_1",
      "home_oak",
    );

    const submitted = engine.submitForReview(record.id, "staff_ryan");

    expect(submitted.status).toBe("pending_review");
    expect(submitted.submittedBy).toBe("staff_ryan");
    expect(submitted.submittedAt).toBeTruthy();
  });
});

// ── Automation credit ───────────────────────────────────────────────────────

/** What Cara credits itself with for this member of staff. */
const creditedTo = (staffId: string) => getStore().timeSaved.filter((t) => t.staff_id === staffId).length;

describe("linked-update handlers do their visible work, and credit it", () => {
  it("a failed building check raises a task and a notification", async () => {
    const before = db.notifications.findAll().length;
    const credited = creditedTo("staff_edward");

    const outcome = await processBuildingCheckFail(
      "bchk_x", "fail", "fire_safety", "stairwell", "critical",
      "Clear the obstruction and re-check.", "staff_edward",
    );

    expect(outcome.failed).toEqual([]);
    expect(db.notifications.findAll().length).toBe(before + 1);
    expect(creditedTo("staff_edward")).toBe(credited + 2); // the task and the alert
  });

  it("a vehicle defect takes the vehicle off the road and raises a task and a notification", async () => {
    const vehicle = db.vehicles.findAll()[0];
    const before = db.notifications.findAll().length;
    const credited = creditedTo("staff_edward");

    const outcome = await processVehicleDefect("vchk_x", vehicle, "Nearside tyre below limit.", "fail", "staff_edward");

    expect(outcome.failed).toEqual([]);
    expect(db.notifications.findAll().length).toBe(before + 1);
    expect(db.vehicles.findAll().find((v) => v.id === vehicle.id)?.status).toBe("restricted");
    expect(creditedTo("staff_edward")).toBe(credited + 2);
  });
});
