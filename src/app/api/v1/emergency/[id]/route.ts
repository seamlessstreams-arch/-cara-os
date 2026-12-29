import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { readJsonBody } from "@/lib/http/read-json";
import { saveFailure } from "@/lib/http/storage-error";
import { acknowledgeEmergency, loadEmergencyAlerts, resolveEmergency } from "@/lib/staffing/emergency-service";
import { staffNameForAlert } from "@/lib/staffing/staff-name";

export const dynamic = "force-dynamic";

// PATCH /api/v1/emergency/[id] → acknowledge (I'm responding) or resolve an alert.
//   body: { action: "acknowledge" | "resolve" }
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const now = new Date().toISOString();

  try {
    await loadEmergencyAlerts();
    if (parsed.data.action === "acknowledge") {
      const updated = await acknowledgeEmergency(id, identity.userId, await staffNameForAlert(identity.userId), now);
      if (!updated) return NextResponse.json({ error: "Emergency not found or already resolved" }, { status: 404 });
      return NextResponse.json({ data: updated });
    }
    if (parsed.data.action === "resolve") {
      const updated = await resolveEmergency(id, identity.userId, now);
      if (!updated) return NextResponse.json({ error: "Emergency not found" }, { status: 404 });
      return NextResponse.json({ data: updated });
    }
  } catch (err) {
    return saveFailure("Your response to this emergency", err);
  }
  return NextResponse.json({ error: "action must be 'acknowledge' or 'resolve'" }, { status: 400 });
}
