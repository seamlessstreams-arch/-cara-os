import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { requireFields } from "@/lib/http/require-fields";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import type { ContactArrangement, ContactPerson } from "@/types/extended";
import { homeFor } from "@/lib/supabase/tenant";
import { auditFromRequest } from "@/lib/audit/audit-recorder";

/** An arrangement as GET returns it: the stored row plus its contact-person join. */
export type ContactArrangementEnriched = ContactArrangement & {
  contact_person: ContactPerson | null;
};

export type ContactArrangementsResponse = {
  data: ContactArrangementEnriched[];
  meta: { total: number };
};

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId  = searchParams.get("child_id");

  let records;
  if (childId) {
    records = await intelligenceDal.contactArrangements.findByChild(childId);
  } else {
    records = await intelligenceDal.contactArrangements.findAll(homeFor(searchParams.get("home_id")));
  }

  const people = new Map((await intelligenceDal.contactPersons.findAll()).map((person) => [person.id, person]));
  // Enrich with contact person details
  const enriched: ContactArrangementEnriched[] = records.map((arr) => ({
    ...arr,
    contact_person: people.get(arr.contact_person_id) ?? null,
  }));

  return NextResponse.json({ data: enriched, meta: { total: enriched.length } });
}

export const POST = saving("This contact arrangement", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.EDIT_YOUNG_PEOPLE);
  if (auth instanceof NextResponse) return auth;

  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const __missing = requireFields(body, ["child_id"]);
  if (__missing) return __missing;
  const record = await intelligenceDal.contactArrangements.create(body);
  auditFromRequest(req, { entityType: "contact_arrangement", entityId: record.id, action: "create", performedBy: auth.userId, after: { ...record } });
  return NextResponse.json({ data: record }, { status: 201 });
});
