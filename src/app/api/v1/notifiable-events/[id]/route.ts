import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readNotified } from "@/lib/recording/notifiable-event";
import { readChoice, requireText } from "@/lib/recording/read-input";
import { NOTIFIED_PARTY_LABELS, type NotifiedParty } from "@/types/extended";

export const dynamic = "force-dynamic";

const PARTIES = Object.keys(NOTIFIED_PARTY_LABELS) as NotifiedParty[];

// PATCH /api/v1/notifiable-events/[id] { party, notified_date, method, reference?, body? }
// → records that Ofsted, or one of the authorities, has been told. Cara sends nothing.
export const PATCH = saving("This notification", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_INCIDENTS);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const party = readChoice(body.party, PARTIES, "authority that was told");
  requireText(body.notified_date, "The date they were told");
  const event = await dal.notifiableEvents.findById((await params).id);
  if (!event) return NextResponse.json({ error: "Notifiable event not found" }, { status: 404 });
  if (event[party].notified_date) {
    return NextResponse.json({ error: `It is already recorded that ${NOTIFIED_PARTY_LABELS[party]} was told.` }, { status: 409 });
  }

  const told = readNotified(body, party, event.date);
  const updated = await dal.notifiableEvents.recordNotified(event, party, told);
  auditFromRequest(req, {
    entityType: "notifiable_event", entityId: event.id, action: "update", performedBy: auth.userId,
    before: { [party]: event[party], ofsted_status: event.ofsted_status },
    after: { [party]: told, ofsted_status: updated.ofsted_status },
  });
  return NextResponse.json({ data: updated });
});
