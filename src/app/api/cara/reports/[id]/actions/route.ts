// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/reports/[id]/actions
//
// GET   — The follow-up actions Cara suggests for a report, and what was decided.
// POST  — Accept one, which makes a real task, or dismiss it (managers).
// ══════════════════════════════════════════════════════════════════════════════

import { NextResponse, type NextRequest } from "next/server";
import { suggestedActions } from "@/lib/cara/challenge/challenge-mode";
import { decideAction } from "@/lib/cara/reports/report-actions";
import { reportActor } from "@/lib/cara/reports/report-actor";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { readChoice, requireText } from "@/lib/recording/read-input";

type Params = { params: Promise<{ id: string }> };

export const GET = loading("The suggested actions", async (req: NextRequest, { params }: Params) => {
  const who = await reportActor(req, "read");
  if (who instanceof NextResponse) return who;
  return NextResponse.json({ ok: true, data: await suggestedActions((await params).id) });
});

export const POST = saving("This decision", async (req: NextRequest, { params }: Params) => {
  const who = await reportActor(req, "decide");
  if (who instanceof NextResponse) return who;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const actionId = requireText(body.actionId, "The action");
  const decision = readChoice(body.decision, ["accept", "reject"] as const, "decision");
  const data = await decideAction((await params).id, actionId, decision, who);
  return data
    ? NextResponse.json({ ok: true, data })
    : NextResponse.json({ ok: false, error: "That action isn't on this report." }, { status: 404 });
});
