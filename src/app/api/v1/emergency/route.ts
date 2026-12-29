import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { db } from "@/lib/db/store";
import { readJsonBody } from "@/lib/http/read-json";
import { storageFailure } from "@/lib/http/storage-error";
import { loadEmergencyAlerts, triggerEmergency } from "@/lib/staffing/emergency-service";
import { EMERGENCY_TYPE_LABEL, type EmergencyType } from "@/lib/staffing/emergency-types";
import { staffNameForAlert } from "@/lib/staffing/staff-name";
import { logRecordingFailure } from "@/lib/supabase/recording";
import { tenantHomeId } from "@/lib/supabase/tenant";

export const dynamic = "force-dynamic";

// GET /api/v1/emergency → active emergency alerts for the home.
export async function GET(req: NextRequest) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  try {
    await loadEmergencyAlerts();
  } catch (err) {
    return storageFailure("Emergency alerts", err as Error);
  }
  return NextResponse.json({ data: db.emergencyAlerts.findActive(tenantHomeId()) });
}

// POST /api/v1/emergency → raise an emergency (alert + privacy-safe broadcast).
//   body: { type, location?, note? }
export async function POST(req: NextRequest) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body: { type?: EmergencyType; location?: string; note?: string } = parsed.data;
  if (!body.type || !(body.type in EMERGENCY_TYPE_LABEL)) {
    return NextResponse.json({ error: "A valid emergency type is required" }, { status: 400 });
  }

  try {
    const result = await triggerEmergency({
      homeId: tenantHomeId(),
      raisedBy: identity.userId,
      raisedByName: await staffNameForAlert(identity.userId),
      type: body.type,
      location: body.location?.trim() || null,
      note: body.note?.trim() || null,
    });
    return NextResponse.json({ data: result }, { status: 201 });
  } catch (err) {
    logRecordingFailure("emergency alert not sent", err);
    return NextResponse.json(
      { error: "Cara couldn't show it on other people's screens", storage_unavailable: true },
      { status: 503 },
    );
  }
}
