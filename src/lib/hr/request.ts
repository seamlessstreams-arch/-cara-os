/**
 * Who is asking for HR work, and what their job lets them do. Server only.
 *
 * It is always the person signed in. The HR pages used to ask whoever was using
 * them to type a user id and pick a role, and the server believed both.
 */

import { NextResponse, type NextRequest } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { run } from "@/lib/cara/draft-review";
import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { can, hrRoleFor, type HrAction, type HrRole } from "@/lib/hr/permissions";
import type { HrAuditEventType } from "@/lib/hr/types";
import { textOf } from "@/lib/recording/read-input";
import type { RawClient } from "@/lib/supabase/loose-client";
import { idOrNull, logRecordingFailure } from "@/lib/supabase/recording";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { generateId } from "@/lib/utils";

export interface HrActor { userId: string; role: HrRole }

export const notAllowed = (error: string) => NextResponse.json({ error }, { status: 403 });

/** The person signed in, once their job is known to include `action`. */
export async function hrActor(req: NextRequest, action: HrAction): Promise<HrActor | NextResponse> {
  const who = await getRequestIdentity(req);
  if (who instanceof NextResponse) return who;
  const role = hrRoleFor(who.role);
  return can(role, action) ? { userId: who.userId, role } : notAllowed("Your role in the home doesn't include this HR work.");
}

/** Nobody reads or decides on HR work about themselves. */
export const ABOUT_YOU = "This is about you, so somebody else has to deal with it.";

/** The member of staff HR work is about, who may be suspended or have left. */
export async function requireEmployee(value: unknown, actor: HrActor): Promise<string> {
  const chosen = textOf(value);
  if (!chosen) throw new InputError("Please choose the member of staff this is about.");
  if (chosen === actor.userId) throw new InputError(ABOUT_YOU);
  if (isSupabaseEnabled() && !(idOrNull(chosen) && (await dal.staff.findById(chosen)))) {
    throw new InputError("That member of staff isn't in Cara's records. Please choose them again.");
  }
  return chosen;
}

/** Adds to the HR audit log, or throws. */
export async function addHrEntry(
  db: RawClient, actor: HrActor, entityType: string, entityId: string, eventType: HrAuditEventType, detail: Record<string, unknown>,
) {
  await run(db.from("hr_audit_log").insert({
    id: generateId("hr_aud"), entity_type: entityType, entity_id: entityId,
    actor_user_id: actor.userId, actor_role: actor.role, event_type: eventType, event_detail: detail,
  }));
}

/** The same for something already saved: a refusal is something to tell the person, not a failed save. */
export async function logHr(...entry: Parameters<typeof addHrEntry>): Promise<string[]> {
  try {
    await addHrEntry(...entry);
    return [];
  } catch (err) {
    logRecordingFailure("HR audit entry", err);
    return ["The HR audit log has no entry for this."];
  }
}
