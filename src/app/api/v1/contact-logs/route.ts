import { saving } from "@/lib/http/storage-error";
import { readJsonBody } from "@/lib/http/read-json";
import { getRequestIdentity } from "@/lib/auth-guard";
import { requireFields } from "@/lib/http/require-fields";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import type { ContactLog, ContactPerson } from "@/types/extended";
import { homeFor } from "@/lib/supabase/tenant";
import { auditFromRequest } from "@/lib/audit/audit-recorder";

/** A log as GET returns it: the stored row plus its contact-person join. */
export type ContactLogEnriched = ContactLog & { contact_person: ContactPerson | null };

export type ContactLogsResponse = {
  data: ContactLogEnriched[];
  meta: { total: number; concerns: number; cancelled: number; distress: number };
};

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId        = searchParams.get("child_id");
  const arrangementId  = searchParams.get("arrangement_id");

  let records;
  if (arrangementId) {
    records = await intelligenceDal.contactLogs.findByArrangement(arrangementId);
  } else if (childId) {
    records = await intelligenceDal.contactLogs.findByChild(childId);
  } else {
    records = await intelligenceDal.contactLogs.findAll(homeFor(searchParams.get("home_id")));
  }

  const people = new Map((await intelligenceDal.contactPersons.findAll()).map((person) => [person.id, person]));
  // Enrich with contact person
  const enriched: ContactLogEnriched[] = records.map((log) => ({
    ...log,
    contact_person: people.get(log.contact_person_id) ?? null,
  }));

  // Summary meta
  const total     = enriched.length;
  const concerns  = enriched.filter((l) => l.concerns_identified).length;
  const cancelled = enriched.filter((l) => l.status === "cancelled").length;
  const distress  = enriched.filter((l) => l.yp_mood_after === "distressed").length;

  return NextResponse.json({
    data: enriched,
    meta: { total, concerns, cancelled, distress },
  });
}

export const POST = saving("This contact record", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.EDIT_YOUNG_PEOPLE);
  if (auth instanceof NextResponse) return auth;

  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  // Practice record: the author is the authenticated caller. An unresolved
  // live session records unattributed ('') rather than blocking or guessing.
  const __identity = await getRequestIdentity(req);
  const recordedBy = __identity instanceof NextResponse ? "" : __identity.userId;

  // require-fields.ts cites this record in its own header as the motivating
  // case, but only the identity field was ever required. The judgements it
  // names — a contact log defaulting to outcome "positive" with
  // safeguarding_concern false — kept defaulting, and the family-contact page
  // renders them straight out as "Concerns identified: none".
  const missing = requireFields(body, [
    "child_id", "outcome", "concerns_identified", "safeguarding_concern",
  ]);
  if (missing) return missing;
  const record = await intelligenceDal.contactLogs.create({
    ...body,
    created_by: recordedBy,
    status:     body.status     ?? "completed",
    outcome:    body.outcome,
    concerns_identified: body.concerns_identified,
    safeguarding_concern: body.safeguarding_concern,
    follow_up_required:  body.follow_up_required ?? false,
    social_worker_notified: body.social_worker_notified ?? false,
    photos_shared:  body.photos_shared ?? false,
    gifts_received: body.gifts_received ?? false,
    cara_analysis: null,
  });
  auditFromRequest(req, { entityType: "contact_log", entityId: record.id, action: "create", performedBy: auth.userId, after: { ...record } });
  return NextResponse.json({ data: record }, { status: 201 });
});
