// ══════════════════════════════════════════════════════════════════════════════
// CARA — Workforce Oversight service (Phase 8)
//
// Gathers the home's stored records and produces the oversight summary / evidence
// pack. Read-only. Throws when a record can't be read: an evidence pack that says
// "0 sign-ins" because the read failed would be false evidence.
// ══════════════════════════════════════════════════════════════════════════════

import { loadCurrentShifts } from "@/lib/attendance/clocking";
import { dal } from "@/lib/db";
import { db } from "@/lib/db/store";
import { loadEmergencyAlerts } from "@/lib/staffing/emergency-service";
import { buildSafeStaffingStatus } from "@/lib/staffing/safe-staffing-service";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { readSignInVerifications } from "@/lib/supabase/workforce";
import { buildWorkforceOversight, type WorkforceOversightInput, type WorkforceOversight } from "./workforce-oversight";
import { buildWorkforceEvidencePack, type WorkforceEvidencePack } from "./workforce-evidence";

async function gather(homeId: string, nowIso: string, periodDays = 7): Promise<WorkforceOversightInput> {
  const since = new Date(Date.parse(nowIso) - periodDays * 86_400_000).toISOString();
  const [people, verifications, messageActions, messages] = await Promise.all([
    dal.staff.findAll(),
    isSupabaseEnabled() ? readSignInVerifications(homeId, since) : db.signInVerifications.findAll(),
    dal.commsMessageActions.findAll(),
    dal.commsMessages.findForHome(homeId),
    loadCurrentShifts(),
    loadEmergencyAlerts(),
  ]);
  return {
    homeId, nowIso, periodDays, verifications, messageActions, messages,
    shifts: db.shifts.findAll(),
    emergencies: db.emergencyAlerts.findAll(),
    staffing: buildSafeStaffingStatus(homeId, nowIso, people).assessment,
  };
}

export async function buildWorkforceOversightStatus(homeId: string, nowIso: string, periodDays?: number): Promise<WorkforceOversight> {
  return buildWorkforceOversight(await gather(homeId, nowIso, periodDays));
}

export async function buildWorkforceEvidencePackForHome(homeId: string, nowIso: string, periodDays?: number): Promise<WorkforceEvidencePack> {
  return buildWorkforceEvidencePack(await gather(homeId, nowIso, periodDays));
}
