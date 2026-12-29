import { readJsonBody } from "@/lib/http/read-json";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { saveFailure } from "@/lib/http/storage-error";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePermissionAsync(req, PERMISSIONS.ADD_OVERSIGHT);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const note = typeof body?.oversight_note === "string" ? body.oversight_note.trim() : "";
  if (!note) return NextResponse.json({ error: "Write the oversight note before saving it." }, { status: 400 });

  try {
    if (!(await dal.incidents.findById(id))) {
      return NextResponse.json({ error: "Incident not found" }, { status: 404 });
    }
    // Whose oversight it is comes from the session, never from the request.
    const updated = await dal.incidents.addOversight(id, note, auth.userId);
    return NextResponse.json({ data: updated, message: "Oversight recorded" });
  } catch (err) {
    return saveFailure("This oversight note", err);
  }
}
