// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/reports/[id]/challenge
//
// GET   — Challenge mode: evidence gaps, weak sections, safeguarding concerns and
//         other things to put right in a report. Nothing here is stored.
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { runChallengeMode } from "@/lib/cara/challenge/challenge-mode";
import { reportActor } from "@/lib/cara/reports/report-actor";
import { loading } from "@/lib/http/storage-error";

export const GET = loading("The challenge checks", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const who = await reportActor(req, "read");
  if (who instanceof NextResponse) return who;
  return NextResponse.json({ ok: true, data: await runChallengeMode((await params).id) });
});
