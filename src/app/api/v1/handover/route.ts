import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { readChoice, readMood, readPastDate, readStaffList, readTexts, readTime, requireChild, textOf } from "@/lib/recording/read-input";
import { writeAlert } from "@/lib/recording/write";
import { logRecordingFailure, recordingFailureReason } from "@/lib/supabase/recording";
import { londonTimeStr } from "@/lib/utils";
import type { HandoverChildUpdate } from "@/types/extended";

export const dynamic = "force-dynamic";

const SHIFTS_FROM = ["day", "sleep_in", "waking_night", "night"] as const;
const SHIFTS_TO = ["day", "sleep_in", "waking_night", "morning"] as const;
const PRIORITY: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

// GET /api/v1/handover → everything the Handover screen shows, not only the handovers.
export const GET = loading("The handover", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_HANDOVER);
  if (auth instanceof NextResponse) return auth;

  const [handovers, shifts, tasks, incidents, youngPeople] = await Promise.all([
    dal.handovers.findAll(100), dal.shifts.findToday(), dal.tasks.findAll(), dal.incidents.findAll(), dal.youngPeople.findCurrent(),
  ]);
  const [latest = null, ...history] = [...handovers].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return NextResponse.json({
    data: {
      latest,
      history,
      today_shifts: shifts.filter((s) => s.staff_id),
      pending_tasks: tasks
        .filter((t) => t.status !== "completed" && t.status !== "cancelled")
        .sort((a, b) => (PRIORITY[a.priority] ?? 4) - (PRIORITY[b.priority] ?? 4))
        .slice(0, 5),
      open_incidents: incidents.filter((i) => i.status === "open"),
      young_people: youngPeople,
    },
  });
});

async function readChildUpdates(value: unknown): Promise<HandoverChildUpdate[]> {
  return Promise.all((Array.isArray(value) ? value : []).map(async (update) => ({
    child_id: await requireChild(update?.child_id),
    mood_score: readMood(update?.mood_score),
    key_notes: textOf(update?.key_notes),
    alerts: readTexts(update?.alerts),
  })));
}

// POST /api/v1/handover → write a handover and tell whoever is coming on shift.
export const POST = saving("This handover", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.CREATE_HANDOVER);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const child_updates = await readChildUpdates(body.child_updates);
  const general_notes = textOf(body.general_notes);
  if (!general_notes && !child_updates.some((update) => update.key_notes || update.alerts?.length)) {
    throw new InputError("There is nothing in this handover yet. Please add some notes.");
  }
  const outgoing_staff = await readStaffList(body.outgoing_staff);
  const incoming_staff = await readStaffList(body.incoming_staff);
  const saved = await dal.handovers.create({
    shift_from: readChoice(body.shift_from, SHIFTS_FROM, "outgoing shift"),
    shift_to: readChoice(body.shift_to, SHIFTS_TO, "incoming shift"),
    shift_date: readPastDate(body.shift_date),
    handover_time: readTime(body.handover_time) ?? londonTimeStr(new Date()),
    completed_at: null, signed_off_by: null, created_by: auth.userId,
    outgoing_staff, incoming_staff, child_updates, general_notes, flags: readTexts(body.flags), linked_incident_ids: [],
  });
  auditFromRequest(req, { entityType: "handover", entityId: saved.id, action: "create", performedBy: auth.userId });

  const toTell = incoming_staff.filter((id) => id !== auth.userId);
  const told = await Promise.allSettled(toTell.map((recipientId) => writeAlert({
    recipientId, title: "New handover ready", body: "A handover has been written for your shift. Please read it and acknowledge it.",
    type: "system", priority: "high", actionUrl: "/handover", entityType: "handover", entityId: saved.id,
  })));
  const refusals = told.filter((result) => result.status === "rejected").map((result) => result.reason);
  refusals.forEach((reason) => logRecordingFailure(`handover ${saved.id}, alert to the next shift`, reason));
  return NextResponse.json({
    data: saved,
    not_updated: refusals.length > 0
      ? [`Alert to ${refusals.length === toTell.length ? "the next shift" : "some of the next shift"}: ${recordingFailureReason(refusals[0])}`]
      : [],
  }, { status: 201 });
});

// PATCH /api/v1/handover { handover_id, notes? } → the signed-in person has read it.
export const PATCH = saving("Your acknowledgement", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_HANDOVER);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;

  const id = textOf(parsed.data.handover_id);
  const handover = await dal.handovers.findById(id);
  if (!handover) return NextResponse.json({ error: "Handover not found" }, { status: 404 });
  // Reading it is open to more people than taking it over, such as an inspector.
  if (!handover.incoming_staff.includes(auth.userId) && !hasPermission(auth.role, PERMISSIONS.CREATE_HANDOVER)) {
    return NextResponse.json({ error: "Only somebody working the shift can acknowledge a handover." }, { status: 403 });
  }
  const signOff = { staff_id: auth.userId, acknowledged_at: new Date().toISOString(), notes: textOf(parsed.data.notes) || null };
  if (!(await dal.handovers.acknowledge(handover, signOff))) {
    return NextResponse.json({ error: "You have already acknowledged this handover." }, { status: 409 });
  }
  auditFromRequest(req, { entityType: "handover", entityId: id, action: "sign_off", performedBy: auth.userId });
  return NextResponse.json({ data: { ...handover, sign_offs: [...handover.sign_offs, signOff] } });
});
