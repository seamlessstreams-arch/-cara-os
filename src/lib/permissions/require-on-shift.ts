// ══════════════════════════════════════════════════════════════════════════════
// Cara Permissions — requireOnShift (shift gate for existing-guarded routes)
//
// Many operational routes already enforce ROLE permissions via the auth-guard
// (`requirePermission(req, PERMISSIONS.X)`). They don't enforce SHIFT, though.
// `requireOnShift` is the surgical complement: drop it in AFTER `requirePermission`
// to add the shift dimension WITHOUT touching the route's existing role check (so it
// can never regress role-based access). It only blocks off-shift general staff.
//
//   const auth = requirePermission(req, PERMISSIONS.VIEW_INCIDENTS);
//   if (auth instanceof NextResponse) return auth;
//   const shift = await requireOnShift(req, auth);
//   if (shift) return shift;
//
// Returns a 403 only when: enforcement is on, the role is shift-gated (general care
// staff), and they are NOT currently clocked in. Managers/senior leaders and on-shift
// staff always proceed. Gated by SHIFT_BASED_ACCESS_ENFORCED (kill-switch).
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse } from "next/server";
import { db } from "@/lib/db/store";
import { isStaffOnShift } from "@/lib/attendance/sign-in-service";
import { storageFailure } from "@/lib/http/storage-error";
import { toPermissionRole, keepsOffShiftAccess, isShiftEnforcementEnabled, refreshShiftsFor } from "./shift-enforcement";

const DEFAULT_USER_ID = "staff_darren";

/**
 * 403 NextResponse if the acting user is off-shift general staff; otherwise null.
 *
 * Pass `who` (the result of the permission check) so the role comes from the
 * signed-in session. A live home's in-memory staff list is empty, so looking the
 * role up there made everybody an off-shift care worker: the manager included,
 * who then could not open or edit a single incident.
 */
export async function requireOnShift(request: Request, who?: { userId: string; role: string }): Promise<NextResponse | null> {
  if (!isShiftEnforcementEnabled()) return null;
  const userId = who?.userId ?? request.headers.get("x-user-id") ?? DEFAULT_USER_ID;
  const staff = (db.staff?.findById?.(userId) as { role?: string } | undefined) ?? undefined;
  const role = toPermissionRole(who?.role ?? staff?.role);
  if (keepsOffShiftAccess(role)) return null; // managers / senior leaders / admin
  try {
    await refreshShiftsFor(role);
  } catch (err) {
    return storageFailure("Who is on shift", err as Error);
  }
  if (isStaffOnShift(userId)) return null;     // on shift
  return NextResponse.json(
    {
      error: "Access denied",
      reason: "Action requires active shift.",
      userExplanation: "You can only access this while on shift. Clock in to restore access.",
    },
    { status: 403 },
  );
}
