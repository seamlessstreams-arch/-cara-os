import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { storageFailure } from "@/lib/http/storage-error";
import { buildWorkforceEvidencePackForHome } from "@/lib/oversight/workforce-oversight-service";
import { tenantHomeId } from "@/lib/supabase/tenant";

export const dynamic = "force-dynamic";

// GET /api/v1/workforce-oversight/evidence[?period=7]
// Audit-ready, inspector-facing evidence pack assembling what the workforce engine
// captured. Read-only.
export async function GET(req: NextRequest) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const period = Number(req.nextUrl.searchParams.get("period"));
  const periodDays = Number.isFinite(period) && period > 0 ? period : undefined;
  try {
    return NextResponse.json({ data: await buildWorkforceEvidencePackForHome(tenantHomeId(), new Date().toISOString(), periodDays) });
  } catch (err) {
    return storageFailure("The workforce evidence pack", err as Error);
  }
}
