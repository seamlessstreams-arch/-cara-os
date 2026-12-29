// CARA — /api/v1/rota/swaps
//   GET                     → every swap request
//   POST  { requester_shift_id, target_staff_id, target_shift_id?, reason }
//   PATCH { id, status }    → a manager approves (which changes the rota) or declines
import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { getRequestIdentity, requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { saving, storageFailure } from "@/lib/http/storage-error";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { readChoice, readStaff, requireText, textOf } from "@/lib/recording/read-input";
import { writeAlert } from "@/lib/recording/write";
import { isAbsent } from "@/lib/rota/shift-patterns";
import { staffName } from "@/lib/staffing/staff-name";
import { logRecordingFailure } from "@/lib/supabase/recording";
import { formatDate } from "@/lib/utils";
import type { Shift } from "@/types";
import type { ShiftSwapRequest } from "@/types/extended";

/** Still theirs, and not started. */
const canChangeHands = (shift: Shift | null, staffId: string): shift is Shift =>
  shift?.staff_id === staffId && !isAbsent(shift) && !shift.clock_in_at;

export async function GET() {
  try {
    return NextResponse.json({ data: await dal.shiftSwaps.findAll() });
  } catch (err) {
    return storageFailure("Shift swap requests", err as Error);
  }
}

export const POST = saving("This swap request", async (req: NextRequest) => {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const { data: body } = parsed;

  const shift = await dal.shifts.findById(textOf(body.requester_shift_id));
  const requesterId = shift?.staff_id;
  if (!requesterId || !canChangeHands(shift, requesterId)) throw new InputError("That shift can't be swapped any more. Please refresh the page.");
  if (requesterId !== identity.userId && !hasPermission(identity.role, PERMISSIONS.MANAGE_ROTA)) {
    return NextResponse.json({ error: "You can only ask to swap your own shifts." }, { status: 403 });
  }
  const targetId = await readStaff(body.target_staff_id);
  if (!targetId || targetId === requesterId) throw new InputError("Please choose who to swap with.");
  const offeredId = textOf(body.target_shift_id) || null;
  if (offeredId && !canChangeHands(await dal.shifts.findById(offeredId), targetId)) {
    throw new InputError("The shift you chose in return can't be swapped any more. Please choose it again.");
  }

  const swap = await dal.shiftSwaps.create({
    requester_id: requesterId, target_staff_id: targetId, requester_shift_id: shift.id, target_shift_id: offeredId,
    reason: requireText(body.reason, "A reason"),
    status: "pending", manager_notes: null, decided_by: null, decided_at: null,
  });
  auditFromRequest(req, { entityType: "shift_swap", entityId: swap.id, action: "create", after: { ...swap }, performedBy: identity.userId });
  return NextResponse.json({ data: swap }, { status: 201 });
});

export const PATCH = saving("This decision", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_ROTA);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const status = readChoice(parsed.data.status, ["approved", "declined"], "decision");

  const swap = (await dal.shiftSwaps.findAll()).find((s) => s.id === parsed.data.id);
  if (!swap) return NextResponse.json({ error: "That swap request can't be found. Please refresh the page." }, { status: 404 });
  const [shift, offered] = await Promise.all([
    dal.shifts.findById(swap.requester_shift_id),
    swap.target_shift_id ? dal.shifts.findById(swap.target_shift_id) : null,
  ]);
  if (status === "approved" && !(canChangeHands(shift, swap.requester_id) && (!swap.target_shift_id || canChangeHands(offered, swap.target_staff_id)))) {
    throw new InputError("The rota has changed since this was asked for, so it can't be approved. Please decline it and ask them to try again.");
  }

  const decided = await dal.shiftSwaps.change(swap.id, "pending", { status, decided_by: auth.userId, decided_at: new Date().toISOString() });
  if (!decided) throw new InputError("Somebody has already decided this swap. Please refresh the page.");
  if (status === "approved") {
    try {
      await dal.shifts.handOver([
        { shift: shift!, to: swap.target_staff_id },
        ...(offered ? [{ shift: offered, to: swap.requester_id }] : []),
      ]);
    } catch (err) {
      // The rota hasn't changed, so the request goes back to waiting for a decision.
      await dal.shiftSwaps.change(swap.id, "approved", { status: "pending", decided_by: null, decided_at: null });
      throw err;
    }
  }

  auditFromRequest(req, {
    entityType: "shift_swap", entityId: swap.id, action: status === "approved" ? "approve" : "reject",
    before: { ...swap }, after: { ...decided }, performedBy: auth.userId,
  });
  return NextResponse.json({ data: decided, not_updated: await tellThem(decided, shift, offered) });
});

/** Two people's working days have changed, so they need to hear about it. Returns
 *  what the manager has to do instead when they can't be told. */
async function tellThem(swap: ShiftSwapRequest, shift: Shift | null, offered: Shift | null): Promise<string[]> {
  const when = (s: Shift | null) => (s ? `${formatDate(s.date)}, ${s.start_time}–${s.end_time}` : "a shift no longer on the rota");
  const alert = (recipientId: string, body: string) => writeAlert({
    recipientId, title: `Shift swap ${swap.status}`, body, type: "system", priority: "high", actionUrl: "/rota",
    entityType: "shift_swap", entityId: swap.id,
  });
  try {
    if (swap.status === "declined") {
      await alert(swap.requester_id, `Your request to swap your shift (${when(shift)}) was declined.`);
      return [];
    }
    const [requester, target] = await Promise.all([staffName(swap.requester_id), staffName(swap.target_staff_id)]);
    await Promise.all([
      alert(swap.requester_id, `${target} now has your shift (${when(shift)}).${offered ? ` You now have theirs (${when(offered)}).` : ""}`),
      alert(swap.target_staff_id, `You now have ${requester}'s shift (${when(shift)}).${offered ? ` They have yours (${when(offered)}).` : ""}`),
    ]);
    return [];
  } catch (err) {
    logRecordingFailure("shift swap alert", err);
    return ["They have not been told in Cara, so please tell them yourself."];
  }
}
