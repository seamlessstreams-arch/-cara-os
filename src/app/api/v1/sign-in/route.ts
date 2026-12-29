import { NextRequest, NextResponse } from "next/server";
import { loadCurrentShifts, recordClockIn, recordClockOut } from "@/lib/attendance/clocking";
import { buildSignInStatus, type PresenceVerificationInput } from "@/lib/attendance/sign-in-service";
import { getRequestIdentity } from "@/lib/auth-guard";
import { dal } from "@/lib/db";
import { readJsonBody } from "@/lib/http/read-json";
import { saveFailure, storageFailure } from "@/lib/http/storage-error";

export const dynamic = "force-dynamic";

// GET /api/v1/sign-in → the acting staff member's clock-in status + smart briefing
// (their shift, lateness, who else is on shift, staffing level).
export async function GET(req: NextRequest) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  try {
    return NextResponse.json({ data: await statusOf(identity.userId) });
  } catch (err) {
    return storageFailure("Your shift", err as Error);
  }
}

// POST /api/v1/sign-in → clock the acting staff member in or out.
//   body: { action: "clock_in" | "clock_out", note?: string }
// Server-side: the subject is always whoever is signed in — you can only sign
// yourself in/out. No biometrics, no location capture.
export async function POST(req: NextRequest) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body: { action?: string; note?: string; verification?: PresenceVerificationInput } = parsed.data;
  const now = new Date().toISOString();

  if (body.action !== "clock_in" && body.action !== "clock_out") {
    return NextResponse.json({ error: "action must be 'clock_in' or 'clock_out'" }, { status: 400 });
  }
  try {
    if (body.action === "clock_in") {
      const result = await recordClockIn(identity.userId, now, { note: body.note, verification: body.verification });
      return NextResponse.json({ data: { ...result, status: await statusOf(identity.userId) } }, { status: 201 });
    }
    const result = await recordClockOut(identity.userId, now, { note: body.note });
    if (!result.was_on_shift) {
      return NextResponse.json({ error: "You are not currently clocked in." }, { status: 409 });
    }
    return NextResponse.json({ data: { ...result, status: await statusOf(identity.userId) } });
  } catch (err) {
    return saveFailure(body.action === "clock_in" ? "Your clock-in" : "Your clock-out", err);
  }
}

async function statusOf(staffId: string) {
  const [people] = await Promise.all([dal.staff.findAll(), loadCurrentShifts()]);
  return buildSignInStatus(staffId, new Date().toISOString(), people);
}
