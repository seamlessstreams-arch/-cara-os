/**
 * Who is asking Cara for something. Server only.
 *
 * Cara's endpoints read the person, their role and their home out of the request.
 * On a live home those are always the signed-in person's, whatever was sent. The
 * demo has no sign-in, so there it is whoever the screen says.
 */

import { NextResponse, type NextRequest } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { readJsonBody, type JsonBodyResult } from "@/lib/http/read-json";
import type { AppRole } from "@/lib/permissions";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { tenantHomeId } from "@/lib/supabase/tenant";

/** What an endpoint calls each job, when it has names of its own for them. */
type RoleName = (job: AppRole) => string;

/** The same three facts, under every name the endpoints use for them. */
async function signedIn(req: NextRequest, roleName: RoleName): Promise<Record<string, string> | NextResponse> {
  if (!isSupabaseEnabled()) return {};
  const who = await getRequestIdentity(req);
  if (who instanceof NextResponse) return who;
  const role = roleName(who.role);
  return { actorUserId: who.userId, userId: who.userId, actorRole: role, userRole: role, role, homeId: tenantHomeId() };
}

/** Reads the request's body, as sent by the person signed in. */
export async function readActorBody(req: NextRequest, roleName: RoleName = (job) => job): Promise<JsonBodyResult> {
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed;
  const facts = await signedIn(req, roleName);
  if (facts instanceof NextResponse) return { ok: false, response: facts };
  return { ok: true, data: { ...parsed.data, ...facts } };
}

/** The same for an address or an uploaded form. Answers with a refusal, or null. */
export async function actAsSignedIn(
  req: NextRequest, sent: URLSearchParams | FormData, roleName: RoleName,
): Promise<NextResponse | null> {
  const facts = await signedIn(req, roleName);
  if (facts instanceof NextResponse) return facts;
  for (const [name, value] of Object.entries(facts)) sent.set(name, value);
  return null;
}
