// ══════════════════════════════════════════════════════════════════════════════
// GET /api/v1/recruitment/export?type=<audit|time-to-appoint|scr>
//
// Returns a text/csv download for the requested report. Wired to the three
// disabled buttons on Recruitment > Reports (audit bundle, time-to-appoint,
// SCR) so a manager can pull an Ofsted-shaped file today, before any ATS
// integration is in place.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { loading } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { candidateAuditCsv, timeToAppointCsv, scrCsv } from "@/lib/recruitment/csv-export";
import { todayStr } from "@/lib/utils";

export const dynamic = "force-dynamic";

function csv(name: string, body: string): NextResponse {
  const today = todayStr();
  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}-${today}.csv"`,
      "cache-control": "no-store",
    },
  });
}

// A file that couldn't be read is refused, not handed over empty: an empty
// Single Central Record says nobody has been checked.
export const GET = loading("The recruitment export", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;
  const type = req.nextUrl.searchParams.get("type");

  const candidates = await dal.candidateProfiles.findAll();

  if (type === "audit") {
    return csv("recruitment-audit", candidateAuditCsv(candidates));
  }

  if (type === "time-to-appoint") {
    return csv("time-to-appoint", timeToAppointCsv(candidates));
  }

  if (type === "scr") {
    const checks = await dal.candidateChecks.findAll();
    return csv("scr", scrCsv(candidates, new Map(candidates.map((c) => [c.id, checks.filter((k) => k.candidate_id === c.id)]))));
  }

  return NextResponse.json(
    { error: "Unknown export type. Use ?type=audit | time-to-appoint | scr" },
    { status: 400 },
  );
});
