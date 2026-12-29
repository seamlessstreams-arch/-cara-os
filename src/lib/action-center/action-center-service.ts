// ══════════════════════════════════════════════════════════════════════════════
// CARA — Action Centre service
//
// Gathers the live signals from the home's records, then delegates to the pure
// aggregator. Read-only. Throws when a record can't be read: "nothing needs you"
// is only true if somebody has looked.
// ══════════════════════════════════════════════════════════════════════════════

import { loadCurrentShifts } from "@/lib/attendance/clocking";
import { visibleChannels, type CommsUser } from "@/lib/comms/comms-access";
import { dal } from "@/lib/db";
import { db } from "@/lib/db/store";
import { loadEmergencyAlerts } from "@/lib/staffing/emergency-service";
import { buildSafeStaffingStatus } from "@/lib/staffing/safe-staffing-service";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { aggregateActionItems, type ActionCenter } from "./action-center";

export async function buildActionCenterForStaff(user: CommsUser, nowIso: string): Promise<ActionCenter> {
  const homeId = tenantHomeId();
  const [people, tasks, channels, messages, receipts] = await Promise.all([
    dal.staff.findAll(), dal.tasks.findAll(), dal.commsChannels.findForHome(homeId), dal.commsMessages.findForHome(homeId),
    dal.commsMessageReceipts.findForUser(user.id), loadCurrentShifts(), loadEmergencyAlerts(),
  ]);
  const canSee = new Set(visibleChannels(user, channels).map((c) => c.id));
  const acknowledged = new Set(receipts.filter((r) => r.acknowledged_at).map((r) => r.message_id));

  return aggregateActionItems({
    emergencies: db.emergencyAlerts.findActive(homeId),
    staffing: buildSafeStaffingStatus(homeId, nowIso, people).assessment,
    unacknowledgedComms: messages.filter((m) =>
      m.requires_acknowledgement && !m.is_deleted && m.author_id !== user.id && canSee.has(m.channel_id) && !acknowledged.has(m.id)).length,
    // The same test as the Tasks page: done, and waiting for somebody to sign it off.
    tasksAwaitingSignOff: tasks.filter((t) => t.requires_sign_off && !t.signed_off_by && t.status === "completed").length,
  });
}
