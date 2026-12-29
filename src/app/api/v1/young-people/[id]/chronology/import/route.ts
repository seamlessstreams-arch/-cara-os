// CARA — POST /api/v1/young-people/[id]/chronology/import
//
// Convert a pasted/uploaded prior-placement chronology into Cara's format.
// mode "preview" parses and returns structured entries (nothing saved);
// mode "commit" saves the (optionally edited) entries as chronology records
// marked `imported`, so they slot into the live per-child chronology by date.
// Deterministic parse always; the saved entries auto-merge with live sources.
import { NextResponse, type NextRequest } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { getRequestIdentity } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { saving } from "@/lib/http/storage-error";
import { withShiftAccess } from "@/lib/permissions/with-shift-access";
import { parseChronologyText } from "@/lib/chronology/chronology-import";
import { readChoice, readPastDate, requireText, textOf } from "@/lib/recording/read-input";
import { writeChronology } from "@/lib/recording/write";
import { CHRONOLOGY_CATEGORIES, type ChronologyEntry } from "@/types/extended";
import { readJsonBody } from "@/lib/http/read-json";

export const dynamic = "force-dynamic";

const SIGNIFICANCE: readonly ChronologyEntry["significance"][] = ["routine", "significant", "critical"];

/** The same event brought in twice has the same day and title. */
const sameEvent = (e: { date: string; title: string }) => `${e.date}|${e.title.slice(0, 60)}`;

async function importChronology(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const { id: childId } = await params;
  if (!(await dal.youngPeople.findAll()).some((child) => child.id === childId)) {
    return NextResponse.json({ error: "Child not found" }, { status: 404 });
  }

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;
  const sourceLabel = textOf(body.source_label) || "Imported — prior chronology";

  // ── Preview: parse the pasted text ──
  if (body.mode !== "commit") {
    return NextResponse.json({ data: { ...parseChronologyText(textOf(body.text)), source_label: sourceLabel } });
  }

  // ── Commit: save the confirmed entries (sent back from the preview) ──
  const sent: Record<string, unknown>[] = Array.isArray(body.entries) ? body.entries : [];
  if (sent.length === 0) throw new InputError("There is nothing to import.");
  // All of them are checked before any is stored.
  const entries = sent.map((e) => ({
    date: readPastDate(requireText(e.date, "The date of every event")),
    title: requireText(e.title, "A title for every event").slice(0, 200),
    description: textOf(e.description),
    category: readChoice(e.category, CHRONOLOGY_CATEGORIES, "category"),
    significance: readChoice(e.significance, SIGNIFICANCE, "significance"),
  }));

  // Left out if they are already here, so an import that stopped part way can be run again.
  const alreadyHere = new Set((await dal.chronology.findByChild(childId)).filter((e) => e.imported).map(sameEvent));
  let saved = 0;
  try {
    for (const entry of entries) {
      if (alreadyHere.has(sameEvent(entry))) continue;
      await writeChronology({ ...entry, childId, time: null, recordedBy: identity.userId, importedFrom: sourceLabel });
      alreadyHere.add(sameEvent(entry));
      saved += 1;
    }
  } finally {
    if (saved > 0) {
      auditFromRequest(req, {
        entityType: "young_person", entityId: childId, action: "update", performedBy: identity.userId,
        metadata: { chronology_entries_imported: saved, source: sourceLabel },
      });
    }
  }
  return NextResponse.json({ data: { saved, skipped: entries.length - saved, total: entries.length } }, { status: 201 });
}

export const POST = withShiftAccess("child_record", "edit", saving("This chronology", importChronology));
