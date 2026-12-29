import { readJsonBody } from "@/lib/http/read-json";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { withShiftAccess } from "@/lib/permissions/with-shift-access";
import { saveFailure } from "@/lib/http/storage-error";

export const dynamic = "force-dynamic";

// ── GET /api/v1/missing-episodes/[id] ── (guarded: missing_episode / view) ────

async function getEpisode(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const episode = await dal.missingEpisodes.findById(id);
  if (!episode) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ data: episode });
}

export const GET = withShiftAccess("missing_episode", "view", getEpisode);

// ── PATCH /api/v1/missing-episodes/[id] ──────────────────────────────────────

async function patchEpisode(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const __jb0 = await readJsonBody(req); if (!__jb0.ok) return __jb0.response; const body = __jb0.data;

  const existing = await dal.missingEpisodes.findById(id);
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Auto-calculate duration_hours when marking returned
  const extra: Partial<typeof body> = {};
  if (body.date_returned && body.time_returned && existing.date_missing && existing.time_missing) {
    try {
      const missedAt = new Date(`${existing.date_missing}T${existing.time_missing}`);
      const returnedAt = new Date(`${body.date_returned}T${body.time_returned}`);
      const diffMs = returnedAt.getTime() - missedAt.getTime();
      if (diffMs > 0) {
        extra.duration_hours = Math.round((diffMs / 3600000) * 10) / 10;
      }
    } catch {
      // ignore date parse errors
    }
  }

  try {
    return NextResponse.json({ data: await dal.missingEpisodes.patch(id, { ...body, ...extra }) });
  } catch (err) {
    return saveFailure("This change to the missing episode", err);
  }
}

// PATCH a missing episode is editing a sensitive operational record — shift-gated
// for general staff, like this route's GET; fail-closed once Supabase auth is on.
export const PATCH = withShiftAccess("missing_episode", "edit", patchEpisode);
