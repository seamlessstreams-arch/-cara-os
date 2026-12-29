import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { managerToAlertId } from "@/lib/db/home-roles";
import { resolveCommsUser, auditComms } from "@/lib/comms/comms-service";
import { canViewChannel } from "@/lib/comms/comms-access";
import { ACTION_EVENT_MAP, type ActionMapping } from "@/lib/comms/comms-governance";
import type { CommsMessage, CommsMessageActionType } from "@/types/comms";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { recordAnything } from "@/lib/recording/record-anything";
import { requireChild } from "@/lib/recording/read-input";
import { writeTask } from "@/lib/recording/write";
import { logRecordingFailure, recordingFailureReason } from "@/lib/supabase/recording";
import { formatDateTime, londonDateStr } from "@/lib/utils";

export const dynamic = "force-dynamic";

interface ConvertBody {
  action_type?: CommsMessageActionType;
  child_id?: string | null;
  summary?: string;
  task_title?: string;
  task_priority?: "low" | "medium" | "high" | "urgent";
  due_date?: string | null;
}

interface Made {
  id: string;
  linked_updates: string[];
  not_updated: string[];
}

// POST /api/v1/comms/messages/[id]/convert
//
// Capture-once governance: turn a message into a FORMAL record (the same one
// Record anything makes, with the same alerts and follow-up) or a task, then link
// it back to the source message so the chat shows "recorded as …" — no hidden
// second record. Purely additive: the message is never deleted and external
// notifications are never sent.
//
// Anyone who can see a message may escalate it into a record (a safeguarding good);
// every conversion is attributed and audited. Frozen (held) messages are blocked.
export const POST = saving("This", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const user = await resolveCommsUser(req);
  const msg = await dal.commsMessages.findById(id);
  if (!msg || msg.is_deleted) return NextResponse.json({ error: "Message not found" }, { status: 404 });
  const channel = await dal.commsChannels.findById(msg.channel_id);
  if (!user.id || !channel || !canViewChannel(user, channel).allowed) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  }
  if (msg.investigation_hold) {
    return NextResponse.json(
      { error: "Message is under investigation hold and cannot be converted until released" },
      { status: 423 },
    );
  }

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as ConvertBody;

  const actionType = body.action_type;
  if (!actionType || !(actionType in ACTION_EVENT_MAP)) {
    return NextResponse.json({ error: "Unknown or missing action_type" }, { status: 400 });
  }
  const mapping = ACTION_EVENT_MAP[actionType];

  const childId = body.child_id ?? msg.linked_child_id ?? null;
  if (mapping.requiresChild && !childId) {
    return NextResponse.json({ error: `${mapping.label} must be linked to a child` }, { status: 400 });
  }

  // Pressing it twice must not make the same record twice.
  const already = (await dal.commsMessageActions.findByMessage(msg.id)).find((a) => a.action_type === actionType);
  if (already) {
    return NextResponse.json({
      data: { converted: false, action_type: actionType, reason: `This message has already been recorded as: ${mapping.label}.`, target_record_id: already.target_record_id },
    });
  }

  const made = mapping.recordType
    ? await makeRecord(mapping.recordType, msg, childId, user.id)
    : await makeTask(mapping, msg, childId, user.id, body);

  // The record itself is stored. If the message can't be marked, say so.
  const not_updated = [...made.not_updated];
  let action = null;
  let updated: CommsMessage | null = null;
  try {
    action = await dal.commsMessageActions.create({
      message_id: msg.id,
      action_type: actionType,
      target_record_id: made.id,
      created_by: user.id,
    });
    updated = await dal.commsMessages.patch(msg.id, {
      linked_record_type: mapping.linkedRecordType,
      linked_record_id: made.id,
    });
  } catch (err) {
    logRecordingFailure(`linking message ${msg.id} to ${made.id}`, err);
    not_updated.push(`Marking the message as recorded: ${recordingFailureReason(err)}`);
  }

  auditComms("message_converted", user, msg.id, { action_type: actionType, target_record_id: made.id });

  return NextResponse.json(
    {
      data: {
        converted: true,
        action_type: actionType,
        action,
        target_record_id: made.id,
        message: updated,
        linked_updates: made.linked_updates,
      },
      not_updated,
    },
    { status: 201 },
  );
});

/** Recorded by whoever pressed the button, in the message's own words, and it says
 *  who wrote them. */
async function makeRecord(
  recordType: NonNullable<ActionMapping["recordType"]>, msg: CommsMessage, childId: string | null, author: string,
): Promise<Made> {
  const writer = (await dal.staff.findAll()).find((s) => s.id === msg.author_id);
  const source = `From a Comms Centre message${writer ? ` by ${writer.first_name} ${writer.last_name}` : ""}, ${formatDateTime(msg.created_at)}.`;
  const recorded = await recordAnything(
    { record_type: recordType, child_id: childId, description: `${msg.body}\n\n${source}` },
    author,
    londonDateStr(new Date(msg.created_at)),
  );
  const toDo = recorded.still_to_do;
  return {
    id: recorded.data.id,
    linked_updates: recorded.linked_updates,
    not_updated: [...recorded.not_updated, ...(toDo ? [`${toDo.heading} ${toDo.items.join(" ")}`] : [])],
  };
}

async function makeTask(
  mapping: ActionMapping, msg: CommsMessage, childId: string | null, author: string, body: ConvertBody,
): Promise<Made> {
  const summary = (body.summary?.trim() || msg.body).slice(0, 200);
  const manager = mapping.forManager ? await managerToAlertId() : null;
  const isPlainTask = mapping.linkedRecordType === "task" && mapping === ACTION_EVENT_MAP.task;
  const task = await writeTask({
    title: (body.task_title?.trim() || (isPlainTask ? summary : `${mapping.label}: ${summary}`)).slice(0, 120),
    description: `Created from a Comms Centre message.\n\n"${msg.body}"`,
    category: mapping.taskCategory,
    priority: body.task_priority ?? "medium",
    dueDate: body.due_date ?? null,
    assignedTo: manager,
    assignedRole: mapping.forManager && !manager ? "registered_manager" : null,
    linkedChildId: childId ? await requireChild(childId) : null,
    linkedIncidentId: msg.linked_incident_id ?? null,
    tags: ["comms_conversion"],
    createdBy: author,
    autoGenerated: false,
  });
  return { id: task.id, linked_updates: [], not_updated: [] };
}
