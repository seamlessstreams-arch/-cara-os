import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { resolveCommsUser, auditComms } from "@/lib/comms/comms-service";
import { saving } from "@/lib/http/storage-error";
import { STAFF_TRUST_NOTICE_VERSION } from "@/types/comms";
import { readJsonBody } from "@/lib/http/read-json";

export const dynamic = "force-dynamic";

// GET /api/v1/comms/trust-notice → current version + whether the user has acknowledged it.
export async function GET(req: NextRequest) {
  const user = await resolveCommsUser(req);
  const latest = await dal.staffTrustNoticeAcks.latestForUser(user.id);
  const acknowledged = !!latest && latest.notice_version === STAFF_TRUST_NOTICE_VERSION;
  return NextResponse.json({
    data: {
      version: STAFF_TRUST_NOTICE_VERSION,
      acknowledged,
      acknowledged_at: acknowledged ? latest!.acknowledged_at : null,
    },
  });
}

// POST /api/v1/comms/trust-notice → acknowledge the current Staff Trust Notice.
export const POST = saving("This acknowledgement", async (req: NextRequest) => {
  const user = await resolveCommsUser(req);
  let body: { device_id?: string } = {};
  try {
    const __parsed = await readJsonBody(req);
    if (!__parsed.ok) return __parsed.response;
    body = __parsed.data;
  } catch {
    /* no body */
  }
  const ack = await dal.staffTrustNoticeAcks.create({
    organisation_id: "org_default",
    user_id: user.id,
    notice_version: STAFF_TRUST_NOTICE_VERSION,
    device_id: body.device_id ?? null,
  });
  auditComms("trust_notice_acknowledged", user, ack.id, { version: STAFF_TRUST_NOTICE_VERSION });
  return NextResponse.json({ data: ack }, { status: 201 });
});
