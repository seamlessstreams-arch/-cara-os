import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export const PATCH = saving("This entry", async (req: NextRequest, { params }: RouteParams) => {
  const { id } = await params;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data as {
    title?: string;
    description?: string;
    evidence?: string;
    category?: string;
    is_active?: boolean;
    reviewed_by?: string;
  };

  const patch: Record<string, unknown> = {};
  if (body.title !== undefined) patch.title = body.title;
  if (body.description !== undefined) patch.description = body.description;
  if (body.evidence !== undefined) patch.evidence = body.evidence;
  if (body.category !== undefined) patch.category = body.category;
  if (body.is_active !== undefined) patch.is_active = body.is_active;
  if (body.reviewed_by !== undefined) {
    patch.reviewed_by = body.reviewed_by;
    patch.reviewed_at = new Date().toISOString();
  }

  const updated = await intelligenceDal.practiceBank.patch(id, patch);

  if (!updated) {
    return NextResponse.json({ error: "Practice bank entry not found" }, { status: 404 });
  }

  return NextResponse.json({ data: updated });
});
