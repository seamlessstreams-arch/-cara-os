import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { storageFailure } from "@/lib/http/storage-error";
import { buildWorkforceOversightStatus } from "@/lib/oversight/workforce-oversight-service";
import { tenantHomeId } from "@/lib/supabase/tenant";

export const dynamic = "force-dynamic";

// GET /api/v1/workforce-oversight[?period=7]
// Read-only management-oversight summary of the workforce engine for the home
// (attendance/presence, message governance, emergencies, safe staffing).
export async function GET(req: NextRequest) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const period = Number(req.nextUrl.searchParams.get("period"));
  const periodDays = Number.isFinite(period) && period > 0 ? period : undefined;
  try {
    return NextResponse.json({ data: await buildWorkforceOversightStatus(tenantHomeId(), new Date().toISOString(), periodDays) });
  } catch (err) {
    return storageFailure("Workforce oversight", err as Error);
  }
}
