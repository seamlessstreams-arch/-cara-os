// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/reports/[id]
//
// GET   — One report with its sections and evidence.
// PUT   — Reword a section by hand (action: "update_section").
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { noSuchReport, reportActor } from "@/lib/cara/reports/report-actor";
import { getReport, updateReportSection } from "@/lib/cara/reports/report-generator";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { readChoice, requireText } from "@/lib/recording/read-input";

type Params = { params: Promise<{ id: string }> };

export const GET = loading("This report", async (req: NextRequest, { params }: Params) => {
  const who = await reportActor(req, "read");
  if (who instanceof NextResponse) return who;
  const data = await getReport((await params).id);
  return data ? NextResponse.json({ ok: true, data }) : noSuchReport();
});

export const PUT = saving("This section", async (req: NextRequest, { params }: Params) => {
  const who = await reportActor(req, "write");
  if (who instanceof NextResponse) return who;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  readChoice(body.action, ["update_section"] as const, "change");
  const data = await updateReportSection(
    requireText(body.sectionId, "The section"), (await params).id, requireText(body.content, "The wording"), who.userId,
  );
  return data
    ? NextResponse.json({ ok: true, data })
    : NextResponse.json({ ok: false, error: "That section isn't on this report." }, { status: 404 });
});
