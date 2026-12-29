import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { getRequestIdentity, requirePermissionAsync } from "@/lib/auth-guard";
import { LEAVE_TYPES } from "@/lib/constants";
import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { readChoice, requireDate, requireStaff, requireText, textOf } from "@/lib/recording/read-input";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { daysFromNow, londonDayDiff, todayStr } from "@/lib/utils";
import type { LeaveRequest } from "@/types";

export const dynamic = "force-dynamic";

const daysIn = (requests: LeaveRequest[]) => requests.reduce((sum, l) => sum + (l.total_days ?? 0), 0);

// GET /api/v1/leave?staff_id=&status=&leave_type=&since= → waiting for a decision first,
// then the latest. The counts are over everybody, whatever the filters.
export const GET = loading("Leave", async (req: NextRequest) => {
  const auth = await getRequestIdentity(req);
  if (auth instanceof NextResponse) return auth;
  const params = req.nextUrl.searchParams;
  const staffId = params.get("staff_id");
  const status = params.get("status");
  const type = params.get("leave_type");
  const since = params.get("since");

  // Everybody can see their own, which is what My Day shows them.
  const seesAll = hasPermission(auth.role, PERMISSIONS.VIEW_LEAVE);
  const all = (await dal.leave.findAll()).filter((l) => seesAll || l.staff_id === auth.userId);
  const waitingFirst = (l: LeaveRequest) => (l.status === "pending" ? 0 : 1);
  const today = todayStr();
  const approved = all.filter((l) => l.status === "approved");
  const recent = all.filter((l) => l.start_date >= daysFromNow(-30));
  const recentSickness = recent.filter((l) => l.leave_type === "sick");
  return NextResponse.json({
    data: all
      .filter((l) => (!staffId || l.staff_id === staffId) && (!status || l.status === status)
        && (!type || l.leave_type === type) && (!since || l.start_date >= since))
      .sort((a, b) => waitingFirst(a) - waitingFirst(b) || b.start_date.localeCompare(a.start_date)),
    meta: {
      total: all.length,
      approved: approved.length,
      pending: all.filter((l) => l.status === "pending").length,
      on_leave_today: approved.filter((l) => l.start_date <= today && l.end_date >= today).length,
      sick_last_30_days: daysIn(recentSickness),
      sick_instances_last_30: recentSickness.length,
      annual_days_last_30: daysIn(recent.filter((l) => l.leave_type === "annual_leave")),
      toil_days_last_30: daysIn(recent.filter((l) => l.leave_type === "toil")),
    },
  });
});

// POST /api/v1/leave → ask for leave, for yourself or, if you decide on leave, for
// somebody else. Only somebody who decides on leave can enter it already approved.
export const POST = saving("This leave request", async (req: NextRequest) => {
  const auth = await getRequestIdentity(req);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const decides = hasPermission(auth.role, PERMISSIONS.APPROVE_LEAVE);
  const staff_id = await requireStaff(body.staff_id);
  if (!decides && !(staff_id === auth.userId && hasPermission(auth.role, PERMISSIONS.REQUEST_LEAVE))) {
    return NextResponse.json({ error: "You can only ask for your own leave. Please ask a manager to enter this." }, { status: 403 });
  }
  const start_date = requireDate(body.start_date, "The first day of leave");
  const end_date = requireDate(body.end_date, "The last day of leave");
  if (end_date < start_date) throw new InputError("The last day of leave is before the first.");
  const leave_type = readChoice(body.leave_type, LEAVE_TYPES, "type of leave");
  const approved = decides && body.status === "approved";
  const request = await dal.leave.create({
    home_id: tenantHomeId(),
    staff_id, leave_type, start_date, end_date,
    total_days: londonDayDiff(end_date, new Date(start_date)) + 1,
    reason: textOf(body.reason) || null,
    status: approved ? "approved" : "pending",
    approved_by: approved ? auth.userId : null,
    approved_at: approved ? new Date().toISOString() : null,
    return_to_work_required: leave_type === "sick",
    return_to_work_completed: false, return_to_work_date: null, return_to_work_by: null, return_to_work_notes: null,
    created_by: auth.userId,
  });
  auditFromRequest(req, { entityType: "leave_request", entityId: request.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: request }, { status: 201 });
});

// PATCH /api/v1/leave { id, status } → approve or decline it, or
//                     { id, return_to_work_completed, return_to_work_notes } → the talk on coming back.
export const PATCH = saving("This change", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.APPROVE_LEAVE);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const id = textOf(body.id);
  const before = (await dal.leave.findAll()).find((l) => l.id === id);
  if (!before) return NextResponse.json({ error: "Leave request not found" }, { status: 404 });
  const old = { ...before };
  const updated = await dal.leave.update(id, body.return_to_work_completed === true
    ? {
        return_to_work_completed: true, return_to_work_date: todayStr(), return_to_work_by: auth.userId,
        return_to_work_notes: requireText(body.return_to_work_notes, "A note of what was talked about"),
      }
    : {
        status: readChoice(body.status, ["approved", "declined"] as const, "decision"),
        approved_by: auth.userId, approved_at: new Date().toISOString(),
      });
  auditFromRequest(req, {
    entityType: "leave_request", entityId: id, action: "update", before: old, after: { ...updated }, performedBy: auth.userId,
  });
  return NextResponse.json({ data: updated });
});
