// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/reports/[id]/rewrite
//
// POST  — Have Cara reword a section for a different audience, keeping its facts.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { reportActor } from "@/lib/cara/reports/report-actor";
import { rewriteSection } from "@/lib/cara/reports/report-generator";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { readChoice, requireText } from "@/lib/recording/read-input";
import { REPORT_AUDIENCES } from "@/types/cara-reports";

export const POST = saving("The new wording", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const who = await reportActor(req, "write");
  if (who instanceof NextResponse) return who;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const sectionId = requireText(body.sectionId, "The section");
  const audience = readChoice(body.audience, REPORT_AUDIENCES, "audience");
  const data = await rewriteSection(sectionId, (await params).id, audience, who.userId);
  return data
    ? NextResponse.json({ ok: true, data })
    : NextResponse.json({ ok: false, error: "There is no wording in that section to rewrite." }, { status: 404 });
});
