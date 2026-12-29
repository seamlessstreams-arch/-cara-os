// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/reports/[id]/reg45
//
// POST  — Suggest an approved report's sections as Regulation 45 evidence, each
//         one once. Answers with every item the report has given.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { linkReportToReg45 } from "@/lib/cara/reports/reg45-linking";
import { reportActor } from "@/lib/cara/reports/report-actor";
import { saving } from "@/lib/http/storage-error";

export const POST = saving("The Regulation 45 evidence", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const who = await reportActor(req, "decide");
  if (who instanceof NextResponse) return who;
  return NextResponse.json({ ok: true, data: await linkReportToReg45((await params).id, who.userId) });
});
