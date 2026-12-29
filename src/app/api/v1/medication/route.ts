import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { errorMessage } from "@/lib/http/error-message";
import { storageFailure } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { medicationOverview } from "@/lib/recording/medication";

export const dynamic = "force-dynamic";

// GET /api/v1/medication?child_id= → everything the Medication page shows.
//
// It needs a route of its own: the catch-all answers with a flat list, and the
// page, which reads `medications`, `mar` and `today_schedule`, showed nothing.
export async function GET(req: NextRequest) {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_MEDICATION);
  if (auth instanceof NextResponse) return auth;
  try {
    return NextResponse.json(await medicationOverview(req.nextUrl.searchParams.get("child_id")));
  } catch (err) {
    return storageFailure("Medication records", { message: errorMessage(err), code: (err as { code?: string }).code });
  }
}
