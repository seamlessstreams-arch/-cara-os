// Integration: the capture page → POST /api/v1/event-capture → an ordinary record
// (the same one Record anything makes), which the live event stream then shows.
import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { getStore } from "@/lib/db/store";
import { POST } from "@/app/api/v1/event-capture/route";
import { buildLiveEventStream } from "@/lib/event-stream/live-event-stream";
import { captureDomainEvent } from "../capture-event-service";

const capture = async (draft: object, force = false) => {
  const res = await POST(new NextRequest("http://localhost/api/v1/event-capture", {
    method: "POST",
    headers: { "content-type": "application/json", "x-user-id": "staff_darren" },
    body: JSON.stringify({ draft, force }),
  }));
  return { status: res.status, body: await res.json() };
};
const stored = () => getStore().careEvents.length + getStore().incidents.length;

describe("capturing an event", () => {
  it("saves a real record, under the person signed in, whoever the page says", async () => {
    const summary = "Captured-once test: planning a weekend museum visit and reviewing personal goals.";
    const before = stored();
    const { status, body } = await capture({ eventType: "daily_log", childId: "yp_alex", summary, createdBy: "somebody_else" });

    expect(status).toBe(201);
    expect(body.data.persisted).toBe(true);
    expect(stored()).toBe(before + 1);
    const event = getStore().careEvents.find((e) => e.id === body.data.recorded.data.id);
    expect(event).toMatchObject({ child_id: "yp_alex", content: summary, staff_id: "staff_darren" });
  });

  it("holds the same event sent twice, stores nothing, and saves it when asked again", async () => {
    const draft = {
      eventType: "incident", childId: "yp_jordan", riskLevel: "medium",
      summary: "Captured-once test: brief verbal disagreement in the lounge over the choice of film; resolved through staff mediation.",
    };
    expect((await capture(draft)).body.data.persisted).toBe(true);

    const before = stored();
    const again = await capture(draft);
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ persisted: false, recorded: null });
    expect(again.body.data.hold_reason).toMatch(/duplicate/i);
    expect(stored()).toBe(before);

    expect((await capture(draft, true)).body.data.persisted).toBe(true);
    expect(stored()).toBe(before + 1);
  });

  it("stores nothing when something needed is missing", async () => {
    const before = stored();
    expect((await capture({ eventType: "daily_log", summary: "A long enough summary, with no child chosen." })).body.data.persisted).toBe(false);
    expect((await capture({ eventType: "nonsense", childId: "yp_alex", summary: "A kind of event Cara doesn't have." })).status).toBe(400);
    expect(stored()).toBe(before);
  });
});

describe("the demo's timeline entry for a record it has just made", () => {
  it("is kept once per record, however often it is written, and never dropped for looking alike", () => {
    getStore().cornerstoneEvents.length = 0;
    const draft = { eventType: "daily_log" as const, childId: "yp_alex", riskLevel: "low" as const, summary: "Write-through probe: settled evening, dinner and a film together." };

    const first = captureDomainEvent(draft, { id: "evt_log_wt_x", now: "2026-06-02T18:00:00.000Z" });
    expect(first.persisted).toBe(true);
    expect(first.event!.structuredTags).toContain("spine_capture");

    captureDomainEvent(draft, { id: "evt_log_wt_x", now: "2026-06-02T19:00:00.000Z" });
    expect(getStore().cornerstoneEvents).toHaveLength(1);
    captureDomainEvent(draft, { id: "evt_log_wt_y", now: "2026-06-02T20:00:00.000Z" });
    expect(getStore().cornerstoneEvents).toHaveLength(2);

    expect(buildLiveEventStream(getStore()).events.filter((e) => e.id === "evt_log_wt_x")).toHaveLength(1);
  });
});
