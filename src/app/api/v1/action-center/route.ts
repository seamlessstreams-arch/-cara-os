import { NextRequest, NextResponse } from "next/server";
import { buildActionCenterForStaff } from "@/lib/action-center/action-center-service";
import { resolveCommsUser } from "@/lib/comms/comms-service";
import { getRequestIdentity } from "@/lib/auth-guard";
import { storageFailure } from "@/lib/http/storage-error";

export const dynamic = "force-dynamic";

// GET /api/v1/action-center → the acting user's live action items (emergencies,
// comms acknowledgements, safe-staffing criticals, approvals awaiting sign-off).
export async function GET(req: NextRequest) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  try {
    return NextResponse.json({ data: await buildActionCenterForStaff(await resolveCommsUser(req), new Date().toISOString()) });
  } catch (err) {
    return storageFailure("What needs you now", err as Error);
  }
}
