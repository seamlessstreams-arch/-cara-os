// ──────────────────────────────────────────────────────────────────────────
// What somebody sent, and who they are.
//
// Screens send the name of whoever wrote, reviewed or approved something, and a
// request could be made to say anybody. Here it is always the person signed in,
// and signing something off as a manager takes a manager.
// ──────────────────────────────────────────────────────────────────────────

import { NextResponse, type NextRequest } from "next/server";
import { getRequestIdentity, type RequestIdentity } from "@/lib/auth-guard";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { readJsonBody, type JsonBodyResult } from "./read-json";

const WROTE_IT = ["created_by", "recorded_by", "completed_by", "contributed_by", "acknowledged_by", "reviewed_by", "resolved_by"];
const SIGNED_IT_OFF = ["approved_by", "rm_sign_off_by", "manager_response_by", "manager_responded_by", "ri_review_by"];
const SIGNED_OFF = ["approved", "rm_signed_off"];

type Read = Extract<JsonBodyResult, { ok: true }>["data"];

export async function readSignedBody(
  req: NextRequest,
): Promise<{ ok: true; data: Read; userId: string; role: RequestIdentity["role"] } | { ok: false; response: NextResponse }> {
  const who = await getRequestIdentity(req);
  if (who instanceof NextResponse) return { ok: false, response: who };
  const sent = await readJsonBody(req);
  if (!sent.ok) return sent;

  const data = { ...sent.data };
  if ((SIGNED_IT_OFF.some((field) => data[field]) || SIGNED_OFF.includes(data.status)) && !hasPermission(who.role, PERMISSIONS.ADD_OVERSIGHT)) {
    return { ok: false, response: NextResponse.json({ error: "Only a manager can sign this off." }, { status: 403 }) };
  }
  for (const field of [...WROTE_IT, ...SIGNED_IT_OFF]) if (data[field]) data[field] = who.userId;
  return { ok: true, data, userId: who.userId, role: who.role };
}
