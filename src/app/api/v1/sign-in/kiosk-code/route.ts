import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { currentKioskCode, getHomeSignInConfig } from "@/lib/attendance/presence-verification";

export const dynamic = "force-dynamic";

// GET /api/v1/sign-in/kiosk-code
//
// The rotating code a home's sign-in kiosk/QR display shows. Staff entering it at
// clock-in proves recent physical presence (the code changes every window, so it
// can't be shared usefully). Returns the code for this home + how long
// it's valid, so a mounted kiosk page can refresh. No personal data, no location.
export async function GET(req: NextRequest) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const homeId = tenantHomeId();
  const now = new Date().toISOString();
  const cfg = getHomeSignInConfig(homeId);
  const code = currentKioskCode(homeId, now);

  // Seconds until this code rotates (for the kiosk page to auto-refresh).
  const windowMs = cfg.kiosk_window_minutes * 60000;
  const validForSeconds = Math.round((windowMs - (Date.parse(now) % windowMs)) / 1000);

  return NextResponse.json({
    data: { home_id: homeId, code, window_minutes: cfg.kiosk_window_minutes, valid_for_seconds: validForSeconds },
  });
}
