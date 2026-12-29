// ══════════════════════════════════════════════════════════════════════════════
// API — POST /api/cara/reports/[id]/file
// Files a locked report in the filing cabinet, once.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { reportActor } from "@/lib/cara/reports/report-actor";
import { fileLockedReport } from "@/lib/cara/reports/report-filing";
import { saving } from "@/lib/http/storage-error";

export const POST = saving("The filed copy", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const who = await reportActor(req, "decide");
  if (who instanceof NextResponse) return who;
  const { filingPath, documentId } = await fileLockedReport((await params).id, who.userId);
  return NextResponse.json({ ok: true, filingPath, documentId });
});
