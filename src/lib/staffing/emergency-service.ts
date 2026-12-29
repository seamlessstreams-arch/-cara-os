// ══════════════════════════════════════════════════════════════════════════════
// CARA — Emergency service (Phase 7)
//
// Raises an emergency alert and broadcasts a PRIVACY-SAFE message to on-shift staff
// + managers via the Phase 1 Comms `emergency_broadcast` channel. The broadcast says
// only that assistance is needed (operational type + optional location) — never
// child / safeguarding / medical detail. Acknowledge + resolve tracked.
// ══════════════════════════════════════════════════════════════════════════════

import { db, getStore } from "@/lib/db/store";
import { writeAuditLog } from "@/lib/supabase/audit";
import { persistCommsMessage } from "@/lib/supabase/comms";
import { logRecordingFailure, RecordingError } from "@/lib/supabase/recording";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { persistEmergencyAlert, readEmergencyAlerts } from "@/lib/supabase/workforce";
import { sendPushToAll } from "@/lib/push/web-push";
import { EMERGENCY_TYPE_LABEL, type EmergencyAlert, type EmergencyType } from "./emergency-types";

/** On a live home the table holds the alerts, so an alert raised on one device can
 *  be answered from another, and survives a restart. Await this first. */
export async function loadEmergencyAlerts(): Promise<void> {
  if (isSupabaseEnabled()) getStore().emergencyAlerts = await readEmergencyAlerts(tenantHomeId());
}

/** Other people's screens read the table, so an alert that isn't stored reaches nobody. */
async function store(alert: EmergencyAlert): Promise<void> {
  const { error } = await persistEmergencyAlert(alert);
  if (error) throw new RecordingError("emergency_alerts", { message: error });
}

export interface TriggerEmergencyInput {
  homeId: string;
  raisedBy: string;
  raisedByName: string;
  type: EmergencyType;
  location?: string | null;
  note?: string | null;
}

function audit(event: string, homeId: string, by: string, entityId: string, detail: Record<string, unknown>) {
  void writeAuditLog({
    home_id: homeId,
    entity_type: `emergency.${event}`,
    entity_id: entityId,
    action: event === "raised" ? "create" : "update",
    changes: detail,
    performed_by: by,
  });
}

/** Post the privacy-safe broadcast into the home's emergency_broadcast channel.
 *  Null if it couldn't be: the alert itself must still go. */
async function broadcast(input: TriggerEmergencyInput): Promise<string | null> {
  const channels = db.commsChannels?.findForHome?.(input.homeId) ?? [];
  const channel = channels.find((c: { type: string }) => c.type === "emergency_broadcast");
  if (!channel) return null;

  // Generic, non-identifying wording — operational category + optional location only.
  const where = input.location ? ` at ${input.location}` : "";
  const body =
    `🚨 EMERGENCY — ${EMERGENCY_TYPE_LABEL[input.type]} assistance needed${where}. ` +
    `Raised by ${input.raisedByName}. All available staff please respond.`;

  const msg = db.commsMessages.create({
    channel_id: channel.id,
    home_id: input.homeId,
    author_id: input.raisedBy,
    body,
    priority: "emergency",
    requires_acknowledgement: true,
  });
  try {
    await persistCommsMessage(msg);
    return msg.id;
  } catch (err) {
    logRecordingFailure(`emergency broadcast ${msg.id}`, err);
    return null;
  }
}

export interface TriggerEmergencyResult {
  alert: EmergencyAlert;
  broadcast_message_id: string | null;
}

export async function triggerEmergency(input: TriggerEmergencyInput): Promise<TriggerEmergencyResult> {
  const broadcastId = await broadcast(input);
  const alert = db.emergencyAlerts.create({
    home_id: input.homeId,
    type: input.type,
    raised_by: input.raisedBy,
    raised_by_name: input.raisedByName,
    location: input.location ?? null,
    note: input.note ?? null,
    status: "active",
    responders: [],
    broadcast_message_id: broadcastId,
    resolved_at: null,
    resolved_by: null,
  });
  // Ping every subscribed device — operational detail only (no child/medical specifics).
  void sendPushToAll({
    title: "🚨 Emergency",
    body: `${EMERGENCY_TYPE_LABEL[input.type]} assistance needed${input.location ? ` at ${input.location}` : ""}. Raised by ${input.raisedByName}.`,
    url: "/safe-staffing",
    tag: "emergency",
    priority: "critical",
  });
  await store(alert);
  audit("raised", input.homeId, input.raisedBy, alert.id, { type: input.type, broadcast: !!broadcastId });
  return { alert, broadcast_message_id: broadcastId };
}

export async function acknowledgeEmergency(
  alertId: string,
  staffId: string,
  name: string,
  nowIso: string,
): Promise<EmergencyAlert | null> {
  const alert = db.emergencyAlerts.findById(alertId);
  if (!alert || alert.status !== "active") return null;
  if (alert.responders.some((r) => r.staff_id === staffId)) return alert; // idempotent
  const updated = db.emergencyAlerts.patch(alertId, {
    responders: [...alert.responders, { staff_id: staffId, name, at: nowIso }],
  });
  if (updated) await store(updated);
  audit("acknowledged", alert.home_id, staffId, alertId, {});
  return updated;
}

export async function resolveEmergency(alertId: string, staffId: string, nowIso: string): Promise<EmergencyAlert | null> {
  const alert = db.emergencyAlerts.findById(alertId);
  if (!alert) return null;
  if (alert.status === "resolved") return alert; // idempotent — keep the first resolver/time, don't re-audit
  const updated = db.emergencyAlerts.patch(alertId, {
    status: "resolved",
    resolved_at: nowIso,
    resolved_by: staffId,
  });
  if (updated) await store(updated);
  audit("resolved", alert.home_id, staffId, alertId, {});
  return updated;
}
