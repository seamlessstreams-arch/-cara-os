import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { requireFields } from "@/lib/http/require-fields";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { auditFromRequest } from "@/lib/audit/audit-recorder";

export async function GET() {
  const records = await intelligenceDal.contactPersons.findAll();
  return NextResponse.json({ data: records });
}

export const POST = saving("This contact", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.EDIT_YOUNG_PEOPLE);
  if (auth instanceof NextResponse) return auth;

  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const __missing = requireFields(body, ["name"]);
  if (__missing) return __missing;
  const record = await intelligenceDal.contactPersons.create(body);
  auditFromRequest(req, { entityType: "contact_person", entityId: record.id, action: "create", performedBy: auth.userId, after: { ...record } });
  return NextResponse.json({ data: record }, { status: 201 });
});
