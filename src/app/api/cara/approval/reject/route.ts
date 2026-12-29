// ══════════════════════════════════════════════════════════════════════════════
// API: POST /api/cara/approval/reject — Reject AI output
// ══════════════════════════════════════════════════════════════════════════════

import { readActorBody } from "@/lib/http/read-actor";
import { errorStatus } from "@/lib/http/error-message";
import { NextRequest, NextResponse } from "next/server";
import { caraApprovalEngine } from "@/lib/cara/approval";
import { sanitiseErrorForClient } from "@/lib/cara/core/errors";
import { routerRoleFor } from "@/lib/cara/rbac/ai-permissions";

export async function POST(req: NextRequest) {
  try {
    const __jb0 = await readActorBody(req, routerRoleFor); if (!__jb0.ok) return __jb0.response; const body = __jb0.data;

    if (!body.approvalId || !body.userId || !body.userRole || !body.reason) {
      return NextResponse.json(
        { error: "Missing approvalId, userId, userRole, or reason" },
        { status: 400 },
      );
    }

    const record = caraApprovalEngine.reject(
      body.approvalId,
      body.userId,
      body.userRole,
      body.reason,
    );

    return NextResponse.json({ record });
  } catch (error) {
    const safe = sanitiseErrorForClient(error);
    return NextResponse.json({ error: safe.message, code: safe.code }, { status: errorStatus(error, 500) });
  }
}
