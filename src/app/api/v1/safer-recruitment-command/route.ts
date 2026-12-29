// ══════════════════════════════════════════════════════════════════════════════
// CARA — SAFER RECRUITMENT COMMAND CENTRE API
// Per-candidate compliance roll-up: traffic light, start-eligibility gate,
// blockers, reference chase ladder, missing evidence and the Ofsted-ready
// staff-file index. Read-only; every suitability decision stays human.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { computeSaferRecruitmentCommand } from "@/lib/engines/safer-recruitment-command-engine";
import { loading } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { loadCandidateFiles } from "@/lib/safer-recruitment/command-data";
import { todayStr } from "@/lib/utils";

export const dynamic = "force-dynamic";

export const GET = loading("Safer recruitment", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;
  const result = computeSaferRecruitmentCommand({ today: todayStr(), candidates: await loadCandidateFiles() });
  return NextResponse.json({ data: result });
});
