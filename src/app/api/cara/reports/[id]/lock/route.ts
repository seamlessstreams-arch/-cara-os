// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/reports/[id]/lock
//
// POST  — Lock an approved report, so it can't change again.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { lockReport } from "@/lib/cara/reports/approval-workflow";
import { reportActor } from "@/lib/cara/reports/report-actor";
import { saving } from "@/lib/http/storage-error";

export const POST = saving("The lock", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const who = await reportActor(req, "decide");
  if (who instanceof NextResponse) return who;
  return NextResponse.json({ ok: true, data: await lockReport((await params).id, who.userId, who.role) });
});
