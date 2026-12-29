// ══════════════════════════════════════════════════════════════════════════════
// /api/v1/records — "Record anything"
//
// POST  saves what somebody wrote about a child, a colleague or the home.
// GET   lists the notes about the home, or about one colleague (?staff_id=).
//       Records about a child live with that child's other records.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { extractRequestAuditContext, recordEntityAudit } from "@/lib/audit/audit-recorder";
import { getRequestIdentity } from "@/lib/auth-guard";
import { dal } from "@/lib/db";
import { readJsonBody } from "@/lib/http/read-json";
import { saveFailure, storageFailure } from "@/lib/http/storage-error";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { recordAnything } from "@/lib/recording/record-anything";
import type { RecordedNote } from "@/types/extended";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  // Who wrote it is whoever is signed in, never a name sent by the browser.
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;

  try {
    const outcome = await recordAnything(parsed.data, identity.userId);
    const { data } = outcome;
    // A Care Event keeps an audit trail of its own.
    if (data.entity_type !== "care_event") {
      await recordEntityAudit({
        ...extractRequestAuditContext(req),
        entityType: data.entity_type,
        entityId: data.id,
        action: "create",
        performedBy: identity.userId,
        metadata: { reference: data.reference, severity: data.severity, about_staff_id: data.about_staff_id },
      });
    }
    return NextResponse.json(outcome, { status: 201 });
  } catch (err) {
    return saveFailure("Your note", err);
  }
}

export async function GET(req: NextRequest) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;

  const colleague = new URL(req.url).searchParams.get("staff_id");
  try {
    const notes = colleague ? await staffNotesFor(colleague, identity) : await dal.homeNotes.findAll();
    return NextResponse.json({ data: notes.sort((a, b) => b.created_at.localeCompare(a.created_at)) });
  } catch (err) {
    return storageFailure("These notes", err as Error);
  }
}

/** People who manage staff see every note about a colleague; everybody else sees
 *  the ones they wrote. Nobody is shown a note somebody else wrote about them. */
async function staffNotesFor(
  colleague: string, reader: { userId: string; role: Parameters<typeof hasPermission>[0] },
): Promise<RecordedNote[]> {
  const readsAll = reader.userId !== colleague && hasPermission(reader.role, PERMISSIONS.MANAGE_SUPERVISION);
  const notes = await dal.staffNotes.findAll({ staff_id: colleague });
  return notes.filter((note) => note.staff_id === colleague && (readsAll || note.created_by === reader.userId));
}
