import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";
import type { LiversAnalysis } from "@/types/extended";
import { canPerformLiversAction, resolveLiversRole } from "@/lib/livers-access";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const record = await intelligenceDal.liversAnalyses.findById(id);
  if (!record) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ data: record });
}

export const PATCH = saving("This analysis", async (
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) => {
  const { id } = await params;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data as Partial<LiversAnalysis> & { user_role?: string };
  const role = await resolveLiversRole(req, body.user_role);
  const { user_role: _userRole, ...patchData } = body;

  const requestedAction =
    body.status === "approved"
      ? "analysis:approve"
      : body.status === "reviewed"
      ? "analysis:review"
      : body.quality_check_notes || body.reviewed_by
      ? "analysis:audit_comment"
      : "analysis:create";

  if (!canPerformLiversAction(role, requestedAction)) {
    return NextResponse.json({ error: "Forbidden for your role" }, { status: 403 });
  }

  const updated = await intelligenceDal.liversAnalyses.patch(id, patchData);
  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ data: updated });
});
