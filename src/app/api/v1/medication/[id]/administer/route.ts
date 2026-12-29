import { NextRequest, NextResponse } from "next/server";
import { extractRequestAuditContext, recordEntityAudit } from "@/lib/audit/audit-recorder";
import { getRequestIdentity } from "@/lib/auth-guard";
import { readJsonBody } from "@/lib/http/read-json";
import { saveFailure } from "@/lib/http/storage-error";
import { withShiftAccess } from "@/lib/permissions/with-shift-access";
import { recordDose } from "@/lib/recording/medication";

export const dynamic = "force-dynamic";

// POST /api/v1/medication/:id/administer → record a dose. `id` is the scheduled
// dose or, when nothing was scheduled, the medicine (see recordDose).
async function administerMedication(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  try {
    const outcome = await recordDose(id, parsed.data, identity.userId);
    await recordEntityAudit({
      ...extractRequestAuditContext(req), entityType: "medication_administration", entityId: outcome.data.id, action: "create", performedBy: identity.userId,
    });
    return NextResponse.json(outcome);
  } catch (err) {
    return saveFailure("This dose", err);
  }
}

// Administering medication is an operational write — guarded by medication / create.
export const POST = withShiftAccess("medication", "create", administerMedication);
