import { NextRequest, NextResponse } from "next/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { dal } from "@/lib/db/dal";
import { resolveCommsUser, auditComms } from "@/lib/comms/comms-service";
import { canViewChannel, canPostChannel, type CommsUser } from "@/lib/comms/comms-access";
import { saving } from "@/lib/http/storage-error";
import { logRecordingFailure } from "@/lib/supabase/recording";
import { sendPushToUser } from "@/lib/push/web-push";
import type { CommsMessage, CommsMessageEnriched } from "@/types/comms";
import { readJsonBody } from "@/lib/http/read-json";

export const dynamic = "force-dynamic";

type StaffList = Awaited<ReturnType<typeof dal.staff.findAll>>;

function staffName(id: string, staff: StaffList): string {
  const s = staff.find((x) => x.id === id) as
    | { full_name?: string; first_name?: string; last_name?: string }
    | undefined;
  return s?.full_name ?? [s?.first_name, s?.last_name].filter(Boolean).join(" ") ?? "Unknown";
}

async function enrich(m: CommsMessage, user: CommsUser, staff: StaffList): Promise<CommsMessageEnriched> {
  const receipts = await dal.commsMessageReceipts.findByMessage(m.id);
  const mine = receipts.find((r) => r.user_id === user.id);
  return {
    ...m,
    body: m.is_deleted ? "[message deleted]" : m.body,
    author_name: staffName(m.author_id, staff),
    read_count: receipts.filter((r) => r.read_at).length,
    acknowledged_count: receipts.filter((r) => r.acknowledged_at).length,
    read_by_me: !!mine?.read_at,
    acknowledged_by_me: !!mine?.acknowledged_at,
  };
}

// GET /api/v1/comms/messages?channel_id=  → messages in a channel (access-checked).
export async function GET(req: NextRequest) {
  const user = await resolveCommsUser(req);
  const channelId = req.nextUrl.searchParams.get("channel_id");
  if (!channelId) return NextResponse.json({ error: "channel_id is required" }, { status: 400 });
  const channel = await dal.commsChannels.findById(channelId);
  if (!channel) return NextResponse.json({ error: "Channel not found" }, { status: 404 });

  const access = canViewChannel(user, channel);
  if (!access.allowed) {
    auditComms("access_denied", user, `channel:${channelId}`, { reason: access.reason });
    return NextResponse.json({ error: "Access denied", reason: access.reason }, { status: 403 });
  }
  const staff = await dal.staff.findAll();
  const data = await Promise.all((await dal.commsMessages.findByChannel(channelId)).map((m) => enrich(m, user, staff)));
  return NextResponse.json({ data });
}

// POST /api/v1/comms/messages  → send a message (access-checked, audited, write-through).
export const POST = saving("This message", async (req: NextRequest) => {
  const user = await resolveCommsUser(req);
  let body: Record<string, unknown>;
  try {
    const __parsed = await readJsonBody(req);
    if (!__parsed.ok) return __parsed.response;
    body = __parsed.data;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const channelId = body.channel_id as string;
  const text = (body.body as string)?.trim();
  if (!channelId || !text) return NextResponse.json({ error: "channel_id and body are required" }, { status: 400 });

  const channel = await dal.commsChannels.findById(channelId);
  if (!channel) return NextResponse.json({ error: "Channel not found" }, { status: 404 });

  const access = canPostChannel(user, channel);
  if (!access.allowed) {
    auditComms("access_denied", user, `channel:${channelId}`, { reason: access.reason, intent: "post" });
    return NextResponse.json({ error: "You cannot post in this channel", reason: access.reason }, { status: 403 });
  }

  const staff = await dal.staff.findAll();
  const priority = (["normal", "urgent", "emergency"].includes(body.priority as string) ? body.priority : "normal") as CommsMessage["priority"];
  const msg = await dal.commsMessages.create({
    channel_id: channelId,
    home_id: channel.home_id,
    author_id: user.id,
    body: text,
    priority,
    requires_acknowledgement: !!body.requires_acknowledgement || priority !== "normal",
    linked_child_id: (body.linked_child_id as string) ?? channel.linked_child_id ?? null,
    linked_incident_id: (body.linked_incident_id as string) ?? channel.linked_incident_id ?? null,
    linked_record_type: (body.linked_record_type as never) ?? null,
    linked_record_id: (body.linked_record_id as string) ?? null,
    retention_category: channel.access === "safeguarding" ? "safeguarding_linked_messages" : channel.linked_child_id ? "child_linked_messages" : "routine_messages",
  });
  // The message is stored by now, so nothing below may answer that it wasn't.
  // Author has implicitly read their own message.
  await dal.commsMessageReceipts.mark(msg.id, channelId, user.id, { read: true })
    .catch((err) => logRecordingFailure(`receipt for message ${msg.id}`, err));
  auditComms("message_sent", user, msg.id, { channel_id: channelId, priority, has_link: !!msg.linked_child_id || !!msg.linked_incident_id });

  // Privacy-safe notification for urgent/emergency — NO message content, NO child/incident detail.
  if (priority !== "normal") {
    const recipients = staff.filter((s: { id: string; home_id?: string; role?: string }) => {
      if (s.id === user.id) return false;
      const u: CommsUser = { id: s.id, role: s.role ?? "residential_care_worker", home_id: s.home_id ?? tenantHomeId(), shift_active: true };
      return canViewChannel(u, channel).allowed;
    });
    for (const r of recipients as Array<{ id: string }>) {
      await dal.notifications.create({
        home_id: channel.home_id,
        recipient_id: r.id,
        title: priority === "emergency" ? "Emergency broadcast" : "Urgent message",
        body: `New ${priority} message in ${channel.name}. Open the Comms Centre to read.`,
        type: "system",
        priority: priority === "emergency" ? "urgent" : "high",
        read: false,
        action_url: "/comms",
      }).catch((err) => logRecordingFailure(`alert to ${r.id} about message ${msg.id}`, err));
      // Also ping the device — operational only (channel name, no message content).
      void sendPushToUser(r.id, {
        title: priority === "emergency" ? "Emergency broadcast" : "Urgent message",
        body: `New ${priority} message in ${channel.name}.`,
        url: "/comms",
        tag: `comms-${channelId}`,
        priority: priority === "emergency" ? "critical" : "normal",
      });
    }
  }

  return NextResponse.json({ data: await enrich(msg, user, staff) }, { status: 201 });
});
