import { describe, it, expect, vi, beforeEach } from "vitest";

// ══════════════════════════════════════════════════════════════════════════════
// The linked-updates engine, on the three counts it actually failed.
//
// 1. IT WAS NOT CALLED. processIncidentCreated and processMissingEpisodeCreated
//    had no callers anywhere in src, so logging an incident produced no
//    chronology entry, no oversight task and no alert. The create path is pinned
//    in src/app/api/v1/__tests__/everyday-records.test.ts; this file pins what
//    the handlers themselves do.
//
// 2. IT NAMED A PERSON WHO DOES NOT WORK THERE. assigned_to and recipient_id
//    were the literal "staff_darren". The role beside them already said what was
//    meant, so the fix is a lookup — and the lookup has to degrade to an empty
//    assignee rather than a wrong one, because Oak House genuinely had no
//    registered_manager at all.
//
// 3. IT SAID NOTHING WHEN A STEP FAILED. A refused write was swallowed, so staff
//    were told the manager had been alerted when nobody had been.
// ══════════════════════════════════════════════════════════════════════════════

const staff = vi.hoisted(() => ({ list: [] as Array<{ id: string; role: string; is_active?: boolean }> }));
const refuse = vi.hoisted(() => ({ chronology: false }));

vi.mock("@/lib/db/dal", () => ({
  dal: {
    staff: { findAll: async () => staff.list },
    youngPeople: { findById: async () => null },
  },
}));

vi.mock("@/lib/recording/write", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/recording/write")>();
  return {
    ...real,
    writeChronology: async (input: Parameters<typeof real.writeChronology>[0]) => {
      if (refuse.chronology) throw new Error("the database said no");
      return real.writeChronology(input);
    },
  };
});

import { db } from "@/lib/db/store";
import { processIncidentCreated } from "../linked-updates";
import { registeredManagerId, deputyOrSeniorId } from "../home-roles";

const MANAGER = { id: "st_rm", role: "registered_manager", is_active: true };

beforeEach(() => {
  staff.list = [MANAGER];
  refuse.chronology = false;
});

describe("what logging an incident sets off", () => {
  it("adds to the child's records, gives the manager a task and alerts them", async () => {
    const outcome = await processIncidentCreated(incident("inc_all"), "staff_x");

    expect(outcome.failed).toEqual([]);
    expect(outcome.updated).toEqual(expect.arrayContaining([
      "Added to the child's chronology", "Added to the child's daily log", "Manager alerted in Cara",
    ]));
    expect(db.chronology.findAll().some((c) => c.linked_incident_id === "inc_all")).toBe(true);
    expect(db.dailyLog.findAll().some((d) => d.linked_incident_id === "inc_all")).toBe(true);
    const tasks = db.tasks.findAll().filter((t) => t.linked_incident_id === "inc_all");
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((t) => t.assigned_to === MANAGER.id || t.assigned_to === "staff_x")).toBe(true);
    expect(db.notifications.findAll().find((n) => n.entity_id === "inc_all")?.recipient_id).toBe(MANAGER.id);
  });

  it("reports a step that could not be stored, and still does the others", async () => {
    refuse.chronology = true;
    const outcome = await processIncidentCreated(incident("inc_partly"), "staff_x");

    expect(outcome.failed).toHaveLength(1);
    expect(outcome.failed[0]).toMatch(/^Chronology entry: /);
    expect(outcome.updated).not.toContain("Added to the child's chronology");
    expect(outcome.updated).toContain("Manager alerted in Cara");
  });

  it("never says a manager was alerted when there is nobody to alert", async () => {
    // The incident is already stored by the time this runs, so it must not throw
    // either: that would turn a logged safeguarding incident into an error.
    staff.list = [{ id: "st_rcw", role: "residential_care_worker", is_active: true }];
    const outcome = await processIncidentCreated(incident("inc_nobody"), "staff_x");

    expect(outcome.updated).not.toContain("Manager alerted in Cara");
    expect(outcome.failed.some((f) => f.startsWith("Alert to the manager: "))).toBe(true);
    expect(db.notifications.findAll().some((n) => n.entity_id === "inc_nobody")).toBe(false);
  });
});

describe("who the work is assigned to", () => {
  it("resolves the registered manager from the home's staff", async () => {
    expect(await registeredManagerId()).toBe("st_rm");
  });

  it("returns null when the post is vacant rather than naming somebody", async () => {
    // Oak House's actual state until the RM was recorded. An empty assignee is
    // visibly unassigned; a wrong one looks handled and is not.
    staff.list = [{ id: "st_rcw", role: "residential_care_worker", is_active: true }];
    expect(await registeredManagerId()).toBeNull();
  });

  it("does not resolve an inactive manager", async () => {
    staff.list = [{ ...MANAGER, is_active: false }];
    expect(await registeredManagerId()).toBeNull();
  });

  it("falls back deputy -> team leader -> RM for senior work", async () => {
    staff.list = [{ id: "st_tl", role: "team_leader", is_active: true }, MANAGER];
    expect(await deputyOrSeniorId()).toBe("st_tl");

    staff.list = [MANAGER];
    expect(await deputyOrSeniorId()).toBe("st_rm");
  });

  it("prefers the deputy over the fallbacks", async () => {
    staff.list = [MANAGER, { id: "st_dep", role: "deputy_manager", is_active: true }];
    expect(await deputyOrSeniorId()).toBe("st_dep");
  });
});

function incident(id: string): Parameters<typeof processIncidentCreated>[0] {
  return {
    id, reference: `INC-${id}`, child_id: "yp_1", type: "safeguarding_concern", severity: "high",
    date: "2026-09-23", time: "10:00", description: "d", immediate_action: "a",
    requires_oversight: true, body_map_required: false, body_map_completed: false,
  };
}
