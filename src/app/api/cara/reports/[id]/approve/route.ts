// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/reports/[id]/approve
//
// POST  — Move a report on: decision "submit" (anyone who can write reports),
//         "approve" or "reject" with a reason (managers).
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { approveReport, rejectReport, submitForReview } from "@/lib/cara/reports/approval-workflow";
import { reportActor } from "@/lib/cara/reports/report-actor";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { readChoice, textOf } from "@/lib/recording/read-input";

export const POST = saving("This decision", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;
  const decision = readChoice(body.decision, ["submit", "approve", "reject"] as const, "decision");

  const who = await reportActor(req, decision === "submit" ? "write" : "decide");
  if (who instanceof NextResponse) return who;

  const data = decision === "submit" ? await submitForReview(id, who.userId, who.role)
    : decision === "approve" ? await approveReport(id, who.userId, textOf(body.reviewNote) ?? undefined, who.role)
    : await rejectReport(id, who.userId, textOf(body.reason) ?? "", who.role);
  return NextResponse.json({ ok: true, data });
});
