// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/reports/generate
//
// POST  — Write a new report about a child from their records. Only answered as
//         done once the report and all of its sections are stored.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { reportActor } from "@/lib/cara/reports/report-actor";
import { generateChildReport } from "@/lib/cara/reports/report-generator";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { readChoice, requireDate, requireText } from "@/lib/recording/read-input";
import { homeFor } from "@/lib/supabase/tenant";
import { REPORT_AUDIENCES, REPORT_TYPES } from "@/types/cara-reports";

export const POST = saving("This report", async (req: NextRequest) => {
  const who = await reportActor(req, "write");
  if (who instanceof NextResponse) return who;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const childId = requireText(body.childId, "The child");
  const reportType = readChoice(body.reportType, REPORT_TYPES, "type of report");
  const audience = readChoice(body.audience, REPORT_AUDIENCES, "audience");
  const dateRangeStart = requireDate(body.dateRangeStart, "The start date");
  const dateRangeEnd = requireDate(body.dateRangeEnd, "The end date");
  if (dateRangeEnd < dateRangeStart) throw new InputError("The end date is before the start date.");

  const data = await generateChildReport({
    organisationId: process.env.SUPABASE_ORG_ID ?? "org_default",
    homeId: homeFor(body.homeId),
    childId, reportType, audience, dateRangeStart, dateRangeEnd,
    requestedBy: who.userId,
  });
  return NextResponse.json({ ok: true, data });
});
