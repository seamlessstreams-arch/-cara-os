import { NextRequest, NextResponse } from "next/server";
import { loadCurrentShifts } from "@/lib/attendance/clocking";
import { getRequestIdentity } from "@/lib/auth-guard";
import { dal } from "@/lib/db";
import { storageFailure } from "@/lib/http/storage-error";
import { buildSafeStaffingStatus } from "@/lib/staffing/safe-staffing-service";
import { tenantHomeId } from "@/lib/supabase/tenant";

export const dynamic = "force-dynamic";

// GET /api/v1/safe-staffing → real-time safe-staffing status for the home, computed
// from who is actually clocked in right now.
export async function GET(req: NextRequest) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  try {
    const [people] = await Promise.all([dal.staff.findAll(), loadCurrentShifts()]);
    return NextResponse.json({ data: buildSafeStaffingStatus(tenantHomeId(), new Date().toISOString(), people) });
  } catch (err) {
    return storageFailure("Who is on shift", err as Error);
  }
}
